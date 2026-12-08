"""Kredisiz okunuş regresyon testi: elle yazılmış gerçekçi HAM model çıktıları.

Ücretli test_cevap_onerisi.py ile AYNI otomatik denetimleri
(tests/okunus_denetimleri.py: yabancı yazı sızıntısı, ja dışında tire, ton
işareti, Türkçe sızıntı) gerçek /api/generate_ai_response rotası üzerinden
uygular; yalnız sağlayıcı çağrısı (answer_question) sabit ham çıktıyla
sahtelenir. Normalizasyon/parse gerilemelerini API kredisi harcamadan yakalar.
Vurgu işareti (stress_marks) açık ve kapalı durumları da kapsanır.
"""
import json
import os
import sys
import tempfile
import unittest
from unittest.mock import patch

_HERE = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.dirname(_HERE)
sys.path.insert(0, _ROOT)
sys.path.insert(0, _HERE)
_TMP = tempfile.mkdtemp(prefix='wlt-okunus-')
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
os.environ['WHISPER_SPEAKER_PROFILE_FILE'] = os.path.join(_TMP, 'speaker_profiles.json')

import buyedektir as b  # noqa: E402
import okunus_denetimleri  # noqa: E402

# (hedef dil, mesaj, ham model çıktısı [modelin gerçekte yazdığı biçimde:
# kod çiti, tire, kesme, büyük harf vurgu, sızan yazı], beklenen okunuşlar
# (vurgu kapalı), beklenen okunuşlar (vurgu açık))
FIXTURES = [
    ('ru', 'Как дела?',
     '{"options":[{"translation":"Хорошо, спасибо!","turkish":"İyi, teşekkürler!",'
     '"romanized":"haraŞO, spaSİbo"},{"translation":"А у тебя?","turkish":"Ya sende?",'
     '"romanized":"a u tiBYA"}],"detected_lang":"ru"}',
     ['haraşo, spasibo', 'a u tibya'], ['haraŞO, spaSİbo', 'a u tiBYA']),
    ('es', '¿Cómo estás?',
     '```json\n{"options":[{"translation":"¡Muy bien! ¿Y tú?","turkish":"Çok iyi! Ya sen?",'
     '"romanized":"Muy byen / i TU"},{"translation":"Todo bien, gracias.","turkish":'
     '"Her şey yolunda, teşekkürler.","romanized":"TOdo byen / GRAsyas"}],'
     '"detected_lang":"es"}\n```',
     ['muy byen / i tu', 'todo byen / grasyas'], ['muy byen / i tu', 'TOdo byen / GRAsyas']),
    ('it', 'Come stai?',
     '{"options":[{"translation":"Sto bene, grazie!","turkish":"İyiyim, sağ ol!",'
     '"romanized":"sto BEne / GRAtsie"}],"detected_lang":"it"}',
     ['sto bene / gratsie'], ['sto BEne / GRAtsie']),
    ('de', 'Wie geht es dir?',
     'Hier ist die Antwort: {"options":[{"translation":"Sehr gut, danke!",'
     '"turkish":"Çok iyi, teşekkürler!","romanized":"zeer gut, DANke"}],'
     '"detected_lang":"de-DE"}',
     ['zeer gut, danke'], ['zeer gut, DANke']),
    ('ar', 'كيف حالك؟',
     '{"options":[{"translation":"الحمد لله، منيح","turkish":"Hamdolsun, iyiyim",'
     '"romanized":"el-hamdu lillah / MNIH"},{"translation":"شكراً","turkish":"Sağ ol",'
     '"romanized":"SHUKran"}],"detected_lang":"ar"}',
     ['el hamdu lillah / mnih', 'şukran'], ['el hamdu lillah / mnih', 'ŞUKran']),
    ('ja', '元気？',
     '{"options":[{"translation":"うん、元気だよ！","turkish":"Evet, iyiyim!",'
     '"romanized":"un / GENki da yo"},{"translation":"好きですか？","turkish":'
     '"Seviyor musun?","romanized":"suki desu ka"}],"detected_lang":"ja"}',
     ['un / genki-da-yo', 'suki-des-ka'], ['un / genki-da-yo', 'suki-des-ka']),
    ('zh', '你好吗？',
     '{"options":[{"translation":"我很好，你呢？","turkish":"İyiyim, ya sen?",'
     '"romanized":"vo hın HAO / nı nı"}],"detected_lang":"zh"}',
     ['vo hın hao / nı nı'], ['vo hın hao / nı nı']),
    ('ko', '잘 지내요?',
     '{"options":[{"translation":"네, 잘 지내요","turkish":"Evet, iyiyim",'
     '"romanized":"ne / jal jinaeyo"}],"detected_lang":"ko"}',
     ['ne / cal cineyo'], ['ne / cal cineyo']),
]


def _client():
    c = b.app.test_client()
    c.environ_base['HTTP_X_WHISPER_TOKEN'] = b.APP_TOKEN
    return c


class TestOkunusFixtures(unittest.TestCase):
    def _run(self, lang, message, raw, stress_marks):
        prompts = []

        def fake(text, **_kw):
            prompts.append(text)
            return {'response': raw}

        body = {'text': message, 'mode': 'answer', 'target_lang': lang,
                'tone': 'arkadasca'}
        if stress_marks is not None:
            body['stress_marks'] = stress_marks
        with patch.object(b.transcriber.openai_responder, 'answer_question', fake), \
                patch.object(b.socketio, 'emit', lambda *a, **k: None):
            r = _client().post('/api/generate_ai_response', json=body).get_json()
        return r, prompts

    def test_fixtures_stress_off_and_on(self):
        for lang, message, raw, expected_off, expected_on in FIXTURES:
            for stress, expected in ((None, expected_off), (False, expected_off),
                                     (True, expected_on)):
                with self.subTest(lang=lang, stress=stress):
                    r, prompts = self._run(lang, message, raw, stress)
                    self.assertTrue(r.get('success'), r)
                    romanized = [o['romanized'] for o in r['options']]
                    self.assertEqual(romanized, expected)
                    for opt in r['options']:
                        problems = okunus_denetimleri.option_problems(
                            b.transcriber, lang, opt['translation'], opt['romanized'])
                        self.assertEqual(problems, [], opt)
                    # Vurgu kurali yalniz acikken ve yalniz vurgu dillerinde prompta girer
                    has_rule = any('VURGU İŞARETİ' in p for p in prompts)
                    self.assertEqual(has_rule, bool(stress) and lang in b.STRESS_MARK_LANGS)
                    # Emoji talimati kalmadi
                    self.assertFalse(any('emoji olsun' in p for p in prompts))

    def test_stress_off_is_byte_identical_to_legacy(self):
        # Kapaliyken eski yol: buyuk harf kucuge iner, kural prompta girmez.
        self.assertEqual(b._build_pronunciation_guide('ru'),
                         b._build_pronunciation_guide('ru', False))
        self.assertNotIn('VURGU', b._build_pronunciation_guide('ja', True))
        self.assertEqual(
            b._normalize_turkish_pronunciation('haraŞO', 'ru', phonetic=True), 'haraşo')
        # Cumle basi buyuk harf ve tamami buyuk kelime vurgu sayilmaz
        self.assertEqual(
            b._normalize_turkish_pronunciation('Hola / DA', 'es', phonetic=True,
                                               stress_marks=True), 'hola / da')

    def test_stress_on_off_same_letters(self):
        # (dil, vurgusuz model ciktisi, ayni okunusun vurgulu yazimi)
        cases = [
            ('ru', 'haraşo, spasibo', 'haraŞO, spaSİbo'),
            ('ru', 'bıstra', 'BIstra'),                   # Rusca vurgulu ı (B8)
            ('ar', 'el shams / kabl', 'el SHAms / KAbl'),  # el+gunes harfi, tam kelime (B6)
            ('ar', 'şukran', 'şukRAN'),
            ('es', 'komo estas', 'KOmo esTAS'),
            ('de', 'zeer gut, danke', 'zeer gut, DANke'),
            ('it', 'grazie mille', 'GRAzie MIlle'),
            ('pt', 'obrigado', 'obriGAdo'),
        ]
        N = b._normalize_turkish_pronunciation
        for lang, plain, stressed in cases:
            with self.subTest(lang=lang, text=stressed):
                off = N(plain, lang, phonetic=True)
                on = N(stressed, lang, phonetic=True, stress_marks=True)
                self.assertEqual(b._turkish_lower(on.replace('I', 'ı')), off)
                self.assertNotEqual(on, off)              # vurgu en az bir harfte kaldi
        self.assertEqual(N('BIstra', 'ru', phonetic=True, stress_marks=True), 'BIstra')
        self.assertEqual(N('el SHAms', 'ar', phonetic=True, stress_marks=True)[:3], 'eşŞ')

    def test_stress_marker_constants(self):
        # B7: isaretler gorunmez PUA karakteri; kaynakta kacisla yazili olmali.
        self.assertEqual((b._STRESS_OPEN, b._STRESS_CLOSE), (chr(0xE000), chr(0xE001)))
        with open(b.__file__, encoding='utf-8') as f:
            source = f.read()
        self.assertNotIn(chr(0xE000), source)
        self.assertNotIn(chr(0xE001), source)

    def test_invalid_stress_flag_rejected(self):
        r = _client().post('/api/generate_ai_response', json={
            'text': 'hi', 'mode': 'answer', 'target_lang': 'es',
            'stress_marks': 'true'})
        self.assertEqual(r.status_code, 400)

    def test_rephrase_of_validation(self):
        for bad in (123, '', '   ', 'a' * 501):
            with self.subTest(bad=repr(bad)[:20]):
                r = _client().post('/api/generate_ai_response', json={
                    'text': 'Как дела?', 'mode': 'answer', 'target_lang': 'ru',
                    'rephrase_of': bad})
                self.assertEqual(r.status_code, 400)

    def test_rephrase_skips_cache_and_enters_tail(self):
        lang, message, raw = FIXTURES[0][:3]
        b._answer_cache_clear()
        try:
            # Normal cevap onbellege yazilir...
            r, prompts = self._run(lang, message, raw, None)
            self.assertTrue(r.get('success'))
            self.assertEqual(len(prompts), 2)
            self.assertTrue(all('evet/hayir sorusuysa' in p for p in prompts))
            self.assertFalse(any('SOYLENEN' in p for p in prompts))
            # ...ama rephrase onbellegi ne okur ne yazar, her seferinde saglayiciya gider.
            cache_calls = []
            for _ in range(2):
                prompts = []

                def fake(text, **_kw):
                    prompts.append(text)
                    return {'response': raw}
                with patch.object(b.transcriber.openai_responder, 'answer_question', fake), \
                        patch.object(b.socketio, 'emit', lambda *a, **k: None), \
                        patch.object(b, '_answer_cache_get',
                                     lambda *a: cache_calls.append('get')), \
                        patch.object(b, '_answer_cache_put',
                                     lambda *a: cache_calls.append('put')):
                    r = _client().post('/api/generate_ai_response', json={
                        'text': message, 'mode': 'answer', 'target_lang': lang,
                        'rephrase_of': 'Всё хорошо, спасибо большое'}).get_json()
                self.assertTrue(r.get('success'), r)
                self.assertFalse(r.get('cached'))
                self.assertEqual(len(prompts), 2)
                for p in prompts:
                    tail = p.split('OZEL GOREV', 1)[1]
                    self.assertIn('SOYLENEN: Всё хорошо, спасибо большое', tail)
                    self.assertIn(f'IPUCU: {message}', tail)
                    self.assertNotIn('MESAJ: ', p)
            self.assertEqual(cache_calls, [])
        finally:
            b._answer_cache_clear()

    def test_rephrase_language_comes_from_rephrase_not_turkish_text(self):
        # 'Soylemek istedigim su' karti: text Turkce niyet, rephrase_of yabanci cumle.
        prompts = []

        def fake(text, **_kw):
            prompts.append(text)
            return {'response': FIXTURES[0][2]}
        # Gecmiste 'Soyledim' ile onaylanmis bir tur var (C5)
        history = [{'role': 'me', 'text': 'Большое спасибо', 'turkish': 'Çok teşekkürler'}]
        with patch.object(b.transcriber.openai_responder, 'answer_question', fake), \
                patch.object(b.socketio, 'emit', lambda *a, **k: None), \
                patch.object(b.transcriber, 'get_conversation_snapshot',
                             lambda limit=8: history):
            r = _client().post('/api/generate_ai_response', json={
                'text': 'Teşekkürler', 'mode': 'answer', 'target_lang': 'auto',
                'rephrase_of': 'Большое спасибо за помощь'}).get_json()
        self.assertTrue(r.get('success'), r)
        self.assertEqual(len(prompts), 2)
        for p in prompts:
            self.assertIn('RUSÇA (ru)', p)          # dil rephrase_of'tan tespit edildi
            self.assertNotIn('JAPONCA', p)          # genis auto rehberi degil
            self.assertIn('IPUCU: Teşekkürler', p)
            # C5: gecmis ve 'ileri tasi' notu rephrase isteminde yok
            self.assertNotIn('ILERI tasi', p)
            self.assertNotIn('[Ben]:', p)
            # C6: 'MESAJ Turkce ise Turkce cevap' yok; dil SOYLENEN'e bagli
            self.assertNotIn('MESAJ Turkce ise', p)
            self.assertIn("translation'in dili = asagidaki SOYLENEN cumlenin dili", p)
        self.assertEqual([o['language'] for o in r['options']], ['ru', 'ru'])

    def test_translate_modes_have_deadline_and_timeout(self):
        # D4: ceviri cagrilari sure siniri tasir; sure dolunca timed_out doner.
        import time as _time
        for mode in ('translate', 'translate_dual'):
            seen = []

            def fake(text, **kw):
                seen.append(kw.get('response_snapshot') or {})
                return None
            body = {'text': 'merhaba', 'mode': mode, 'target_lang': 'ru'}
            with self.subTest(mode=mode), \
                    patch.object(b.transcriber.openai_responder, 'answer_question', fake):
                started = _time.monotonic()
                r = _client().post('/api/generate_ai_response', json=body).get_json()
                deadline = seen[0].get('deadline')
                self.assertIsNotNone(deadline)
                self.assertAlmostEqual(deadline - started, b._AI_TRANSLATE_DEADLINE_S, delta=2)
                # None yanit, sure dolmadan: acik hata, timed_out yok
                self.assertEqual(r, {'success': False, 'error': 'Çeviri başarısız'})
                with patch.object(b, '_AI_TRANSLATE_DEADLINE_S', 0.5):
                    r = _client().post('/api/generate_ai_response', json=body).get_json()
                self.assertFalse(r['success'])
                self.assertTrue(r.get('timed_out'), r)
                self.assertIn('saniyede yanıt vermedi', r['error'])

    def test_translate_modes_honor_stress(self):
        raw = json.dumps({'translation': 'Хорошо', 'turkish': 'İyi',
                          'romanized': 'haraŞO'})
        for mode in ('translate', 'translate_dual'):
            for stress, expected in ((False, 'haraşo'), (True, 'haraŞO')):
                with self.subTest(mode=mode, stress=stress), \
                        patch.object(b.transcriber.openai_responder, 'answer_question',
                                     lambda text, **kw: {'response': raw}):
                    r = _client().post('/api/generate_ai_response', json={
                        'text': 'iyi', 'mode': mode, 'target_lang': 'ru',
                        'stress_marks': stress}).get_json()
                    self.assertTrue(r.get('success'), r)
                    self.assertEqual(r['romanized'], expected)


if __name__ == '__main__':
    unittest.main()
