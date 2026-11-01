"""Gerçek capture/resampler yolunda duraklatma, temizleme ve taşma sınırları."""
from fractions import Fraction
from functools import lru_cache
import ast
import time
import types
import unittest
from unittest.mock import Mock, patch

import numpy as np
from scipy import signal
import test_discord_live_mode as live

RS = dict(np=np, signal=signal, Fraction=Fraction, lru_cache=lru_cache)
names = {'_resample_filter', '_resample_ratio', '_resample_int16', 'StreamResampler'}
exec(compile(ast.Module(body=[n for n in live.TREE.body if getattr(n, 'name', None) in names],
                        type_ignores=[]), str(live.SOURCE), 'exec'), RS)


class CaptureDiscontinuityTests(unittest.TestCase):
    setUp = live.DiscordLiveTests.setUp

    def replay(self, boundary):
        t = self.t
        t._session_id = t._result_generation = 1
        t._capture_handshake = None
        t._utterance_seq = 0
        t._last_partial_time = t.last_emit_time = 0
        t.CHUNK_DURATION_MS = 30
        t.EMIT_INTERVAL = 1
        t.MAX_PTT_S = 60
        t.SPLIT_SEARCH_S = 1.5
        t.is_running = True
        t.is_paused = t.ptt_active = t.flush_now = t.partial_enabled = False
        t.ptt_active = boundary == 'ptt_overflow'
        t.vad = object()
        reads, comparisons = [0], []
        health, sleeps = Mock(), Mock()
        real = RS['StreamResampler']

        class Resampler(real):
            def process(self, audio):
                actual = super().process(audio)
                if reads[0] >= 6 and not comparisons:
                    expected = real(48000, 16000).process(audio)
                    comparisons.append(np.array_equal(actual, expected))
                return actual

        class Stream:
            def read(self, n, **kwargs):
                reads[0] += 1
                if boundary == 'continuous_overflow':
                    if reads[0] >= 60:  # Eski sonsuz döngüyü testte sınırla.
                        t.is_running = False
                    raise OSError('Input overflowed')
                if reads[0] == 4 and boundary == 'pause':
                    t.is_paused = True
                if reads[0] == 5:
                    if boundary == 'stale_session':
                        t._session_id = 2
                        t._utterance_seq = 100
                        raise OSError('stale read failed')
                    elif boundary == 'clear':
                        t._result_generation += 1
                    elif boundary in ('overflow', 'ptt_overflow', 'overflow_emit'):
                        raise OSError('Input overflowed')
                if reads[0] == 6 and boundary == 'pause':
                    t.is_paused = False
                if reads[0] == 17:
                    t.ptt_active = False
                    t.flush_now = boundary != 'ptt_overflow'
                if reads[0] > 20:
                    t.is_running = False
                return np.full(n, 1000 if reads[0] < 5 else 7000, dtype=np.int16).tobytes()
            def stop_stream(self):
                pass
            def close(self):
                pass

        stream = Stream()
        host = types.SimpleNamespace(open=lambda **kw: stream, terminate=lambda: None)
        t._resolve_capture_device = lambda *args: (0, dict(maxInputChannels=1, defaultSampleRate=48000, name='synthetic'))
        t._close_active_audio_stream = lambda *args: True
        t._enqueue_audio = Mock()
        clock = types.SimpleNamespace(monotonic=time.monotonic, time=time.time, sleep=sleeps)
        emit_failed = []
        def emit(name, payload):
            if (boundary == 'overflow_emit' and name == 'voice_activity'
                    and payload.get('status') == 'processing' and not emit_failed):
                emit_failed.append(True)
                raise RuntimeError('synthetic notification failure after enqueue')
        with patch.dict(live.NS, pyaudio=types.SimpleNamespace(PyAudio=lambda: host, paInt16=8),
                        StreamResampler=Resampler, time=clock, analyze_pcm16=lambda audio: {},
                        socketio=types.SimpleNamespace(emit=emit),
                        _vad_is_speech=lambda *args: True, _record_health_error=health):
            t._capture_audio(0, 1)
        return reads[0], comparisons, health, sleeps

    def test_pause_clear_overflow_cannot_reuse_resampler_tail(self):
        for boundary in ('pause', 'clear', 'overflow'):
            with self.subTest(boundary=boundary):
                self.setUp()
                _, comparisons, health, _ = self.replay(boundary)
                self.assertEqual(comparisons, [True], 'first post-gap audio must match a fresh resampler')
                health.assert_not_called()

    def test_repeated_overflow_is_bounded_and_backs_off(self):
        reads, _, health, sleeps = self.replay('continuous_overflow')
        self.assertEqual(reads, 50)
        self.assertEqual(sleeps.call_count, 49)
        health.assert_called_once_with('capture_read_failed')
        self.assertFalse(self.t.is_running)

    def test_gap_delivers_pre_gap_audio_separately_including_ptt(self):
        for boundary in ('overflow', 'ptt_overflow'):
            with self.subTest(boundary=boundary):
                self.setUp()
                self.replay(boundary)
                calls = self.t._enqueue_audio.call_args_list
                self.assertGreaterEqual(len(calls), 2)
                before, after = calls[0].args, calls[1].args
                self.assertLess(np.max(before[0]), 2000)
                self.assertGreater(np.mean(after[0][-100:]), 6000)
                self.assertNotEqual(before[3]['timeline'], after[3]['timeline'])
                self.assertEqual(before[3]['protected'], boundary == 'ptt_overflow')

    def test_old_read_error_cannot_invalidate_new_session_preview(self):
        self.replay('stale_session')
        self.assertEqual(self.t._utterance_seq, 100)
        self.t._enqueue_audio.assert_not_called()

    def test_notification_failure_cannot_enqueue_the_same_audio_twice(self):
        self.replay('overflow_emit')
        self.assertEqual(self.t._enqueue_audio.call_count, 2)


if __name__ == '__main__':
    unittest.main()
