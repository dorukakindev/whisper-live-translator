# -*- coding: utf-8 -*-
"""W17: _resample_filter FIR onbellegi — determinizm + perf sozlesmesi.

Denetim sonucu: mevcut kod ZATEN lru_cache(maxsize=8) kullaniyor — degisiklik
gerekmedi. Bu dosya sozlesmeyi kilitler: ayni (up,down) icin firwin bir kez
kosar, cache ayni nesneyi verir, sinir boyutu asilmaz. Regresyon (orn.
dekoratorun dusmesi) bu testte FAIL verir.
"""
import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import buyedektir as b  # noqa: E402


class ResampleFilterCacheTests(unittest.TestCase):

    def setUp(self):
        b._resample_filter.cache_clear()

    def test_filter_designed_once_per_ratio(self):
        """Ayni (up,down) icin firwin bir kez kosmali; sonrakiler cache'ten."""
        x = b.np.arange(1323, dtype=b.np.int16)
        with patch.object(b.signal, 'firwin', wraps=b.signal.firwin) as spy:
            for _ in range(5):
                b._resample_int16(x, 44100, 16000)
        self.assertEqual(spy.call_count, 1,
                         f'firwin {spy.call_count} kez tasarlandi (cache yok)')

    def test_stream_resampler_reuses_filter_across_chunks(self):
        """StreamResampler chunk basina _resample_int16 cagirir; filtre
        akis boyunca bir kez tasarlanmali (canli yolun gercek maliyeti)."""
        x = b.np.arange(1323, dtype=b.np.int16)
        with patch.object(b.signal, 'firwin', wraps=b.signal.firwin) as spy:
            sr = b.StreamResampler(44100, 16000)
            for _ in range(10):
                sr.process(x)
        self.assertEqual(spy.call_count, 1,
                         f'stream resampler firwin\'i {spy.call_count} kez cagirdi')

    def test_cache_returns_identical_object_and_output(self):
        """Cache hit ayni nesneyi verir -> cikti bit-birebir ayni."""
        f1 = b._resample_filter(160, 441)
        f2 = b._resample_filter(160, 441)
        self.assertIs(f1, f2, 'cache ayni filtre nesnesini dondurmedi')
        x = b.np.arange(2000, dtype=b.np.int16)
        b.np.testing.assert_array_equal(
            b._resample_int16(x, 44100, 16000),
            b._resample_int16(x, 44100, 16000))

    def test_cache_bounded(self):
        """Patolojik oranlar cache'i sinirsiz buyutemez (maxsize=8)."""
        for rate in range(8000, 8020):
            b._resample_int16(b.np.zeros(240, dtype=b.np.int16), rate, 16000)
        self.assertLessEqual(b._resample_filter.cache_info().currsize, 8,
                             'FIR cache sinirsiz buyudu')


if __name__ == '__main__':
    unittest.main()
