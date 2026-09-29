"""W13: hazir kaliplar veri tutarliligi.

QUICK_PHRASES (static/quick-phrases.js) _gen_phrases.py ile
_normalize_turkish_pronunciation motorundan uretilir. Bu test elle-duzenleme
veya eski-motor driftini yakalar:

  * her kalip {tr,t,o} uclusunu eksiksiz tasir,
  * her 'o' (okunus) motorun finalize ciktisina birebir esit
    (F(o) == o — Turkce-okunabilir charset, noktalama, tekrar kurali),
  * kalip dilleri PRONUNCIATION_GUIDES'in alt kumesi (rehbersiz dilde
    kalip okunusu guvenilmez olur).
"""
import json
import os
import re
import sys
import unittest

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, _ROOT)
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'

import buyedektir as b  # noqa: E402

_SRC = os.path.join(_ROOT, 'static', 'quick-phrases.js')


def _phrases():
    src = open(_SRC, encoding='utf-8').read()
    m = re.search(r'const QUICK_PHRASES = (\{.*?\n\});', src, re.S)
    assert m, 'QUICK_PHRASES blogu static/quick-phrases.js icinde bulunamadi'
    return json.loads(m.group(1))


class QuickPhrasesTests(unittest.TestCase):
    def test_every_phrase_has_three_fields(self):
        for lang, phrases in _phrases().items():
            self.assertTrue(phrases, f'{lang}: bos kalip listesi')
            for i, p in enumerate(phrases):
                with self.subTest(lang=lang, i=i):
                    for key in ('tr', 't', 'o'):
                        self.assertTrue(p.get(key),
                                        f'{lang}[{i}].{key} bos: {p!r}')

    def test_okunus_matches_engine_output(self):
        # Elle duzenlenmis veya eski motorla uretilmis okunuslar F(o) != o
        # uretir (charset, tekrar, noktalama kurali ihlali).
        for lang, phrases in _phrases().items():
            for i, p in enumerate(phrases):
                with self.subTest(lang=lang, i=i):
                    self.assertEqual(b._finalize_pronunciation(p['o']), p['o'],
                                     f'{lang}[{i}] okunus motora aykiri: {p["o"]!r}')

    def test_langs_are_guide_supported(self):
        guides = set(b.PRONUNCIATION_GUIDES.keys())
        for lang in _phrases():
            with self.subTest(lang=lang):
                self.assertIn(lang, guides,
                              f'{lang}: rehberde yok — okunus guvenilmez')

    def test_no_duplicate_turkish_labels_per_lang(self):
        # Ayni "tr" etiketi iki farkli karta koyulursa kullanici ayiramaz.
        for lang, phrases in _phrases().items():
            labels = [p['tr'] for p in phrases]
            with self.subTest(lang=lang):
                self.assertEqual(len(labels), len(set(labels)),
                                 f'{lang}: tekrar eden tr etiketi var')


if __name__ == '__main__':
    unittest.main(verbosity=2)
