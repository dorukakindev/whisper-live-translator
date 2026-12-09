"""Canlı ses testi, düzeltme ve bağlam için çevrimdışı regresyonlar."""

import os
import sys
import tempfile
import threading
import unittest
from collections import deque
from unittest.mock import patch

from concurrent.futures import Future

import numpy as np

# tests/ altindan dogrudan calistirildiginda proje kokundeki modulleri bul.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

_private_state = tempfile.TemporaryDirectory(prefix='whisper-live-enhancements-')
os.environ['WHISPER_SKIP_DOTENV'] = '1'
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
os.environ['WHISPER_SPEAKER_PROFILE_FILE'] = os.path.join(_private_state.name, 'speakers.json')
os.environ['WHISPER_TRANSCRIPT_FILE'] = os.path.join(_private_state.name, 'transcriptions.txt')
os.environ['WHISPER_TRANSCRIPT_STATE_FILE'] = os.path.join(_private_state.name, 'state.jsonl')

import buyedektir  # noqa: E402
from translation_scheduler import BoundedTranslationExecutor, TranslationQueueFull  # noqa: E402


class DeferredExecutor:
    """BoundedTranslationExecutor sözleşmesi; işler çalıştırılmadan bekletilir."""

    def __init__(self):
        self.jobs = []

    def submit_bounded(self, fn, *args, user_initiated=False):
        future = Future()
        self.jobs.append((fn, args, {'user_initiated': user_initiated}, future))
        return future, []

    def submit(self, fn, *args):
        return self.submit_bounded(fn, *args, user_initiated=True)[0]

    def discard_pending(self, include_user=False):
        kept, discarded = [], []
        for job in self.jobs:
            (discarded if include_user or not job[2]['user_initiated'] else kept).append(job)
        self.jobs = kept
        for job in discarded:
            job[3].cancel()
        return [job[1] for job in discarded]


class LiveEnhancementTests(unittest.TestCase):
    def setUp(self):
        self.t = buyedektir.transcriber
        self.client = buyedektir.app.test_client()
        self.client.environ_base['HTTP_X_WHISPER_TOKEN'] = buyedektir.APP_TOKEN
        original_post = self.client.post
        def post_with_instance(url, **kwargs):
            if url.endswith('/correct') and isinstance(kwargs.get('json'), dict):
                kwargs['json'].setdefault('instance_id', buyedektir.INSTANCE_ID)
            return original_post(url, **kwargs)
        self.client.post = post_with_instance
        self.saved = {key: getattr(self.t, key) for key in (
            'transcriptions', 'conversation_turns', 'context_buffer',
            'translate_executor', 'translator', 'translation_context',
            '_session_id', '_result_generation', '_audio_test_active',
            'is_running', '_stop_in_progress', '_latest_translate_submit_id')}
        self.saved_recording = buyedektir.mic_recorder.is_recording
        self.t.transcriptions = deque([{
            'id': 7, 'text': 'eski söz', 'source': 'system', 'revision': 0,
            'translation': 'old translation', 'translation_status': 'done',
            'model_language': 'JA', 'target_lang': 'TR'}])
        self.t.conversation_turns = deque([{'transcript_id': 7, 'role': 'other', 'text': 'eski söz'}])
        self.t.context_buffer = deque(['eski söz'], maxlen=10)
        self.t.translate_executor = DeferredExecutor()
        self.t.translator = type('TranslatorFake', (), {
            'snapshot_request': lambda _, **kw: {'target_lang': kw['target_lang']},
            'translate': lambda _, text, **kw: 'çeviri',
        })()
        self.t.translation_context = True
        self.t._session_id = 9
        self.t._result_generation = 4
        self.t._latest_translate_submit_id = 7
        self.t._audio_test_active = False
        self.t.is_running = False
        self.t._stop_in_progress = False
        buyedektir.mic_recorder.is_recording = False
        self.output = patch.object(buyedektir, '_append_transcript')
        self.output.start()

    def tearDown(self):
        self.output.stop()
        for key, value in self.saved.items():
            setattr(self.t, key, value)
        buyedektir.mic_recorder.is_recording = self.saved_recording

    def test_correction_revisions_context_and_stale_submit(self):
        response = self.client.post('/api/transcriptions/7/correct', json={
            'text': 'yeni söz', 'revision': 0})
        self.assertEqual(response.status_code, 200)
        record = self.t.transcriptions[0]
        self.assertEqual(record['revision'], 1)
        self.assertEqual(record['text'], 'yeni söz')
        self.assertNotIn('translation', record)
        self.assertEqual(record['translation_status'], 'pending')
        self.assertEqual(self.t.conversation_turns[0]['text'], 'yeni söz')
        self.assertEqual(self.t.context_buffer[0], 'yeni söz')
        self.assertEqual(len(self.t.translate_executor.jobs), 1)
        job_args, job_options = self.t.translate_executor.jobs[0][1:3]
        # (id, metin, snapshot, oturum, nesil, sıra, revision, persist)
        self.assertEqual((job_args[0], job_args[1], job_args[6], job_args[7]), (7, 'yeni söz', 1, True))
        self.assertTrue(job_options['user_initiated'])
        stale = self.client.post('/api/transcriptions/7/correct', json={
            'text': 'geç gelen', 'revision': 0})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(record['text'], 'yeni söz')
        self.assertEqual(len(self.t.translate_executor.jobs), 1)

    def test_invalid_correction_does_not_mutate(self):
        before = dict(self.t.transcriptions[0])
        for text in ('', 'x' * 4001):
            with self.subTest(length=len(text)):
                response = self.client.post('/api/transcriptions/7/correct', json={
                    'text': text, 'revision': 0})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(self.t.transcriptions[0], before)
                self.assertFalse(self.t.translate_executor.jobs)

    def test_game_profile_preserves_normal_settings_and_mic(self):
        with patch.object(self.t, 'game_mode', False), patch.object(self.t, 'capture_mode', 'system'), \
                patch.object(self.t, 'silence_duration', 1.7), patch.object(self.t, 'adaptive_silence', False):
            original = self.t.get_capture_profile()
            for _ in range(2):
                response = self.client.post('/api/game_mode', json={'enabled': True})
                self.assertTrue(response.json['settings']['game_mode'])
                self.assertEqual(self.t.get_capture_profile(), {'silence': .9, 'adaptive': True, 'max_utterance': 10.0})
                self.assertEqual(self.t.silence_duration, 1.7)
                self.t.capture_mode = 'mic'
                self.assertEqual(self.t.get_capture_profile(), original)
                self.t.capture_mode = 'system'
            self.client.post('/api/game_mode', json={'enabled': False})
            self.assertEqual(self.t.get_capture_profile(), original)
            for value in ('false', 1, None):
                self.assertEqual(self.client.post('/api/game_mode', json={'enabled': value}).status_code, 400)
            self.assertFalse(self.t.game_mode)

    def test_correction_from_previous_backend_cannot_edit_reused_id(self):
        before = dict(self.t.transcriptions[0])
        for instance_id in ('previous-backend', None):
            response = self.client.post('/api/transcriptions/7/correct', json={
                'text': 'eski pencereden gelen metin', 'revision': 0, 'instance_id': instance_id})
            self.assertEqual(response.status_code, 409)
            self.assertNotIn('record', response.json)
            self.assertEqual(self.t.transcriptions[0], before)
            self.assertFalse(self.t.translate_executor.jobs)

    def test_cancelled_asr_does_not_pollute_latency(self):
        import queue
        from types import SimpleNamespace
        pending = queue.Queue()
        pending.put(np.zeros(480, dtype=np.int16))
        def cancelled_transcribe(*args, **kwargs):
            self.t._result_generation += 1
            self.t.is_running = False
            return [], SimpleNamespace()
        self.t.is_running = True
        with patch.object(self.t, 'audio_queue', pending), \
                patch.object(self.t, 'current_model', SimpleNamespace(transcribe=cancelled_transcribe)), \
                patch.object(self.t, 'get_context_prompt', return_value=''), \
                patch.object(self.t, '_record_latency') as latency:
            self.t._transcribe_audio(self.t._session_id)
        latency.assert_not_called()

    def test_stop_finishes_cancelled_translation_states(self):
        self.t.transcriptions.extend([
            {'id': 8, 'revision': 2, 'translation_status': 'pending'},
            {'id': 9, 'revision': 1, 'translation_status': 'translating'}])
        with patch.object(self.t, 'capture_thread', None), \
                patch.object(self.t, 'transcribe_thread', None), \
                patch.object(self.t, '_close_active_audio_stream'), \
                patch.object(self.t, '_drain_audio_queue'), \
                patch.object(buyedektir.socketio, 'emit') as emit:
            self.t.stop_capture()
        self.assertEqual([r['translation_status'] for r in self.t.transcriptions],
                         ['done', 'skipped', 'skipped'])
        statuses = [c.args[1] for c in emit.call_args_list
                    if c.args[0] == 'transcription_translation_status']
        self.assertEqual(statuses, [
            {'id': 8, 'status': 'skipped', 'revision': 2},
            {'id': 9, 'status': 'skipped', 'revision': 1}])

    def test_correction_preparation_failure_is_atomic(self):
        before = dict(self.t.transcriptions[0])
        with patch.object(self.t.translator, 'snapshot_request', side_effect=RuntimeError('config unavailable')), \
                patch.object(buyedektir.socketio, 'emit') as emit:
            response = self.client.post('/api/transcriptions/7/correct', json={
                'text': 'yeni söz', 'revision': 0})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.t.transcriptions[0], before)
        self.assertEqual(self.t.conversation_turns[0]['text'], 'eski söz')
        self.assertEqual(list(self.t.context_buffer), ['eski söz'])
        self.assertFalse(self.t.translate_executor.jobs)
        emit.assert_not_called()

    def test_correction_keeps_selected_source_language(self):
        self.t.transcriptions[0]['source_lang'] = 'EN'
        captured = []
        self.t.translator.snapshot_request = lambda **kw: captured.append(kw) or dict(kw)
        response = self.client.post('/api/transcriptions/7/correct', json={
            'text': 'corrected English', 'revision': 0})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(captured[0]['source_lang'], 'EN')

    def assert_correction_rejected_unchanged(self, response, before, emit):
        # Kapasite reddi: 503, metin/revision/çeviri ve bellek hiç değişmemeli.
        self.assertEqual(response.status_code, 503)
        self.assertFalse(response.json['success'])
        self.assertEqual(self.t.transcriptions[0], before)
        self.assertEqual(self.t.conversation_turns[0]['text'], 'eski söz')
        self.assertEqual(list(self.t.context_buffer), ['eski söz'])
        self.assertFalse([c for c in emit.call_args_list
                          if c.args and c.args[0] in ('transcription_corrected',
                                                      'transcription_translation_status')])

    def test_correction_queue_failure_is_broadcast(self):
        before = dict(self.t.transcriptions[0])
        for error in (RuntimeError('closed'), TranslationQueueFull('full')):
            with self.subTest(error=type(error).__name__),                     patch.object(self.t.translate_executor, 'submit_bounded', side_effect=error),                     patch.object(buyedektir.socketio, 'emit') as emit:
                response = self.client.post('/api/transcriptions/7/correct', json={
                    'text': 'yeni söz', 'revision': 0})
                self.assert_correction_rejected_unchanged(response, before, emit)
        buyedektir._append_transcript.assert_not_called()

    def test_correction_rejected_by_real_full_scheduler(self):
        # Gerçek sınırlı kuyruk: tek worker meşgul, tek bekleme yeri korumalı işle dolu.
        executor = BoundedTranslationExecutor(max_workers=1, max_pending=1)
        release, started = threading.Event(), threading.Event()
        self.addCleanup(executor.shutdown, wait=True, cancel_futures=True)
        self.addCleanup(release.set)
        executor.submit_bounded(lambda: (started.set(), release.wait(5)), user_initiated=True)
        self.assertTrue(started.wait(5))
        executor.submit_bounded(lambda: None, user_initiated=True)
        self.t.translate_executor = executor
        before = dict(self.t.transcriptions[0])
        with patch.object(buyedektir.socketio, 'emit') as emit:
            response = self.client.post('/api/transcriptions/7/correct', json={
                'text': 'yeni söz', 'revision': 0})
        self.assert_correction_rejected_unchanged(response, before, emit)
        self.assertEqual(executor.snapshot()['pending'], 1)

    def test_correction_log_failure_does_not_undo_success(self):
        with patch.object(buyedektir, '_append_transcript', side_effect=OSError('disk full')):
            response = self.client.post('/api/transcriptions/7/correct', json={
                'text': 'yeni söz', 'revision': 0})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json['success'])
        self.assertEqual(response.json['record']['revision'], 1)
        self.assertEqual(len(self.t.translate_executor.jobs), 1)

    def test_stale_translation_skips_provider_before_and_after_call(self):
        calls = []
        self.t.transcriptions[0]['revision'] = 1
        self.t.translator.translate = lambda *args, **kwargs: calls.append(1) or 'çeviri'
        snapshot = {'target_lang': 'TR', 'user_initiated': True}
        self.t._translate_async(7, 'eski', snapshot, 9, 4, transcript_revision=0)
        self.assertFalse(calls)
        def edit_during_request(*args, **kwargs):
            self.t.transcriptions[0]['revision'] = 2
            return 'geç çeviri'
        self.t.translator.translate = edit_during_request
        self.t._translate_async(7, 'yeni', snapshot, 9, 4, transcript_revision=1)
        self.assertNotEqual(self.t.transcriptions[0].get('translation'), 'geç çeviri')

    def test_translation_context_is_prior_bounded_and_optional(self):
        self.t.transcriptions = deque({'id': i, 'source': 'system', 'text': str(i) * 500}
                                      for i in range(1, 6))
        context = self.t.get_translation_context(5)
        self.assertNotIn('1' * 20, context)
        self.assertIn('2' * 20, context)
        self.assertNotIn('5' * 20, context)
        self.assertLessEqual(len(context), 1200)
        self.t.translation_context = False
        self.assertEqual(self.t.get_translation_context(5), '')

    def test_audio_test_invalid_request_never_opens_host(self):
        with patch.object(buyedektir.pyaudio, 'PyAudio') as host:
            for value in (None, -1, True, '1'):
                response = self.client.post('/api/audio_test', json={'device_id': value})
                self.assertEqual(response.status_code, 400)
            host.assert_not_called()

    def test_audio_test_reads_pcm_and_closes_resources(self):
        frames = 800
        pcm = np.zeros(frames, dtype=np.int16).tobytes()
        class Stream:
            closed = False
            def get_read_available(self):
                return frames
            def read(self, count, **kwargs):
                return pcm
            def close(self):
                self.closed = True
        class Host:
            terminated = False
            def get_device_info_by_index(self, index):
                return {'maxInputChannels': 1, 'defaultSampleRate': 16000}
            def open(self, **kwargs):
                return stream
            def terminate(self):
                self.terminated = True
        stream, host = Stream(), Host()
        with patch.object(buyedektir.pyaudio, 'PyAudio', return_value=host):
            response = self.client.post('/api/audio_test', json={'device_id': 2})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['measurement']['status'], 'no_signal')
        self.assertTrue(stream.closed)
        self.assertTrue(host.terminated)
        self.assertFalse(self.t._audio_test_active)

    def test_audio_test_no_frames_is_not_device_failure(self):
        from types import SimpleNamespace
        stream = SimpleNamespace(get_read_available=lambda: 0, close=lambda: None)
        host = SimpleNamespace(
            get_device_info_by_index=lambda _: {'maxInputChannels': 2, 'defaultSampleRate': 44100},
            open=lambda **kwargs: stream, terminate=lambda: None)
        with patch.object(buyedektir.pyaudio, 'PyAudio', return_value=host), \
                patch.object(buyedektir.time, 'monotonic', side_effect=[0, 5]):
            response = self.client.post('/api/audio_test', json={'device_id': 2})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['measurement']['status'], 'no_frames')
        self.assertNotIn('rms_dbfs', response.json['measurement'])
        self.assertFalse(self.t._audio_test_active)

    def test_audio_test_failure_releases_flag_and_host(self):
        class Host:
            terminated = False
            def get_device_info_by_index(self, index):
                raise OSError('fake device error')
            def terminate(self):
                self.terminated = True
        host = Host()
        with patch.object(buyedektir.pyaudio, 'PyAudio', return_value=host):
            response = self.client.post('/api/audio_test', json={'device_id': 2})
        self.assertEqual(response.status_code, 503)
        self.assertTrue(host.terminated)
        self.assertFalse(self.t._audio_test_active)


if __name__ == '__main__':
    unittest.main()
