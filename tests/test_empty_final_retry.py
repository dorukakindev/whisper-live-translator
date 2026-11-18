"""Bos kesin transkript icin gevsek ikinci deneme.

Gercek kullanim loglarinda kesin transkriptlerin ~%26'si (Kasim'da %39,
1-2 sn segmentlerde %84) bos donuyordu: siki ayarlar (vad_filter=True,
no_speech_threshold=0.85) kisa/alcak sesli cumleyi yutabiliyor. Bos donen
final, onizleme yolunun gevsek ayarlariyla bir kez daha denenir; sonuc
halusinasyon filtresinden gecer ve /api/stats sayaclariyla olculur.

Gercek ses aygiti veya model kullanilmaz; sahte model cagri ayarlarini kaydeder.
"""
import os
import sys
import time
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from test_capture_lifecycle import (  # noqa: E402
    _LifecycleState, _FeederStream, _fake_host, _collect_emits, _wait_for,
    _client, b,
)
import queue  # noqa: E402


class _Seg:
    def __init__(self, text):
        self.text = text


class _Info:
    language = 'en'
    language_probability = 0.9


class _SettingsAwareModel:
    """Siki (vad_filter=True) ve gevsek (vad_filter=False) cagrilara ayri yanit."""

    def __init__(self, strict, lenient):
        self.strict = list(strict)
        self.lenient = list(lenient)
        self.calls = []

    def transcribe(self, _audio, **kw):
        self.calls.append(kw)
        source = self.strict if kw.get('vad_filter') else self.lenient
        return iter([_Seg(source.pop(0) if source else '')]), _Info()


def _by_name(events, name):
    return [d for n, d in events if n == name]


class EmptyFinalRetryTests(unittest.TestCase):
    def setUp(self):
        self.client = _client()
        self.t = b.transcriber
        self._state = _LifecycleState().__enter__()
        self.addCleanup(self._state.__exit__, None, None, None)

    def _run(self, model, segments=1, wait_for_news=0, filter_fn=None):
        stream = _FeederStream(queue.Queue())
        host = _fake_host(stream=stream)
        events, emit_patch = _collect_emits()
        t = self.t
        t.current_model = model
        hallucination = filter_fn or (lambda text: False)
        with emit_patch, patch.object(b.pyaudio, 'PyAudio', return_value=host), \
                patch.object(t, '_is_likely_hallucination', side_effect=hallucination):
            r = self.client.post('/api/start', json={'device_id': 0})
            self.assertTrue(r.get_json()['success'])
            sess = r.get_json()['session_id']
            for _ in range(segments):
                t._enqueue_audio(np.zeros(t.CHUNK_SIZE * 20, dtype=np.int16),
                                 sess, t._result_generation)
            self.assertTrue(_wait_for(
                lambda: t.audio_queue.empty() and not t._asr_active
                and len(model.calls) >= segments, timeout=8), 'final islenmedi')
            if wait_for_news:
                self.assertTrue(_wait_for(
                    lambda: len(_by_name(events, 'new_transcription')) >= wait_for_news,
                    timeout=8))
            time.sleep(0.3)
            stats = self.client.get('/api/stats').get_json()['performance']['empty_final_retry']
            self.client.post('/api/stop')
        return events, stats

    def test_quiet_sentence_recovered_by_lenient_retry(self):
        model = _SettingsAwareModel(strict=[''], lenient=['Evet'])
        events, stats = self._run(model, wait_for_news=1)
        news = _by_name(events, 'new_transcription')
        self.assertEqual([n['text'] for n in news], ['Evet'])
        self.assertEqual(len(model.calls), 2)
        retry = model.calls[1]
        self.assertIs(retry['vad_filter'], False)
        self.assertEqual(retry['no_speech_threshold'], 0.6)
        self.assertIsNone(retry['initial_prompt'])
        self.assertEqual(stats, {'attempted': 1, 'recovered': 1, 'filtered': 0, 'still_empty': 0})

    def test_still_empty_produces_no_record(self):
        model = _SettingsAwareModel(strict=[''], lenient=[''])
        events, stats = self._run(model)
        self.assertEqual(_by_name(events, 'new_transcription'), [])
        self.assertEqual(stats, {'attempted': 1, 'recovered': 0, 'filtered': 0, 'still_empty': 1})

    def test_lenient_hallucination_is_filtered(self):
        model = _SettingsAwareModel(strict=[''], lenient=['Altyazı M.K.'])
        events, stats = self._run(model, filter_fn=lambda text: text == 'Altyazı M.K.')
        self.assertEqual(_by_name(events, 'new_transcription'), [])
        self.assertEqual(stats, {'attempted': 1, 'recovered': 0, 'filtered': 1, 'still_empty': 0})

    def test_non_empty_final_is_not_retried(self):
        model = _SettingsAwareModel(strict=['Merhaba'], lenient=['YANLIS'])
        events, stats = self._run(model, wait_for_news=1)
        self.assertEqual([n['text'] for n in _by_name(events, 'new_transcription')], ['Merhaba'])
        self.assertEqual(len(model.calls), 1)
        self.assertEqual(stats['attempted'], 0)

    def test_counters_reset_on_new_session(self):
        self._run(_SettingsAwareModel(strict=[''], lenient=['']))
        _, stats = self._run(_SettingsAwareModel(strict=['Merhaba'], lenient=[]), wait_for_news=1)
        self.assertEqual(stats['attempted'], 0)


if __name__ == '__main__':
    unittest.main()
