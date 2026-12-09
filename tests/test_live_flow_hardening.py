"""Gercek kuyruk/tuketici ve pyannote sinirinda sentetik sahiplik yarislari."""
from collections import deque
from concurrent.futures import Future
from contextlib import nullcontext
from datetime import datetime
import sys
import threading
import time
import types
import unittest
from unittest.mock import Mock, patch
import numpy as np

import test_discord_live_mode as live
import test_discord_diarization as diar
NS = live.NS
output = diar.output


class ProfileOwnershipTests(unittest.TestCase):
    setUp = diar.DiscordDiarizationTests.setUp
    def test_stale_submission_cannot_enroll_after_reset(self):
        expected = self.d._profile_generation
        self.d.reset()
        self.d.pipeline = Mock()
        result = self.d.identify_speaker(self.audio, ownership=(threading.Lock(), lambda: True, expected))
        self.assertEqual(tuple(result), (None, None))
        self.d.pipeline.assert_not_called()
        self.assertFalse(self.d.speaker_names)

    def test_clear_or_stop_during_inference_cannot_mutate_identity(self):
        for boundary in ('clear', 'stop', 'session'):
            with self.subTest(boundary=boundary):
                self.d.reset()
                state = dict(valid=True)
                def infer(payload):
                    state['valid'] = False
                    return output()
                self.d.pipeline = infer
                metrics_before = dict(self.d._inference_metrics)
                tensor = types.SimpleNamespace(unsqueeze=lambda axis: object())
                torch = types.SimpleNamespace(from_numpy=lambda data: tensor, inference_mode=nullcontext)
                with patch.dict(sys.modules, torch=torch):
                    result = self.d.identify_speaker(self.audio,
                        ownership=(threading.Lock(), lambda: state['valid'], self.d._profile_generation))
                self.assertEqual(tuple(result), (None, None))
                self.assertFalse(self.d.speaker_names)
                self.assertFalse(self.d._speaker_tracker._centroids)
                self.assertEqual(self.d._inference_metrics, metrics_before)


class ConsumerOwnershipTests(unittest.TestCase):
    setUp = live.DiscordLiveTests.setUp

    def consume(self, disk_boundary=None, replay=False, retry_outputs=None, invalidate=False):
        t = self.t
        t._session_id = 1; t._result_generation = 1; t.is_running = True
        t.whisper_language = 'en'; t._model_lock = threading.Lock()
        t._final_model_pending = threading.Event(); t._session_monotonic_start = time.monotonic() - 100
        t.context_buffer = deque(); t.conversation_turns = deque(); t.transcriptions = deque()
        t.stats = dict(total_transcriptions=0); t._next_transcription_id = 0
        t._record_latency = Mock(); t.get_context_prompt = lambda: None
        t._final_filter_verdict = lambda *a, **k: None; t._detect_script_lang = lambda *a: None
        t.get_glossary_prompt = lambda *a, **k: ''; t._translation_context_unlocked = lambda *a: []
        t.translator = types.SimpleNamespace(snapshot_request=lambda: dict(target_lang='TR', source_lang='EN', provider='none', enabled=False))
        t.diarizer = types.SimpleNamespace(enabled=True, _profile_lock=threading.RLock(), _profile_generation=7)
        captured = []
        def identify(audio, rate, ownership):
            captured.append(ownership)
            return None, None
        t.diarizer.identify_speaker = identify
        def submit(fn, *a, **kw):
            future = Future(); future.set_result(fn(*a, **kw)); return future
        t.diarize_executor = types.SimpleNamespace(submit=submit)
        t._diarize_slot = threading.BoundedSemaphore(1)
        t._finish_diarization = lambda *a, **k: t._diarize_slot.release()
        t._diarize_busy_skips = 0
        t._test_model_calls = []
        t._test_model_options = []
        if retry_outputs is not None:
            outputs = iter(retry_outputs)
            t.get_context_prompt = lambda: 'Synthetic context'
            t._final_filter_verdict = lambda text, *a, **k: ('echo', False) if text == 'Echo' else None
        def transcribe(audio, **kwargs):
            t._test_model_calls.append(audio.copy())
            t._test_model_options.append(kwargs)
            text = next(outputs) if retry_outputs is not None else 'Synthetic'
            if invalidate:
                t._result_generation += 1
            return [types.SimpleNamespace(text=text, words=[])], types.SimpleNamespace(language='en')
        t.current_model = types.SimpleNamespace(transcribe=transcribe)
        audio = np.zeros(32000, dtype=np.int16)
        t._enqueue_audio_unlocked(audio)
        t._audio_metadata = {id(audio): dict(start_seconds=3., end_seconds=5.)}
        t._audio_enqueued_at[id(audio)] -= 40
        if replay:
            t._drain_audio_queue()
            for index in range(6):
                clip = np.full(16000, index + 1, dtype=np.int16)
                t._enqueue_audio_unlocked(clip, dict(start_seconds=float(index), end_seconds=float(index + 1),
                    session_id=1, generation=1, timeline=0, protected=False))
        def disk(line):
            if disk_boundary == 'reset': t.diarizer._profile_generation += 1
            if disk_boundary == 'clear': t._result_generation += 1
            if disk_boundary == 'stop': t.is_running = False
        clock = types.SimpleNamespace(monotonic=time.monotonic, perf_counter=time.perf_counter,
            sleep=lambda seconds: setattr(t, 'is_running', False))
        with patch.dict(NS, datetime=datetime, _join_transcription_segments=lambda segs: segs[0].text,
            _append_transcript_state=Mock(), _append_transcript=disk, time=clock,
            _record_health_error=lambda code: self.fail(code)):
            t._transcribe_audio(1)
        return captured

    def test_prompt_echo_retries_same_audio_without_context(self):
        self.consume(retry_outputs=['Echo', 'Recovered'])
        first, retry = self.t._test_model_options
        self.assertEqual(first['initial_prompt'], 'Synthetic context')
        self.assertEqual(retry, dict(first, initial_prompt=None))
        np.testing.assert_array_equal(*self.t._test_model_calls)
        self.assertEqual([record['text'] for record in self.t.transcriptions], ['Recovered'])
        self.assertEqual(list(self.t.context_buffer), ['Recovered'])

    def test_persistent_echo_is_never_committed(self):
        self.consume(retry_outputs=['Echo', 'Echo'])
        self.assertEqual(len(self.t._test_model_calls), 2)
        self.assertFalse(self.t.transcriptions)
        self.assertFalse(self.t.context_buffer)

    def test_clear_during_decode_skips_retry(self):
        self.consume(retry_outputs=['Echo'], invalidate=True)
        self.assertEqual(len(self.t._test_model_calls), 1)
        self.assertFalse(self.t.transcriptions)

    def test_queue_and_asr_delay_do_not_shift_source_timestamp(self):
        self.consume()
        record = self.t.transcriptions[0]
        self.assertEqual((record['start_seconds'], record['end_seconds']), (3., 5.))
        self.assertFalse(self.t._audio_metadata)

    def test_real_consumer_coalescing_saves_one_call_without_lost_or_reordered_audio(self):
        self.consume(replay=True)
        self.assertEqual(len(self.t._test_model_calls), 5)
        actual = np.concatenate(self.t._test_model_calls) * 32768
        np.testing.assert_array_equal(actual, np.repeat(np.arange(1, 7), 16000))
        self.assertEqual(self.t._pressure_metrics['coalesced_call_count'], 1)
        self.assertEqual(self.t._pressure_metrics['dropped_audio_count'], 0)

    def test_disk_gap_keeps_original_profile_and_lifecycle_ownership(self):
        for boundary in ('reset', 'clear', 'stop'):
            with self.subTest(boundary=boundary):
                self.setUp()
                ownership, = self.consume(boundary)
                self.assertEqual(ownership[2], 7)
                if boundary != 'reset': self.assertFalse(ownership[1]())


if __name__ == '__main__':
    unittest.main()
