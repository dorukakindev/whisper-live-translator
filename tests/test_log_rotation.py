"""buyedektir.log rotation sozlesmesi (X2).

transcriptions.txt 5MB'de rotate oluyor; buyedektir.log icin de ayni
siniri kilitler: uzun oturumlarda log dosyasi sinirsiz buyumemeli.
Konfigurasyon degisikligi (handler turu, maxBytes, backupCount)
regresyon olarak yakalanir."""
import logging
import os
import sys
import unittest
from logging.handlers import RotatingFileHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import buyedektir as b


class TestLogRotation(unittest.TestCase):
    def test_file_handler_is_rotating_and_bounded(self):
        logger = logging.getLogger('buyedektir')
        baseline = list(logger.handlers)
        logger = b.setup_logging()
        try:
            file_handlers = [h for h in logger.handlers
                             if isinstance(h, RotatingFileHandler)
                             and h not in baseline]
            self.assertTrue(file_handlers,
                            'buyedektir.log RotatingFileHandler ile yazilmiyor')
            for h in file_handlers:
                self.assertGreater(h.maxBytes, 0, 'rotation siniri yok')
                self.assertLessEqual(h.maxBytes, 10 * 1024 * 1024,
                                     'rotation siniri 10MB ustunde')
                # Sinir testi degil, sözleşme: kurulum tam olarak 3 yedek tutar.
                self.assertEqual(h.backupCount, 3, 'yedek sayisi 3 olmali')
                self.assertEqual((h.encoding or '').lower(), 'utf-8')
        finally:
            # setup_logging her cagrida dosya+KONSOL isleyicisi ekler; testin
            # ekledigi tum isleyicileri geri al (import zamani eklenenler
            # korunur) ki sonraki testlere cikti yinelenmesin.
            for h in [h for h in logger.handlers if h not in baseline]:
                logger.removeHandler(h)
                if isinstance(h, RotatingFileHandler):
                    h.close()
                else:
                    # Konsol isleyicisi sys.stdout'u saran TextIOWrapper tutar;
                    # GC'de buffer'i kapatmamasi icin akis govdeden ayrilir.
                    stream = getattr(h, 'stream', None)
                    try:
                        if stream is not None:
                            stream.detach()
                    except (ValueError, AttributeError):
                        pass

    def test_rotation_actually_rolls_over(self):
        """Handler'in stdlib rollover davranisi: maxBytes asilinca .1 uretilir."""
        import logging
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'probe.log')
            handler = RotatingFileHandler(path, maxBytes=1024,
                                          backupCount=2, encoding='utf-8')
            probe = logging.getLogger('rotation-probe')
            probe.addHandler(handler)
            probe.setLevel(logging.DEBUG)
            for i in range(50):
                probe.debug('x' * 200 + str(i))
            self.assertTrue(os.path.exists(path + '.1'),
                            'maxBytes asiminda .1 uretilmedi')
            self.assertLess(os.path.getsize(path), 2048,
                            'aktif log rotation sonrasi buyuk kaldi')
            probe.removeHandler(handler)
            handler.close()


if __name__ == '__main__':
    unittest.main()
