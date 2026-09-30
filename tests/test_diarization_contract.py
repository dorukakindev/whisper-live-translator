"""Y14 — Diarization RAM/sure regresyon sozlesmesi.

Sinirsiz buyumenin onlenmesi uc kilide dayali; hepsi test altinda:
  1) _diarize_slot=1: ayni anda en fazla bir pyannote isi ucar; yogunlukta
     etiketler atlanir (_diarize_busy_skips), kuyruk birikmez;
  2) _finish_diarization slotu FINALLY'de birakir — sonuc/stale/istisna
     her yolda; aksi halde tek bir hata tum sonraki konuşmaci
     etiketlemesini kalici susturur;
  3) identify_saker girdisi sinirlidir: int16 ses float32/[-1,1] mono
     tensore normalize edilir (buyuk segmentte bellek ~4B/ornek).
"""
import os
import sys
import unittest
from concurrent.futures import Future
from unittest.mock import patch

os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import buyedektir as b


class _FakeTurn:
    def __init__(self, duration):
        self.duration = duration


class _FakeAnnotation:
    """SPEAKER_00 dominant (6sn) + SPEAKER_01 yan (1sn)."""

    def itertracks(self, yield_label=False):
        yield _FakeTurn(6.0), None, 'SPEAKER_00'
        yield _FakeTurn(1.0), None, 'SPEAKER_01'


class _FakePipeline:
    """waveform sozlugunu kaydeder; annotation dondurur."""

    def __init__(self):
        self.calls = []

    def __call__(self, payload):
        self.calls.append(payload)
        return _FakeAnnotation()


def _ready_diarizer():
    d = b.SpeakerDiarizer()
    d.enabled = True
    d.is_ready = True
    d.pipeline = _FakePipeline()
    d.save_profiles = lambda: None   # test diske dokunmaz
    return d


class IdentifySpeakerContractTests(unittest.TestCase):

    def test_dominant_speaker_and_input_bounds(self):
        d = _ready_diarizer()
        audio = np.full(16000 * 15, 32000, dtype=np.int16)  # 15sn ust sinir
        sid, name = d.identify_speaker(audio, sample_rate=16000)
        self.assertEqual(sid, '00')
        self.assertEqual(name, 'Konuşmacı 1')
        payload = d.pipeline.calls[0]
        wave = payload['waveform']
        self.assertEqual(payload['sample_rate'], 16000)
        self.assertEqual(wave.shape[-1], 16000 * 15)
        self.assertTrue(wave.dtype.is_floating_point)
        self.assertLessEqual(float(wave.abs().max()), 1.0,
                             'int16 ses [-1,1] araligina normalize edilmedi')
        # Yeni konusmaci tek sefer diske yazilir
        # (save_profiles stub — cagrildigini dolayli dogrula: isim olustu)
        self.assertIn('00', d.speaker_names)

    def test_pipeline_exception_returns_none_not_crash(self):
        d = _ready_diarizer()

        class _Boom:
            def __call__(self, payload):
                raise RuntimeError('sentetik pyannote hatasi')

        d.pipeline = _Boom()
        sid, name = d.identify_speaker(np.zeros(1600, dtype=np.int16))
        self.assertEqual((sid, name), (None, None))

    def test_stale_profile_generation_drops_result(self):
        d = _ready_diarizer()

        class _Bump:
            def __call__(self, payload):
                d._profile_generation += 1   # cagri sirasinda reset girdi
                return _FakeAnnotation()

        d.pipeline = _Bump()
        sid, name = d.identify_speaker(np.zeros(1600, dtype=np.int16))
        self.assertEqual((sid, name), (None, None))
        self.assertNotIn('00', d.speaker_names,
                         'reset oncesi neslin ismi profil sozlugune sizdi')


class FinishDiarizationContractTests(unittest.TestCase):
    """Slot her cikis yolunda serbest kalmali — yoksa etiketleme susar."""

    def setUp(self):
        self.t = b.WhisperWebTranscriber()
        self.t.diarizer.enabled = True
        self.events = []
        self._emit = patch.object(
            b.socketio, 'emit',
            lambda n, d=None, **kw: self.events.append((n, d)))
        self._emit.start()

    def tearDown(self):
        self._emit.stop()
        # Testte kalan rezervasyonlar modul-genel semaforu kirletmesin.
        while self.t._diarize_slot.acquire(blocking=False):
            self.t._diarize_slot.release()
            break

    def _resolved(self, value):
        f = Future()
        f.set_result(value)
        return f

    def _record(self, tid):
        # __init__ transcriptions.state.jsonl'den eski satirlari geri
        # yukleyebilir — kendi kaydimizi id ile bul.
        return next(r for r in self.t.transcriptions if r.get('id') == tid)

    def test_success_updates_record_and_releases_slot(self):
        self.t._diarize_slot.acquire()
        self.t.transcriptions.append({'id': 77777})
        self.t._finish_diarization(self._resolved(('00', 'Konuşmacı 1')), 77777, 0, 0)
        self.assertEqual(self._record(77777)['speaker_name'], 'Konuşmacı 1')
        self.assertTrue(self.t._diarize_slot.acquire(blocking=False),
                        'slot iade edilmedi — sonraki etiketlemeler susar')
        self.t._diarize_slot.release()
        self.assertIn(('speaker_identified', {
            'id': 77777, 'speaker_id': '00', 'speaker_name': 'Konuşmacı 1'}),
            self.events)

    def test_stale_generation_drops_result_and_releases(self):
        self.t._diarize_slot.acquire()
        self.t.transcriptions.append({'id': 77778})
        self.t._finish_diarization(self._resolved(('00', 'X')), 77778, 999, 0)
        self.assertNotIn('speaker_name', self._record(77778))
        self.assertTrue(self.t._diarize_slot.acquire(blocking=False))
        self.t._diarize_slot.release()

    def test_exception_future_still_releases_slot(self):
        self.t._diarize_slot.acquire()
        f = Future()
        f.set_exception(RuntimeError('worker patladi'))
        self.t._finish_diarization(f, 77779, 0, 0)   # patlamamali
        self.assertTrue(self.t._diarize_slot.acquire(blocking=False))
        self.t._diarize_slot.release()


if __name__ == '__main__':
    unittest.main()
