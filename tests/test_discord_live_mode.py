"""Discord profili ve gercek yakalama/tuketici yollari; model, cihaz, .env kullanmaz."""
import ast
from collections import deque
import logging
from pathlib import Path
import queue
import threading
import time
import types
import unittest
from flask import Flask, jsonify, request
import numpy as np
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[1] / 'buyedektir.py'
TREE = ast.parse(SOURCE.read_text(encoding='utf-8'))
CLASS = next(n for n in TREE.body if isinstance(n, ast.ClassDef) and n.name == 'WhisperWebTranscriber')
NAMES = {'get_capture_profile', 'get_settings_snapshot', '_enqueue_audio_unlocked', '_drain_audio_queue', 'get_pressure_snapshot', '_partial_under_pressure', '_capture_audio', '_find_quiet_split_index', '_transcribe_audio', '_commit_final_unlocked', '_note_filtered_final', '_flush_deferred_segments'}
NS = dict(INSTANCE_ID='discord-test-instance', np=np, deque=deque, queue=queue, time=time, logger=logging.getLogger(__name__), socketio=types.SimpleNamespace(emit=lambda *a: None), _rewarm_ai_if_idle=lambda *a, **k: None)
exec(compile(ast.fix_missing_locations(ast.Module(body=[ast.ClassDef(name='Subject', bases=[], keywords=[], body=[n for n in CLASS.body if isinstance(n, ast.FunctionDef) and n.name in NAMES], decorator_list=[])], type_ignores=[])), str(SOURCE), 'exec'), NS)
# Canli yol ve restore ayni modul duzeyi tur eslemesini kullanir.
MODULE_FUNCS = {'_conversation_turn_for_record'}
exec(compile(ast.Module(body=[n for n in TREE.body if isinstance(n, ast.FunctionDef) and n.name in MODULE_FUNCS], type_ignores=[]), str(SOURCE), 'exec'), NS)

class DiscordLiveTests(unittest.TestCase):
    def setUp(self):
        self.t = NS['Subject']()
        self.t._settings_lock = threading.RLock()
        self.t._lifecycle_lock = threading.Lock()
        self.t.game_mode = True
        self.t.discord_mode = True
        self.t.capture_mode = 'system'
        self.t.silence_duration = 2.0
        self.t.adaptive_silence = True
        self.t.translation_context = True
        self.t.vad_level = 2
        self.t.partial_enabled = True
        self.t.MAX_UTTERANCE_S = 25
        self.t.RATE = 16000
        self.t.audio_queue = queue.Queue(maxsize=5)
        self.t._audio_enqueued_at = {}
        self.t._pressure_metrics = {'dropped_audio_count': 0, 'dropped_audio_seconds': 0.0, 'asr_rtf': None, 'asr_ms': None, 'queue_wait_ms': None, 'processing_ms': None}
        self.t.last_lag_warn_time = 0
        self.t.LAG_WARN_INTERVAL = 5
        self.t._asr_active = False
        self.t.openai_responder = None
        self.t._final_filter_verdict = lambda *a, **k: None
        self.t._hallucination_counts = __import__('collections').Counter()
        self.t._filtered_finals = __import__('collections').OrderedDict()
    def test_profile_priority_preserves_normal_and_mic(self):
        self.assertEqual(self.t.get_capture_profile(), dict(silence=.45, adaptive=False, max_utterance=4.0))
        self.assertEqual(self.t.get_settings_snapshot()['silence_duration'], 2.0)
        self.assertTrue(self.t.get_settings_snapshot()['discord_mode'])
        self.t.capture_mode = 'mic'
        self.assertEqual(self.t.get_capture_profile(), dict(silence=2., adaptive=True, max_utterance=25))
    def test_queue_seconds_drop_counts_and_arrays_stay_unwrapped(self):
        self.t.discord_mode = False
        clips = [bytearray(16000 * n) for n in range(1, 7)]
        for clip in clips:
            self.t._enqueue_audio_unlocked(clip)
        self.assertIs(self.t.audio_queue.queue[0], clips[1])
        pressure = self.t.get_pressure_snapshot()
        self.assertEqual(pressure['queued_audio_seconds'], 20.)
        self.assertEqual(pressure['dropped_audio_count'], 1)
        self.assertEqual(pressure['dropped_audio_seconds'], 1.)
        self.assertEqual(len(self.t._audio_enqueued_at), 5)
        self.t._drain_audio_queue()
        self.assertEqual(self.t.get_pressure_snapshot()['queued_audio_seconds'], 0.)
        self.assertFalse(self.t._audio_enqueued_at)
    def test_api_rejects_non_boolean_and_broadcasts_server_snapshot(self):
        app = Flask(__name__)
        events = []
        namespace = dict(app=app, jsonify=jsonify, request=request, transcriber=self.t,
                         socketio=types.SimpleNamespace(emit=lambda *a: events.append(a)))
        route = next(n for n in TREE.body if isinstance(n, ast.FunctionDef) and n.name == 'discord_mode')
        exec(compile(ast.Module(body=[route], type_ignores=[]), str(SOURCE), 'exec'), namespace)
        client = app.test_client()
        for value in ('true', 1, None):
            self.assertEqual(client.post('/api/discord_mode', json={'enabled': value}).status_code, 400)
        for payload in ([1], 'enabled', 42):
            self.assertEqual(client.post('/api/discord_mode', json=payload).status_code, 400)
        result = client.post('/api/discord_mode', json={'enabled': False})
        self.assertEqual(result.status_code, 200)
        self.assertFalse(result.json['settings']['discord_mode'])
        self.assertEqual(result.json['settings']['discord_revision'], 1)
        self.assertEqual(result.json['settings']['instance_id'], 'discord-test-instance')
        newer = client.post('/api/discord_mode', json={'enabled': True})
        self.assertEqual(newer.json['settings']['discord_revision'], 2)
        self.assertTrue(newer.json['settings']['discord_mode'])
        client.post('/api/discord_mode', json={'enabled': False})
        self.assertEqual(events[-1][0], 'settings_updated')
        self.assertEqual(events[-1][1], self.t.get_settings_snapshot())
        self.assertEqual(events[-1][1]['discord_revision'], 3)
        self.assertEqual(self.t.get_capture_profile()['max_utterance'], 10.)

    def test_partial_yields_to_final_and_slow_asr(self):
        self.assertFalse(self.t._partial_under_pressure())
        self.t._asr_active = True
        self.assertTrue(self.t._partial_under_pressure())
        self.t._asr_active = False
        self.t.openai_responder = None
        self.t._final_filter_verdict = lambda *a, **k: None
        self.t._hallucination_counts = __import__('collections').Counter()
        self.t._filtered_finals = __import__('collections').OrderedDict()
        self.t._pressure_metrics['asr_rtf'] = 1.2
        self.assertTrue(self.t._partial_under_pressure())
        self.t.discord_mode = False
        self.assertFalse(self.t._partial_under_pressure())
        self.t.discord_mode = True
        self.t.capture_mode = 'mic'
        self.assertFalse(self.t._partial_under_pressure())


    def test_discord_sample_budget_keeps_latest_long_clip(self):
        for seconds in (3, 3, 3):
            self.t._enqueue_audio_unlocked(np.zeros(16000 * seconds, dtype=np.int16))
        self.assertEqual(self.t.get_pressure_snapshot()['queued_audio_seconds'], 6.)
        self.assertEqual(self.t.get_pressure_snapshot()['dropped_audio_count'], 1)
        newest = np.zeros(16000 * 12, dtype=np.int16)
        self.t._enqueue_audio_unlocked(newest)
        self.assertEqual(list(self.t.audio_queue.queue), [newest])

    def test_tiny_adjacent_clips_coalesce_only_under_pressure(self):
        self.t._audio_metadata = {}
        for index in range(6):
            audio = np.full(16000, index + 1, dtype=np.int16)
            self.t._enqueue_audio_unlocked(audio, dict(start_seconds=float(index),
                end_seconds=float(index + 1), session_id=1, generation=1, protected=False))
        actual = np.concatenate(list(self.t.audio_queue.queue))
        np.testing.assert_array_equal(actual, np.repeat(np.arange(1, 7), 16000))
        self.assertEqual(self.t.get_pressure_snapshot()['coalesced_call_count'], 1)

    def test_coalescing_cannot_cross_gap_session_clear_timeline_or_ptt(self):
        for boundary in ('gap', 'session_id', 'generation', 'timeline', 'protected'):
            with self.subTest(boundary=boundary):
                self.setUp()
                for index in range(6):
                    metadata = dict(start_seconds=float(index), end_seconds=float(index + 1),
                                    session_id=1, generation=1, timeline=0, protected=False)
                    if boundary == 'gap':
                        metadata.update(start_seconds=index * 2., end_seconds=index * 2. + 1.)
                    elif boundary == 'protected':
                        metadata['protected'] = True
                    else:
                        metadata[boundary] = index
                    self.t._enqueue_audio_unlocked(np.full(16000, index, dtype=np.int16), metadata)
                self.assertEqual(self.t.get_pressure_snapshot()['coalesced_call_count'], 0)
                self.assertEqual(self.t.get_pressure_snapshot()['dropped_audio_count'], 1)
                self.assertEqual(len(self.t._audio_metadata), 5)
                self.assertEqual(len(self.t._audio_enqueued_at), 5)
                self.t._drain_audio_queue()
                self.assertFalse(self.t._audio_metadata)

    def test_ptt_exceeds_seconds_budget_but_not_slot_bound(self):
        self.t._enqueue_audio_unlocked(np.zeros(16000 * 12, dtype=np.int16),
                                       dict(protected=True))
        self.t._enqueue_audio_unlocked(np.zeros(16000 * 2, dtype=np.int16),
                                       dict(protected=False))
        self.assertEqual(self.t.get_pressure_snapshot()['queued_audio_seconds'], 14.)
        self.assertEqual(self.t.get_pressure_snapshot()['dropped_audio_count'], 0)


class DiscordCaptureReplayTests(unittest.TestCase):
    setUp = DiscordLiveTests.setUp

    def _replay(self, discord, pause_frames=0):
        t = self.t
        t.discord_mode = discord
        t.game_mode = False
        t.MAX_UTTERANCE_S = 15.0
        t.SPLIT_SEARCH_S = 1.5
        t.CHUNK_DURATION_MS = 30
        t.EMIT_INTERVAL = 1.0
        t.MAX_PTT_S = 60
        t._session_id = 1
        t._result_generation = 1
        t._capture_handshake = None
        t._utterance_seq = 0
        t._last_partial_time = 0
        t.last_emit_time = 0
        t.is_running = True
        t.is_paused = bool(pause_frames)
        t.ptt_active = False
        t.flush_now = False
        t.partial_enabled = False
        t.vad = object()
        # Her kare ayri bir sabit deger tasir: kayip, tekrar ve sira degisimi gorunur.
        speech = [np.full(480, 1000 + i, dtype=np.int16) for i in range(520)]
        silence_count = 15 if discord else 66
        frames = ([np.zeros(480, dtype=np.int16) for _ in range(pause_frames)] + speech
                  + [np.zeros(480, dtype=np.int16) for _ in range(silence_count)])
        sent = []
        reads = [0]

        class ReplayStream:
            def read(self, n, **kwargs):
                if reads[0] == len(frames):
                    t.is_running = False
                    return np.zeros(n, dtype=np.int16).tobytes()
                frame = frames[reads[0]]
                reads[0] += 1
                if reads[0] == pause_frames:
                    t.is_paused = False
                return frame.tobytes()
            def stop_stream(self):
                pass
            def close(self):
                pass

        stream = ReplayStream()
        host = types.SimpleNamespace(open=lambda **kw: stream, terminate=lambda: None)
        t._resolve_capture_device = lambda *args: (0, dict(maxInputChannels=1, defaultSampleRate=16000, name='synthetic'))
        t._close_active_audio_stream = lambda *args: True
        metadata = []
        def enqueue(audio, *args, **_kw):
            sent.append((reads[0], audio.copy()))
            metadata.append(args[2])
        t._enqueue_audio = enqueue
        globals_stub = dict(
            pyaudio=types.SimpleNamespace(PyAudio=lambda: host, paInt16=8),
            StreamResampler=lambda *args: types.SimpleNamespace(reset=lambda: None),
            _vad_is_speech=lambda vad, audio, rate: bool(np.any(audio)),
            analyze_pcm16=lambda audio: {},
            adaptive_silence_seconds=lambda base, *args, **kw: base,
            _record_health_error=lambda code: self.fail(code),
        )
        with patch.dict(NS, globals_stub):
            t._capture_audio(0, 1)
        self.assertTrue(sent)
        cursor = pause_frames * .03
        for (_, audio), context in zip(sent, metadata):
            self.assertAlmostEqual(context['start_seconds'], cursor, places=5)
            cursor += len(audio) / 16000.
            self.assertAlmostEqual(context['end_seconds'], cursor, places=5)
        # Tum final parcalarinin birlesimi orijinal girisle tam ayni: quiet-tail kayipsiz.
        np.testing.assert_array_equal(np.concatenate([audio for _, audio in sent]), np.concatenate(frames[pause_frames:]))
        return sent

    def test_actual_capture_discord_final_by_four_seconds_and_lossless_tail(self):
        sent = self._replay(True)
        self.assertLessEqual(sent[0][0] * .03, 4.03)
        self.assertTrue(all(len(audio) / 16000 <= 4.03 for _, audio in sent))
        self.assertGreater(len(sent), 3)

    def test_pause_discarded_samples_remain_in_source_time(self):
        self._replay(True, pause_frames=100)

    def test_actual_capture_normal_keeps_fifteen_second_limit(self):
        sent = self._replay(False)
        self.assertEqual(sent[0][0], 500)
        self.assertEqual(len(sent), 2)


class DiscordConsumerTests(unittest.TestCase):
    setUp = DiscordLiveTests.setUp

    def _consume(self, stale=None):
        t = self.t
        t._session_id = 1
        t._result_generation = 1
        t.is_running = True
        t.whisper_language = 'en'
        t._model_lock = threading.Lock()
        t._final_model_pending = threading.Event()
        t.diarizer = types.SimpleNamespace(enabled=False)
        t.get_context_prompt = lambda: None
        latencies = []
        t._record_latency = lambda *args: latencies.append(args)
        calls = []
        def transcribe(audio, **kwargs):
            calls.append(audio.copy())
            if stale == 'clear':
                t._result_generation += 1
            elif stale == 'session':
                t._session_id += 1
            return [], types.SimpleNamespace(language='en')
        t.current_model = types.SimpleNamespace(transcribe=transcribe)
        audio = np.arange(32000, dtype=np.int16)
        t._enqueue_audio_unlocked(audio)
        t._audio_enqueued_at[id(audio)] -= .25
        clock = types.SimpleNamespace(monotonic=time.monotonic, perf_counter=time.perf_counter,
                                      sleep=lambda seconds: setattr(t, 'is_running', False))
        with patch.dict(NS, dict(_join_transcription_segments=lambda segments: '', time=clock,
                                 _record_health_error=lambda code: self.fail(code))):
            t._transcribe_audio(1)
        # Sahte model bos metin doner: guncel oturumda bos final ayni sesle bir
        # kez gevsek ayarlarla yeniden denenir; bayat oturumda ikinci deneme yok.
        self.assertEqual(len(calls), 1 if stale else 2)
        for call in calls:
            np.testing.assert_allclose(call, audio.astype(np.float32) / 32768.)
        self.assertFalse(t._audio_enqueued_at)
        return latencies

    def test_real_final_consumer_records_queue_wait_processing_rtf(self):
        self.assertEqual(self._consume()[0][0], 'asr')
        metrics = self.t.get_pressure_snapshot()
        self.assertGreaterEqual(metrics['queue_wait_ms'], 250)
        self.assertGreaterEqual(metrics['processing_ms'], metrics['queue_wait_ms'])
        self.assertGreaterEqual(metrics['asr_ms'], 0)
        self.assertAlmostEqual(metrics['asr_rtf'], metrics['asr_ms'] / 2000., delta=.001)
        self.assertFalse(self.t._asr_active)

    def test_clear_during_model_cannot_repopulate_metrics(self):
        self.assertEqual(self._consume('clear'), [])
        self.assertIsNone(self.t._pressure_metrics['asr_ms'])
        self.assertIsNone(self.t._pressure_metrics['asr_rtf'])

    def test_new_session_during_model_cannot_repopulate_metrics(self):
        self.assertEqual(self._consume('session'), [])
        self.assertIsNone(self.t._pressure_metrics['asr_ms'])
        self.assertIsNone(self.t._pressure_metrics['asr_rtf'])


if __name__ == '__main__':
    unittest.main()

