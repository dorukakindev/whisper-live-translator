"""Model takas sozlesmesi (X3).

Mid-capture model degisiminde gozlenen dogrulama: tek-load kapisi,
_model_lock altinda swap + eski modelin kilit disinda GC'si, hata
durumunda mevcut modelin korunmasi, partial'in non-blocking skip'i,
model'suz start reddi. Uretim kodu denetim sonrasi degismedi;
bu testler sozlesmeyi regresyona karsi kilitler."""
import os
import sys
import threading
import time
import types
import unittest
from unittest.mock import patch

# Test ortami: buyedektir import'u .env okumasina/anahtar dogrulamasina
# bagli yan etki birakmasin (CI'da env tasinmamis olabilir).
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import buyedektir as b


class _StubWhisperModel:
    """faster_whisper.WhisperModel stand-in'i: agir model indirme yok."""

    created = []

    def __init__(self, *args, **kwargs):
        _StubWhisperModel.created.append((args, kwargs))

    def transcribe(self, *args, **kwargs):
        return [], types.SimpleNamespace(language='tr')


class _RaisingWhisperModel:
    def __init__(self, *args, **kwargs):
        raise RuntimeError('sentetik yukleme hatasi')


class _OldModel:
    """Swap oncesi yerinde duran ayri-sinif model stand-in'i."""
    pass


def _fresh_transcriber(test):
    t = b.transcriber
    saved = {
        'current_model': t.current_model,
        'current_model_name': t.current_model_name,
        'session_id': t._session_id,
        'utterance_seq': t._utterance_seq,
        'skips': t._partial_model_busy_skips,
        'is_running': t.is_running,
    }
    test.addCleanup(_restore, t, saved)
    return t


def _restore(t, saved):
    t.current_model = saved['current_model']
    t.current_model_name = saved['current_model_name']
    t._session_id = saved['session_id']
    t._utterance_seq = saved['utterance_seq']
    t._partial_model_busy_skips = saved['skips']
    t.is_running = saved['is_running']


class ModelSwapContractTests(unittest.TestCase):
    def test_concurrent_load_rejected(self):
        """Ikinci es-zamanli load_model 'devam ediyor' ile reddedilir."""
        t = _fresh_transcriber(self)
        with t._model_load_lock:
            result = t.load_model('kucuk-model')
        self.assertFalse(result['success'])
        self.assertIn('devam ediyor', result['error'])

    def test_swap_waits_for_model_lock(self):
        """Yeni model current_model'e ancak _model_lock serbest kalinca yazilir."""
        t = _fresh_transcriber(self)
        old = _OldModel()
        t.current_model = old
        swapped = threading.Event()

        def _load():
            with patch.dict(sys.modules,
                            {'faster_whisper': types.SimpleNamespace(
                                WhisperModel=_StubWhisperModel)}):
                t._load_model_unlocked('yeni-model', force_cpu=True)
            swapped.set()

        _StubWhisperModel.created.clear()
        t._model_lock.acquire()
        try:
            th = threading.Thread(target=_load, daemon=True)
            th.start()
            # Yukleme thread'i yeni modeli kurup _model_lock'a varana dek bekle;
            # ancak o zaman 'kilit doluyken swap olmadi' iddiasi anlamli.
            deadline = time.monotonic() + 5
            while not _StubWhisperModel.created and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(_StubWhisperModel.created,
                            'stub model kurulmadi — kilit iddiasi anlamsiz')
            time.sleep(0.2)  # thread'in with _model_lock'a vardigindan emin ol
            # Kilit dolu: swap henuz gerceklesmedi — eski nesne yerinde.
            self.assertIs(t.current_model, old)
            t._model_lock.release()
            th.join(timeout=10)
        finally:
            if t._model_lock.locked():
                t._model_lock.release()
        self.assertTrue(swapped.is_set(), 'yukleme threadi bitmedi')
        self.assertIsNot(t.current_model, old)
        self.assertIsInstance(t.current_model, _StubWhisperModel)
        self.assertEqual(t.current_model_name, 'yeni-model')

    def test_failed_load_preserves_current_model(self):
        """Yukleme hatasi mevcut modeli bozmaz; current_model ayni nesne kalir."""
        t = _fresh_transcriber(self)
        old = _StubWhisperModel()
        t.current_model = old
        with patch.dict(sys.modules,
                        {'faster_whisper': types.SimpleNamespace(
                            WhisperModel=_RaisingWhisperModel)}):
            result = t._load_model_unlocked('bozuk-model', force_cpu=True)
        self.assertFalse(result['success'])
        self.assertIs(t.current_model, old)

    def test_partial_skips_when_model_lock_busy(self):
        """Partial non-blocking: kilit doluyken atlar, sayac artar, hata yok."""
        t = _fresh_transcriber(self)
        t.current_model = _StubWhisperModel()
        sid = 7
        t._session_id = sid
        t.is_running = True
        skips_before = t._partial_model_busy_skips
        audio = np.zeros(16000, dtype=np.int16)
        with t._model_lock:
            t._transcribe_partial(audio, sid, t._utterance_seq,
                                  result_generation=t._result_generation)
        self.assertEqual(t._partial_model_busy_skips, skips_before + 1)

    def test_start_requires_loaded_model(self):
        """current_model None iken start_capture 'Once model yukleyin' dondurur."""
        t = _fresh_transcriber(self)
        t.current_model = None
        result = t.start_capture(device_id=0)
        self.assertFalse(result[0])
        self.assertIn('model', result[1].lower())


if __name__ == '__main__':
    unittest.main()
