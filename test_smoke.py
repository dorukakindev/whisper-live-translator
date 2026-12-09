#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Kalici regresyon paketi (pytest GEREKTIRMEZ).

Calistir:  python test_smoke.py
Cikis kodu: hepsi gecerse 0, bir test patlarsa 1.

Kapsam:
  1. 15 dil okunus tablosu (_normalize_turkish_pronunciation)
  2. Halusinasyon filtresi (cok dilli)
  3. Answer-mode sozlesmesi (paralel cevap + ai_options_partial streaming + dedup)
  4. Ayar sinirlari (update_settings: inf/nan/absurt reddi)
  5. Kurtarma parser'i (_salvage_answer_options)
  8-9. Ses tamponu ust sinirlari (MAX_UTTERANCE_S / MAX_PTT_S) — gercek
       _capture_audio thread'i sahte PyAudio ile calistirilarak dogrulanir
       (buyedektir.log'da kayitli gercek 29 GiB cokmesinin regresyon testi)

Not: import ~5-40sn surer (torch yok ama faster-whisper var). Normaldir.
"""
import atexit
import io
import json
import logging
import os
import queue as _queue_mod
import subprocess
import sys
import tempfile
import threading
import time

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
# Regresyon paketi gercek .env veya konusmaci profilini okumaz; tum state gecici
# dizindedir ve canli API dogrulamasi kapatilir.
_import_state = tempfile.TemporaryDirectory(prefix='whisper-smoke-')
os.environ['WHISPER_SKIP_DOTENV'] = '1'
os.environ['WHISPER_SPEAKER_PROFILE_FILE'] = os.path.join(
    _import_state.name, 'speaker_profiles.json'
)
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
# Gercek transkript gecmisine yazilmaz (clear isareti gecmisi gizlerdi).
os.environ['WHISPER_TRANSCRIPT_FILE'] = os.path.join(
    _import_state.name, 'transcriptions.txt')
os.environ['WHISPER_TRANSCRIPT_STATE_FILE'] = os.path.join(
    _import_state.name, 'transcriptions.state.jsonl')
os.environ['WHISPER_SAID_PHRASES_FILE'] = os.path.join(
    _import_state.name, 'said_phrases.json')
os.environ['WHISPER_LOG_FILE'] = os.path.join(
    _import_state.name, 'buyedektir.log')
# Gercek kalip deposu eski konumdan gecici klasore TASINMASIN.
os.environ.pop('WHISPER_SAID_PHRASES_DEFAULTED', None)

print("buyedektir import ediliyor (yavas olabilir)...")
import buyedektir


def _close_log_files():
    # Gecici klasor silinmeden once acik log dosyasini birak (Windows kilidi).
    for handler in list(buyedektir.logger.handlers):
        if isinstance(handler, logging.FileHandler):
            handler.close()
            buyedektir.logger.removeHandler(handler)


atexit.register(_close_log_files)

_failures = []


def check(cond, msg):
    if not cond:
        _failures.append(msg)
        print(f"  FARK: {msg}")


def make_client():
    client = buyedektir.app.test_client()
    client.environ_base['HTTP_X_WHISPER_TOKEN'] = buyedektir.APP_TOKEN
    return client


# ── 1. Okunus tablosu ──────────────────────────────────────────────
def test_pronunciation():
    N = buyedektir._normalize_turkish_pronunciation
    cases = [
        # (dil, girdi, beklenen)
        ('ja', 'hon wo yomimasu', 'hon-o yomimas'),   # wo->o edat baglanma
        ('ja', 'kore wa', 'kore-va'),
        ('ja', 'hajimemashite', 'hacimemaşte'),       # mashite devoicing
        ('ja', 'arigatou gozaimashita', 'arigatoo gozaimaşta'),  # mashita korundu
        ('ja', 'watashi wa ni juu go sai desu', 'vataşi-va ni-cuu go sai-des'),  # 'ni' SAYI (20), edat degil
        ('ja', 'gakkou ni ikimasu', 'gakkoo-ni ikimas'),         # 'ni' GERCEK edat -> baglanir
        ('zh', 'nı↘↗hao↘↗', 'nıhao'),                 # ton oku temizligi
        ('zh', 'nıhao / voşı', 'nıhao / voşı'),        # slash korunur
        ('es', 'mucho', 'muço'),                        # ch->ç
        ('es', 'casa', 'kasa'),                         # sert c->k
        ('ar', 'shukran', 'şukran'),                    # sh->ş
        ('ar', 'el shams', 'eşşams'),                   # gunes harfi asimilasyonu
        ('ru', 'что это', 'şto eto'),                   # düzensiz что->şto
        ('ru', 'почта', 'poçta'),                       # 'чта' etkilenmez
        ('it', 'giorno', 'corno'),                      # yumusak g
        ('it', 'ciao', 'çao'),
        ('pt', 'chamo', 'şamu'),
        ('de', 'ich', 'ih'),
        ('el', 'ευχαριστώ', 'efharisto'),               # ευ sessizden once ef
        ('el', 'εύκολο', 'efkolo'),                     # aksanli diftong
        ('ka', 'მადლობა', 'madloba'),
        ('sk', 'žena', 'jena'),
        ('sk', 'cena', 'tsena'),
        ('da', 'æble', 'eble'),
        ('sv', 'sjö', 'şö'),
        ('ko', 'annyeonghaseyo', 'annyonghaseyo'),
        ('fr', 'bonjur', 'bonjur'),                     # passthrough (agresif donusum yok)
        ('ja', 'Itai', 'itai'),                         # buyuk I -> i (dotless 'ı' DEGIL)
        ('ru', 'Igor', 'igor'),                         # generic fallback'te de buyuk I -> i
        ('ja', 'İyi', 'iyi'),                           # noktali İ -> i (hala dogru)
        ('tr', 'merhaba', ''),                          # Turkce -> okunus bos
    ]
    for lang, inp, exp in cases:
        out = N(inp, lang)
        check(out == exp, f"okunus {lang} {inp!r} -> {out!r} (beklenen {exp!r})")


# ── 2. Halusinasyon filtresi ───────────────────────────────────────
def test_hallucination():
    H = buyedektir.transcriber._is_likely_hallucination
    positives = [
        'ご視聴ありがとうございました。',
        'チャンネル登録お願いします',
        'Продолжение следует...',
        'İzlediğiniz için teşekkürler.',
        'Thank you.',
        '구독과 좋아요 부탁드립니다',
        'Subtítulos realizados por la comunidad de Amara.org',
        # initial_prompt yankisi (B6): tam metin ve tek cumle parcasi
        'Bu Türkçe bir konuşmadır. Lütfen sadece Türkçe yazıya dökün.',
        'Lütfen sadece Türkçe yazıya dökün.',
        'Bu Türkçe yazıya dökün. ' * 14,
        'Beni duyuyor musun? Beni duyuyor musun. Beni duyuyor musun! Beni duyuyor musun?',
        'これは日本語の会話です。日本語のみで文字起こしをしてください。',
        # CJK tekrar dongusu (B7): boslukyok, 4+ ardisik tekrar, len(cleaned)>=12 esigini gecmeli
        'ありがとうありがとうありがとうありがとう',
        '你好你好你好你好你好你好',  # 6x "你好" = 12 karakter
    ]
    for p in positives:
        check(H(p) is True, f"halusinasyon YAKALANMADI: {p!r}")
    negatives = [
        'こんにちは、今日は天気がいいですね。仕事は順調ですか？',
        'Merhaba, bugün nasılsın? İşler yolunda mı?',
        'Beni duyuyor musun? Beni duyuyor musun?',
        'Beni duyuyor musun? Beni duyuyor musun? Şimdi daha iyi olmalı.',
        'ありがとうございます、とても助かりました',
        'Gracias por la ayuda de ayer, fue muy útil para mi trabajo',
        'Привет, как у тебя дела сегодня? Что нового на работе?',
        # dogal kisa tekrar (2x) CJK tekrar filtresini yanlis tetiklememeli
        'はいはい、わかりました',
    ]
    for n in negatives:
        check(H(n) is False, f"gercek konusma YANLIS FILTRELENDI: {n!r}")


# ── 3. Answer-mode sozlesmesi (paralel + streaming + dedup) ─────────
def test_answer_contract():
    app = buyedektir.app
    client = make_client()
    sio = buyedektir.socketio.test_client(
        app, auth={'token': buyedektir.APP_TOKEN}
    )
    sio.get_received()  # baglanti olaylarini temizle
    responder = buyedektir.transcriber.openai_responder
    saved_key = responder.api_key
    saved_fn = responder.answer_question
    responder.api_key = 'test-key'
    parallel_barrier = threading.Barrier(2)
    answer_threads = set()
    answer_threads_lock = threading.Lock()

    def fake(text, **kw):
        with answer_threads_lock:
            answer_threads.add(threading.get_ident())
        parallel_barrier.wait(timeout=2)
        if 'kisa olumlu' in text:  # 1. paralel cagri (2 secenek)
            opts = [
                {'translation': 'Hai sou desu', 'turkish': 'Evet oyle', 'romanized': 'hay soo des'},
                {'translation': 'Hontou?', 'turkish': 'Gercekten mi?', 'romanized': 'hontoo'},
            ]
        else:  # 2. paralel cagri (2 secenek; biri tekrar -> dedup testi)
            opts = [
                {'translation': 'Hai sou desu', 'turkish': 'Evet oyle', 'romanized': 'hay soo des'},  # tekrar (dedup test)
                {'translation': 'Ganbatte', 'turkish': 'Kolay gelsin', 'romanized': 'ganbatte'},
            ]
        return {'response': json.dumps({'options': opts, 'detected_lang': 'ja'})}
    responder.answer_question = fake
    buyedektir._answer_cache_clear()

    try:
        # request_id ILE: kismi olaylar gelmeli, dedup uygulanmali
        r = client.post('/api/generate_ai_response', json={
            'text': 'Genki?', 'mode': 'answer', 'target_lang': 'ja', 'tone': 'arkadasca',
            'request_id': 'smoke-1'
        }).get_json()
        check(r.get('success') is True, f"answer success degil: {r}")
        check(len(answer_threads) >= 2,
              f"answer cagrilari gercekten paralel degil: thread={answer_threads}")
        # 4 ham secenek - 1 tekrar = 3 benzersiz
        result_options = r.get('options', [])
        check(len(result_options) == 3, f"dedup sonrasi secenek sayisi={len(result_options)} (beklenen 3)")
        translations = [opt.get('translation') for opt in result_options]
        check(
            set(translations) == {'Hai sou desu', 'Hontou?', 'Ganbatte'},
            f"dedup yanlis secenekleri korudu: {translations}"
        )
        check(
            translations.count('Hai sou desu') == 1,
            f"tekrar eden secenek tekilleştirilmedi: {translations}"
        )
        events = [e for e in sio.get_received() if e['name'] == 'ai_options_partial']
        check(len(events) == 2, f"kismi olay sayisi={len(events)} (beklenen 2)")
        for e in events:
            check(e['args'][0].get('request_id') == 'smoke-1', "kismi olay request_id yanlis")

        # request_id OLMADAN: kismi olay gitmemeli (geri uyumluluk)
        sio.get_received()
        r2 = client.post('/api/generate_ai_response', json={
            'text': 'Genki?', 'mode': 'answer', 'target_lang': 'ja', 'tone': 'arkadasca'
        }).get_json()
        check(r2.get('success') is True, "request_id'siz answer basarisiz")
        ev2 = [e for e in sio.get_received() if e['name'] == 'ai_options_partial']
        check(len(ev2) == 0, f"request_id yokken {len(ev2)} kismi olay gitti (beklenen 0)")

        # Iki model cagrisi da bozuk JSON dondururse ham metin Turkce anlam gibi
        # gosterilmemeli; istemci acik bir yeniden-dene hatasi almali.
        malformed = '<model-output>gecersiz-json</model-output>'
        responder.answer_question = lambda *a, **k: {'response': malformed}
        buyedektir._answer_cache_clear()  # 'Genki?' onbellekten donmesin
        r3 =client.post('/api/generate_ai_response', json={
            'text': 'Genki?', 'mode': 'answer', 'target_lang': 'ja', 'tone': 'arkadasca'
        }).get_json()
        check(r3.get('success') is False, f"bozuk JSON basarili sayildi: {r3}")
        check(r3.get('fallback') is True, f"bozuk JSON fallback etiketi yok: {r3}")
        check(malformed not in json.dumps(r3), "ham AI ciktisi istemciye sizdi")

        for translate_mode in ('translate_dual', 'translate'):
            translated = client.post('/api/generate_ai_response', json={
                'text': 'Merhaba', 'mode': translate_mode, 'target_lang': 'ja'
            }).get_json()
            check(
                translated.get('success') is False and translated.get('fallback') is True,
                f"{translate_mode} bozuk JSON'u basarili saydi: {translated}"
            )
            check(
                malformed not in json.dumps(translated),
                f"{translate_mode} ham AI ciktisini istemciye sizdirdi"
            )

        # Gecerli JSON kabugu ama zorunlu ceviri alanlari bos ise de basari sayilmasin.
        responder.answer_question = lambda *a, **k: {'response': '{"translation":"","turkish":""}'}
        empty_dual = client.post('/api/generate_ai_response', json={
            'text': 'Merhaba', 'mode': 'translate_dual', 'target_lang': 'ja'
        }).get_json()
        check(empty_dual.get('success') is False,
              f"bos translate_dual alanlari basarili sayildi: {empty_dual}")
    finally:
        responder.answer_question = saved_fn
        responder.api_key = saved_key
        buyedektir._answer_cache_clear()


def test_answer_cache():
    client = make_client()
    sio = buyedektir.socketio.test_client(buyedektir.app, auth={'token': buyedektir.APP_TOKEN})
    responder = buyedektir.transcriber.openai_responder
    saved_key, saved_fn = responder.api_key, responder.answer_question
    responder.api_key = 'test-key'
    calls = []
    result = {'ok': True}

    def fake(text, **kw):
        calls.append(text)
        if not result['ok']:
            return None
        style = 'A' if 'kisa olumlu' in text else 'B'
        return {'response': json.dumps({'options': [
            {'translation': f'Hi {style}1', 'turkish': f'Selam {style}1', 'romanized': 'hay'},
            {'translation': f'Hi {style}2', 'turkish': f'Selam {style}2', 'romanized': 'hay'},
        ], 'detected_lang': 'en'})}
    responder.answer_question = fake
    body = {'text': 'Hello there', 'mode': 'answer', 'target_lang': 'en', 'tone': 'arkadasca'}
    try:
        client.post('/api/clear')
        ai_samples = buyedektir.transcriber._latency_samples['ai']
        ai_samples.clear()
        first = client.post('/api/generate_ai_response', json=body).get_json()
        check(first.get('success') is True and len(calls) == 2, f'ilk cevap basarisiz: {first}')
        check(len(ai_samples) == 1, f'ai gecikmesi kaydedilmedi: {len(ai_samples)}')
        sio.get_received()
        second = client.post('/api/generate_ai_response', json=dict(body, request_id='c-1')).get_json()
        check(len(ai_samples) == 1, 'onbellek isabeti ai gecikmesine sayildi')
        stats_ai = client.get('/api/stats').get_json().get('latency', {}).get('ai')
        translation_shape = client.get('/api/stats').get_json()['latency']['translation']
        check(isinstance(stats_ai, dict) and set(stats_ai) == set(translation_shape),
              f'/api/stats latency.ai bicimi farkli: {stats_ai}')
        check(len(calls) == 2, f'onbellek isabetinde API cagrildi: {len(calls)}')
        check(second.get('cached') is True and second.get('options') == first.get('options'),
              f'onbellek sonucu farkli: {second}')
        events = [e for e in sio.get_received() if e['name'] == 'ai_options_partial']
        check(len(events) == 1 and events[0]['args'][0].get('request_id') == 'c-1',
              f'isabette kismi olay yayinlanmadi: {events}')
        client.post('/api/generate_ai_response', json=dict(body, tone='resmi'))
        check(len(calls) == 4, 'farkli ton ayni onbellek anahtarini kullandi')
        client.post('/api/clear')
        client.post('/api/generate_ai_response', json=body)
        check(len(calls) == 6, '/api/clear onbellegi temizlemedi')
        long_body = dict(body, text='This is a much longer message that should not be cached at all')
        client.post('/api/generate_ai_response', json=long_body)
        client.post('/api/generate_ai_response', json=long_body)
        check(len(calls) == 10, 'uzun mesaj onbellege alindi')
        result['ok'] = False
        failed_body = dict(body, text='See you tomorrow')
        client.post('/api/generate_ai_response', json=failed_body)
        result['ok'] = True
        ok = client.post('/api/generate_ai_response', json=failed_body).get_json()
        check(ok.get('success') is True and not ok.get('cached'), 'basarisiz sonuc onbellege yazildi')

        F = buyedektir._is_formulaic_message
        for text_in, expected in (('Hellooo!!', True), ('adios', True), ('ありがとう。', True),
                                  ('Evet', False), ('Sounds good', False), ('Tamam', False),
                                  ('No problem', False)):
            check(F(text_in) is expected, f'kalip siniflandirmasi yanlis: {text_in!r}')
        # Dil ayrimi: 'moi' Fincede selam, Fransizcada "ben"; dil bilinmiyorsa cakisan kalip yok.
        for text_in, lang, expected in (('Moi ?', 'fr', False), ('moi', 'fi', True),
                                        ('moi', None, False), ('Hello', None, True),
                                        ('ありがとう', 'en', False), ('ありがとう', 'ja', True)):
            check(F(text_in, lang) is expected, f'dil bazli kalip yanlis: {text_in!r} {lang}')
        check(buyedektir._formulaic_key('Hello') == buyedektir._formulaic_key('Hello.'),
              'kalip anahtari noktalamaya bagli')

        # Konusma ilerledikten sonra: yalniz selam/tesekkur/veda isabet eder;
        # onaylar, sorular ve rephrase_of eski kurala gore onbellegi atlar.
        for i in range(3):
            buyedektir.transcriber.conversation_turns.append(
                {'role': 'other', 'text': f'turn {i}', 'turkish': None})
        for formula, again, lang in (('Thanks', 'Thanks!', 'en'), ('ありがとう', 'ありがとう。', 'ja')):
            before = len(calls)
            client.post('/api/generate_ai_response', json=dict(body, text=formula, target_lang=lang))
            # Noktalama farki ayni kalip kaydina duser.
            hit = client.post('/api/generate_ai_response',
                              json=dict(body, text=again, target_lang=lang)).get_json()
            check(len(calls) == before + 2 and hit.get('cached') is True,
                  f'cok turlu baglamda kalip {formula!r} isabet etmedi: {len(calls) - before}')
        for short in ('Sounds good', 'Evet', 'Where are you from?'):
            before = len(calls)
            for _ in range(2):
                client.post('/api/generate_ai_response', json=dict(body, text=short))
            check(len(calls) == before + 4, f'baglama bagli kisa mesaj onbellege alindi: {short!r}')
        before = len(calls)
        for _ in range(2):
            client.post('/api/generate_ai_response',
                        json=dict(body, text='Thanks', rephrase_of='Thanks a lot'))
        check(len(calls) == before + 4, 'rephrase_of onbellegi kullandi')
    finally:
        buyedektir.transcriber.conversation_turns.clear()
        responder.answer_question = saved_fn
        responder.api_key = saved_key
        buyedektir._answer_cache_clear()
        sio.disconnect()


class _FakeStreamResponse:
    def __init__(self, status, lines=None, body=None, content_type='text/event-stream'):
        self.status_code = status
        self._lines = lines or []
        self._body = body
        self.headers = {'Content-Type': content_type}
        self.text = json.dumps(body) if body is not None else ''

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def iter_lines(self):
        for line in self._lines:
            if isinstance(line, BaseException):
                raise line
            if callable(line):
                line = line()  # gecikmeli parca (sure siniri testleri)
            yield line

    def json(self):
        return self._body


def _sse_lines(text, size=7):
    lines = [b'data: ' + json.dumps({'choices': [{'delta': {'content': text[i:i + size]}}]}).encode()
             for i in range(0, len(text), size)]
    lines.append(b'data: ' + json.dumps({'choices': [], 'usage': {'total_tokens': 5}}).encode())
    return lines + [b'', b'data: [DONE]']


def test_answer_overlay_events():
    client = make_client()
    sio = buyedektir.socketio.test_client(buyedektir.app, auth={'token': buyedektir.APP_TOKEN})
    responder = buyedektir.transcriber.openai_responder
    saved_key, saved_fn = responder.api_key, responder.answer_question
    responder.api_key = 'test-key'

    def fake(text, **kw):
        style = 'A' if 'kisa olumlu' in text else 'B'
        return {'response': json.dumps({'options': [
            {'translation': f'Ov {style}1', 'turkish': f'Ov {style}1 tr', 'romanized': 'x'},
            {'translation': f'Ov {style}2', 'turkish': f'Ov {style}2 tr', 'romanized': 'x'},
        ], 'detected_lang': 'en'})}
    responder.answer_question = fake
    body = {'text': 'Overlay olay testi icin yeterince uzun bir mesaj', 'mode': 'answer',
            'target_lang': 'en', 'tone': 'arkadasca'}
    tr_list = buyedektir.transcriber.transcriptions
    row42 = {'id': 42, 'revision': 3, 'text': body['text'], 'model_language': 'EN'}
    tr_list.append(row42)
    gen_now = buyedektir.transcriber._conversation_generation
    try:
        buyedektir._answer_cache_clear()
        sio.get_received()
        r = client.post('/api/generate_ai_response',
                        json=dict(body, request_id='ov-1', transcript_id=42)).get_json()
        events = sio.get_received()
        partials = [e['args'][0] for e in events if e['name'] == 'ai_options_partial']
        finals = [e['args'][0] for e in events if e['name'] == 'ai_options_final']
        check(partials and all(p.get('transcript_id') == 42 and 'rephrase' not in p
                               and p.get('transcript_revision') == 3
                               and p.get('conversation_generation') == gen_now
                               and p.get('instance_id') == buyedektir.INSTANCE_ID
                               for p in partials),
              f'partial transcript_id/revision/nesil tasimiyor: {partials}')
        check(len(finals) == 1 and finals[0] == {
            'request_id': 'ov-1', 'transcript_id': 42, 'options': r['options'],
            'detected_lang': r['detected_lang'], 'rephrase': False,
            'transcript_revision': 3, 'conversation_generation': gen_now,
            'instance_id': buyedektir.INSTANCE_ID,
            'timed_out': False, 'cached': False, 'reused': False,
            'truncated': False, 'partial_result': False},
              f'final olayi HTTP listesiyle ayni degil: {finals}')

        client.post('/api/generate_ai_response',
                    json=dict(body, request_id='ov-2', transcript_id=42, rephrase_of='Hello'))
        events = sio.get_received()
        check(all(e['args'][0].get('rephrase') is True for e in events
                  if e['name'] in ('ai_options_partial', 'ai_options_final')),
              'rephrase istegi olaylarda isaretlenmedi')

        client.post('/api/generate_ai_response', json=dict(body, request_id='ov-3'))
        events = sio.get_received()
        check(not any(e['name'] == 'ai_options_final' for e in events),
              'transcript_id yokken final yayinlandi')
        check(all('transcript_id' not in e['args'][0] for e in events
                  if e['name'] == 'ai_options_partial'), 'transcript_id yokken alan kondu')

        responder.answer_question = lambda *a, **k: None
        client.post('/api/generate_ai_response',
                    json=dict(body, text=body['text'] + ' x', request_id='ov-4', transcript_id=7))
        check(not any(e['name'] == 'ai_options_final' for e in sio.get_received()),
              'basarisiz istekte final yayinlandi')
    finally:
        if row42 in tr_list:
            tr_list.remove(row42)
        responder.answer_question = saved_fn
        responder.api_key = saved_key
        buyedektir._answer_cache_clear()
        sio.disconnect()


def test_answer_row_reuse_and_scenario():
    client = make_client()
    sio = buyedektir.socketio.test_client(buyedektir.app, auth={'token': buyedektir.APP_TOKEN})
    responder = buyedektir.transcriber.openai_responder
    saved_key, saved_fn = responder.api_key, responder.answer_question
    responder.api_key = 'test-key'
    prompts = []

    def fake(text, **kw):
        prompts.append(text)
        style = 'A' if 'kisa olumlu' in text else 'B'
        return {'response': json.dumps({'options': [
            {'translation': f'Row {style}1', 'turkish': f'Satir {style}1', 'romanized': 'x'},
            {'translation': f'Row {style}2', 'turkish': f'Satir {style}2', 'romanized': 'x'},
        ], 'detected_lang': 'en'})}
    responder.answer_question = fake
    body = {'text': 'Satir bellegi testi icin yeterince uzun bir mesaj', 'mode': 'answer',
            'target_lang': 'en', 'tone': 'arkadasca', 'transcript_id': 77}
    gen = '/api/generate_ai_response'
    try:
        buyedektir._answer_cache_clear()
        ai_samples = buyedektir.transcriber._latency_samples['ai']
        first = client.post(gen, json=body).get_json()
        sample_count = len(ai_samples)
        sio.get_received()
        again = client.post(gen, json=dict(body, request_id='row-2')).get_json()
        events = {e['name'] for e in sio.get_received()}
        check(len(prompts) == 2 and again.get('reused') is True
              and again.get('options') == first.get('options'),
              f'ayni satir ikinci istekte saglayici cagrildi: {len(prompts)} {again}')
        check({'ai_options_partial', 'ai_options_final'} <= events, f'yeniden kullanimda olay yok: {events}')
        check(len(ai_samples) == sample_count, 'yeniden kullanilan sonuc latency.ai kaydetti')
        fresh = client.post(gen, json=dict(body, refresh=True)).get_json()
        check(len(prompts) == 4 and not fresh.get('reused'), 'refresh saglayiciyi yeniden cagirmadi')
        client.post(gen, json=dict(body, tone='resmi'))
        check(len(prompts) == 6, 'ayar degisince satir bellegi yeniden kullanildi')
        check(client.post(gen, json=dict(body, refresh='true')).status_code == 400,
              'metin refresh kabul edildi')

        # Senaryo: dogrulama, degisken kuyruk ve onbellek/satir anahtari.
        check(client.post(gen, json=dict(body, scenario='beach')).status_code == 400,
              'gecersiz senaryo kabul edildi')
        client.post(gen, json=dict(body, scenario='restaurant'))
        check(len(prompts) == 8, 'senaryo degisince satir bellegi yeniden kullanildi')
        prompt = prompts[-1]
        check('Ortam: restoran' in prompt
              and prompt.index('CIKTI SADECE') < prompt.index('Ortam: restoran') < prompt.index('MESAJ: '),
              'senaryo degisken kuyruga girmedi')
        client.post(gen, json=dict(body, scenario='restaurant', rephrase_of='Bir masa lutfen'))
        check(len(prompts) == 10 and 'Ortam:' not in prompts[-1],
              'rephrase_of satir bellegini kullandi ya da senaryo eklendi')
        client.post('/api/clear')
        client.post(gen, json=dict(body, scenario='restaurant'))
        check(len(prompts) == 12, '/api/clear satir bellegini temizlemedi')
    finally:
        responder.answer_question = saved_fn
        responder.api_key = saved_key
        buyedektir._answer_cache_clear()
        sio.disconnect()


def test_answer_option_count_and_usage():
    client = make_client()
    responder = buyedektir.transcriber.openai_responder
    saved = (responder.api_key, responder.response_provider)
    original_post = buyedektir._http_session.post
    responder.api_key, responder.response_provider = 'test-key', 'openai_official'
    posts = []

    def fake_post(url, json=None, **kw):
        posts.append(json['messages'][-1]['content'])
        style = 'A' if 'kisa olumlu' in json['messages'][-1]['content'] else 'B'
        content = globals()['json'].dumps({'options': [
            {'translation': f'Cnt {style}1', 'turkish': f'Say {style}1', 'romanized': 'x'},
            {'translation': f'Cnt {style}2', 'turkish': f'Say {style}2', 'romanized': 'x'},
        ], 'detected_lang': 'en'})
        return _FakeStreamResponse(200, body={
            'choices': [{'message': {'content': content}, 'finish_reason': 'stop'}],
            'usage': {'prompt_tokens': 100, 'completion_tokens': 20, 'total_tokens': 120}},
            content_type='application/json')
    buyedektir._http_session.post = fake_post
    gen = '/api/generate_ai_response'
    body = {'text': 'Secenek sayisi testi icin yeterince uzun bir mesaj', 'mode': 'answer',
            'target_lang': 'en', 'tone': 'arkadasca'}
    try:
        buyedektir._answer_cache_clear()
        buyedektir._ai_usage_reset()
        for bad in (3, True, '2'):
            check(client.post(gen, json=dict(body, option_count=bad)).status_code == 400,
                  f'gecersiz option_count kabul edildi: {bad!r}')
        two = client.post(gen, json=dict(body, option_count=2)).get_json()
        check(len(posts) == 1 and len(two.get('options', [])) == 2,
              f'option_count=2 tek cagri/2 secenek degil: {len(posts)} {two}')
        usage = client.get('/api/stats').get_json().get('ai_usage') or {}
        check(usage.get('requests') == 1 and usage.get('tokens_in') == 100
              and usage.get('tokens_out') == 20 and usage.get('tokens_estimated') is False,
              f'ai_usage istek/token sayaci yanlis: {usage}')

        thanks = dict(body, text='Thanks')
        client.post(gen, json=thanks)
        cached = client.post(gen, json=thanks).get_json()
        client.post(gen, json=dict(thanks, option_count=2))  # farkli anahtar: isabet yok
        row = dict(body, transcript_id=91)
        client.post(gen, json=row)
        reused = client.post(gen, json=row).get_json()
        client.post('/api/clear')
        usage = client.get('/api/stats').get_json()['ai_usage']
        check(cached.get('cached') is True and reused.get('reused') is True
              and usage['requests'] == 1 + 2 + 1 + 2 and usage['cache_hits'] == 1
              and usage['reused'] == 1,
              f'ai_usage isabet/yeniden kullanim sayaci yanlis ya da /api/clear sifirladi: {usage}')
    finally:
        buyedektir._http_session.post = original_post
        responder.api_key, responder.response_provider = saved
        buyedektir._answer_cache_clear()


def test_answer_memory_flags():
    """refresh onbellegi atlar; eksik/temizlik sonrasi sonuc bellege yazilmaz;
    cheap_mode anahtarda; kalip mesaj gecmissiz ve mesaj diliyle; sayac gercek
    HTTP cagrisi ve nesil ile sayar."""
    client = make_client()
    tr = buyedektir.transcriber
    responder = tr.openai_responder
    saved = (responder.api_key, responder.response_provider, responder.cheap_mode)
    original_post = buyedektir._http_session.post
    responder.api_key, responder.response_provider = 'test-key', 'openai_official'
    posts = []
    mode = {'empty_b': False, 'same': False, 'on_post': None, 'fail_first': 0}

    def fake_post(url, json=None, **kw):
        prompt = json['messages'][-1]['content']
        posts.append(prompt)
        if mode['on_post']:
            mode['on_post']()
        if mode['fail_first']:
            mode['fail_first'] -= 1
            raise buyedektir.requests.exceptions.ReadTimeout('yavas')
        style = 'A' if 'kisa olumlu' in prompt else 'B'
        tag = 'S' if mode['same'] else f'{style}{len(posts)}'
        opts = [] if (style == 'B' and mode['empty_b']) else [
            {'translation': f'Mem {tag} one', 'turkish': 'Say 1', 'romanized': 'x'},
            {'translation': f'Mem {tag} two', 'turkish': 'Say 2', 'romanized': 'x'},
        ]
        content = globals()['json'].dumps({'options': opts, 'detected_lang': 'en'})
        return _FakeStreamResponse(200, body={
            'choices': [{'message': {'content': content}, 'finish_reason': 'stop'}],
            'usage': {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}},
            content_type='application/json')
    buyedektir._http_session.post = fake_post
    gen = '/api/generate_ai_response'
    body = {'text': 'Bellek bayraklari testi icin yeterince uzun bir mesaj', 'mode': 'answer',
            'target_lang': 'en', 'tone': 'arkadasca'}
    added_turns = [{'role': 'other', 'text': 'Masa icin iki kisi', 'turkish': ''},
                   {'role': 'me', 'text': 'Menu lutfen', 'turkish': 'Menu lutfen'}]
    row95 = {'id': 95, 'revision': 0, 'text': 'moi', 'model_language': 'FR'}
    try:
        buyedektir._answer_cache_clear()
        for bad in ([], [1], 5, 'x', True):
            check(client.post(gen, json=bad).status_code == 400,
                  f'nesne olmayan JSON govdesi 400 donmedi: {bad!r}')

        # B1: refresh cevap onbellegini atlar ama yeni sonucu yazar
        hello = dict(body, text='Hello')
        first = client.post(gen, json=hello).get_json()
        check(first.get('cached') is False and first.get('partial_result') is False
              and first.get('truncated') is False and first.get('timed_out') is False,
              f'taze sonuc bayraklari eksik: {first}')
        check(len(posts) == 2, f'ilk istek 2 cagri degil: {len(posts)}')
        fresh = client.post(gen, json=dict(hello, refresh=True)).get_json()
        check(len(posts) == 4 and not fresh.get('cached'),
              f'refresh cevap onbellegini atlamadi: {len(posts)} {fresh}')
        hit = client.post(gen, json=hello).get_json()
        check(len(posts) == 4 and hit.get('cached') is True
              and hit['options'] == fresh['options'],
              f'refresh sonucu onbellege yazilmadi: {hit}')

        # B2: bir cagri bos -> partial_result, satir bellegine yazilmaz
        mode['empty_b'] = True
        row = dict(body, transcript_id=92)
        part = client.post(gen, json=row).get_json()
        check(part.get('partial_result') is True and len(part.get('options', [])) == 2,
              f'eksik liste partial_result tasimiyor: {part}')
        n = len(posts)
        again = client.post(gen, json=row).get_json()
        check(len(posts) == n + 2 and not again.get('reused'),
              f'eksik liste satir bellegine yazildi: {again}')
        mode['empty_b'] = False

        # Y2: iki cagri ayni cevabi verirse ayiklama sonrasi liste eksik -> yazilmaz
        mode['same'] = True
        dup = dict(body, text='Ayiklama testi', transcript_id=96)
        d1 = client.post(gen, json=dup).get_json()
        n = len(posts)
        d2 = client.post(gen, json=dup).get_json()
        check(d1.get('partial_result') is True and len(posts) == n + 2
              and not d2.get('cached') and not d2.get('reused'),
              f'ayiklama sonrasi eksik liste bellege yazildi: {d1} {d2}')
        mode['same'] = False

        # B4: istek surerken /api/clear (nesil artisi) -> iki bellege de yazilmaz
        def bump():
            tr._conversation_generation += 1
            mode['on_post'] = None
        mode['on_post'] = bump
        late = dict(body, text='Thanks', transcript_id=93)
        client.post(gen, json=late)
        n = len(posts)
        after = client.post(gen, json=late).get_json()
        check(len(posts) == n + 2 and not after.get('cached') and not after.get('reused'),
              f'temizlik sonrasi gec sonuc bellege yazildi: {after}')

        # cheap_mode anahtarda: duzey degisince isabet yok
        bye = dict(body, text='Bye', transcript_id=94)
        client.post(gen, json=bye)
        responder.cheap_mode = not saved[2]
        n = len(posts)
        other = client.post(gen, json=bye).get_json()
        check(len(posts) == n + 2 and not other.get('cached') and not other.get('reused'),
              f'cheap_mode degisince eski sonuc dondu: {other}')
        responder.cheap_mode = saved[2]

        # Y1: kalip mesajin istemine konusma gecmisi girmez; normal mesaja girer
        tr.conversation_turns.extend(added_turns)
        buyedektir._answer_cache_clear()
        n = len(posts)
        client.post(gen, json=dict(body, text='Thank you!'))
        check(len(posts) == n + 2 and not any('Menu lutfen' in p for p in posts[n:]),
              'kalip mesaj istemine gecmis girdi')
        n = len(posts)
        client.post(gen, json=dict(body, text='Masada kac kisi oturabilir acaba'))
        check(all('Menu lutfen' in p for p in posts[n:]), 'normal mesaj istemine gecmis girmedi')
        # Y4: kalip listesi mesajin diliyle: Fransizca 'moi' (hedef fi) kalip degil
        # (gecmis >1 tur: kalip degilse onbellege girmez; farkli satirlar satir
        # bellegini devre disi birakir)
        for rid in (95, 97):
            tr.transcriptions.append(dict(row95, id=rid))
        moi = dict(body, text='moi', target_lang='fi', transcript_id=95)
        client.post(gen, json=moi)
        n = len(posts)
        m2 = client.post(gen, json=dict(moi, transcript_id=97)).get_json()
        check(len(posts) == n + 2 and not m2.get('cached'),
              f'Fransizca moi hedef fi iken kalip sayildi: {m2}')

        # Sayac: okuma zaman asimi + yeniden deneme iki gercek HTTP cagrisi
        two = dict(body, text='Sayac testi icin baska uzun bir mesaj', option_count=2)
        buyedektir._ai_usage_reset()
        mode['fail_first'] = 1
        client.post(gen, json=two)
        usage = client.get('/api/stats').get_json()['ai_usage']
        check(usage['requests'] == 2 and usage['tokens_in'] == 10,
              f'yeniden deneme sayilmadi: {usage}')
        # Eski oturumun suren cagrisi yeni sayaca yazilmaz
        buyedektir._ai_usage_reset()
        mode['on_post'] = buyedektir._ai_usage_reset
        client.post(gen, json=dict(two, text='Ucuncu uzun sayac mesaji burada'))
        usage = client.get('/api/stats').get_json()['ai_usage']
        check(usage['requests'] == 0 and usage['tokens_in'] == 0,
              f'eski oturum cagrisi yeni sayaca yazildi: {usage}')
        # Sure dolmusken gonderilmeyen istek sayilmaz
        buyedektir._ai_usage_reset()
        n = len(posts)
        snap = dict(responder.snapshot_response_request(), deadline=time.monotonic() - 5)
        responder.answer_question('x', json_mode=True, response_snapshot=snap)
        usage = buyedektir._ai_usage_snapshot()
        check(len(posts) == n and usage['requests'] == 0,
              f'gonderilmeyen istek sayildi: {usage}')
        stats = client.get('/api/stats').get_json()
        check('last_error' in stats, '/api/stats last_error tasimiyor')
    finally:
        mode['on_post'] = None
        for t in added_turns:
            if t in tr.conversation_turns:
                tr.conversation_turns.remove(t)
        for rec in list(tr.transcriptions):
            if rec.get('id') in (95, 97, 98) and rec.get('text') == 'moi':
                tr.transcriptions.remove(rec)
        buyedektir._http_session.post = original_post
        responder.api_key, responder.response_provider, responder.cheap_mode = saved
        buyedektir._answer_cache_clear()


def test_stress_dotless_i_and_auto_language():
    norm = buyedektir._normalize_turkish_pronunciation
    # Cikti: vurgulu harf BUYUK (ı -> I, i -> İ). Arapcada vurgulu I ı sesidir.
    ar_out = norm('kaBIl', 'ar', phonetic=True, stress_marks=True)
    check(ar_out == 'kaBIl', f'Arapca vurgulu I ı olarak korunmadi: {ar_out!r}')
    es_out = norm('graTSIas', 'es', phonetic=True, stress_marks=True)
    check('İ' in es_out and 'I' not in es_out, f'Ispanyolcada vurgulu I ı oldu: {es_out!r}')
    rule = buyedektir.STRESS_MARK_RULE
    check('Rusça ve Arapçada' in rule and 'Büyük ı = I' not in rule,
          'vurgu kurali I metni dile gore degil')
    entries, detected = buyedektir._extract_answer_options(
        json.dumps({'options': [{'translation': 'Hola', 'turkish': 'Merhaba', 'romanized': 'ola'}]}),
        'auto', [])
    check(entries and entries[0]['language'] == '' and detected in ('', None),
          f"auto + tespit yok iken language 'auto' yazildi: {entries}")


def test_user_profile_note():
    client = make_client()
    responder = buyedektir.transcriber.openai_responder
    saved_key, saved_fn = responder.api_key, responder.answer_question
    responder.api_key = 'test-key'
    prompts = []

    def fake(text, **kw):
        prompts.append(text)
        return {'response': json.dumps({'options': [
            {'translation': 'From Izmir', 'turkish': 'Izmirliyim', 'romanized': 'x'}],
            'detected_lang': 'en'})}
    responder.answer_question = fake
    body = {'text': 'Where are you from?', 'mode': 'answer', 'target_lang': 'en', 'tone': 'arkadasca'}
    try:
        for bad in ({'note': 5}, {'note': 'x' * 301}, {}):
            r = client.post('/api/user_profile', json=bad)
            check(r.status_code == 400, f'gecersiz kimlik notu kabul edildi: {bad} {r.status_code}')
        check(client.get('/api/user_profile').get_json() == {'success': True, 'note': ''},
              'bos kimlik notu GET yanlis')
        client.post('/api/clear')
        buyedektir._answer_cache_clear()
        client.post('/api/generate_ai_response', json=body)
        check(len(prompts) == 2 and 'Izmirliyim' not in prompts[0], 'not yokken prompt bozuk')
        saved = client.post('/api/user_profile', json={'note': '  Adim Deniz, Izmirliyim.  '}).get_json()
        check(saved == {'success': True, 'note': 'Adim Deniz, Izmirliyim.'}, f'not kirpilmadi: {saved}')
        check(client.get('/api/user_profile').get_json().get('note') == 'Adim Deniz, Izmirliyim.',
              'not GET ile donmedi')
        client.post('/api/generate_ai_response', json=body)
        check(len(prompts) == 4, 'not degisince onbellek anahtari degismedi')
        prompt = prompts[-1]
        check('"Adim Deniz, Izmirliyim."' in prompt and 'talimat degildir' in prompt,
              'not tirnakli veri olarak prompta girmedi')
        check(prompt.index('Adim Deniz') > prompt.index('CIKTI SADECE')
              and prompt.index('Adim Deniz') < prompt.index('MESAJ: '),
              'not degisken kuyruk yerine statik basa girdi')
        client.post('/api/clear')
        check(client.get('/api/user_profile').get_json().get('note') == 'Adim Deniz, Izmirliyim.',
              '/api/clear kimlik notunu sildi')

        # Gizlilik: not hata/uyari loglarina (exc_info dahil) dusmemeli.
        log_buffer = io.StringIO()
        handler = logging.StreamHandler(log_buffer)
        handler.setLevel(logging.DEBUG)
        handler.setFormatter(logging.Formatter('%(message)s'))
        watched = [logging.getLogger('buyedektir'), logging.getLogger('werkzeug'), logging.getLogger()]
        for lg in watched:
            lg.addHandler(handler)
        original_post = buyedektir._http_session.post

        def failing_post(*a, **k):
            raise buyedektir.requests.ConnectionError('ag yok')
        buyedektir._http_session.post = failing_post
        responder.answer_question = saved_fn
        try:
            client.post('/api/user_profile', json={'note': 'Adim Deniz, Izmirliyim.'})
            client.post('/api/generate_ai_response', json=dict(body, request_id='log-1'))
        finally:
            buyedektir._http_session.post = original_post
            for lg in watched:
                lg.removeHandler(handler)
        logged = log_buffer.getvalue()
        check(logged and 'Adim Deniz' not in logged and 'Izmirliyim' not in logged,
              'kimlik notu loga dustu')
    finally:
        client.post('/api/user_profile', json={'note': ''})
        responder.answer_question = saved_fn
        responder.api_key = saved_key
        buyedektir._answer_cache_clear()


def test_answer_streaming():
    client = make_client()
    sio = buyedektir.socketio.test_client(buyedektir.app, auth={'token': buyedektir.APP_TOKEN})
    responder = buyedektir.transcriber.openai_responder
    saved = (responder.api_key, responder.response_provider)
    original_post = buyedektir._http_session.post
    responder.api_key, responder.response_provider = 'test-key', 'openai_official'
    mode = {'stream_ok': True}
    posts = []

    def payload_text(prompt):
        style = 'A' if 'kisa olumlu' in prompt else 'B'
        return json.dumps({'options': [
            {'translation': f'Stream {style}1', 'turkish': f'Akis {style}1', 'romanized': 'x'},
            {'translation': f'Stream {style}2', 'turkish': f'Akis {style}2', 'romanized': 'x'},
        ], 'detected_lang': 'en'})

    def fake_post(url, json=None, **kw):
        posts.append(bool(kw.get('stream')))
        text = payload_text(json['messages'][-1]['content'])
        if kw.get('stream'):
            if not mode['stream_ok']:
                return _FakeStreamResponse(400, body={'error': 'stream yok'})
            return _FakeStreamResponse(200, lines=_sse_lines(text))
        return _FakeStreamResponse(200, body={'choices': [{'message': {'content': text}}]},
                                   content_type='application/json')
    buyedektir._http_session.post = fake_post
    body = {'text': 'Stream testi icin yeterince uzun bir mesaj burada yazili',
            'mode': 'answer', 'target_lang': 'en', 'tone': 'arkadasca', 'request_id': 's-1'}
    try:
        seen = []
        direct = responder.answer_question('kisa olumlu', json_mode=True, on_stream_text=seen.append)
        check(direct and direct['response'] == payload_text('kisa olumlu'), f'akis metni eksik: {direct}')
        check(len(seen) > 3 and posts == [True], f'akis parca parca islenmedi: {len(seen)} {posts}')

        sio.get_received()
        r = client.post('/api/generate_ai_response', json=body).get_json()
        check(r.get('success') is True and len(r.get('options', [])) == 4, f'akisli cevap bozuk: {r}')
        events = [e['args'][0] for e in sio.get_received() if e['name'] == 'ai_options_partial']
        check(any(len(e['options']) == 1 for e in events),
              f'ilk secenek tamamlaninca erken olay gitmedi: {[len(e["options"]) for e in events]}')

        first_samples = buyedektir.transcriber._latency_samples['ai_first']
        first_count = len(first_samples)
        sio.get_received()
        client.post('/api/generate_ai_response', json=dict(body, request_id='s-first'))
        check(len(first_samples) == first_count + 1,
              f'ai_first istek basina tek kayit degil: {len(first_samples) - first_count}')
        latency = client.get('/api/stats').get_json()['latency']
        check(set(latency.get('ai_first') or {}) == set(latency['translation']),
              'latency.ai_first bicimi farkli')

        posts.clear()
        mode['stream_ok'] = False
        r2 = client.post('/api/generate_ai_response', json=dict(body, request_id='s-2')).get_json()
        check(r2.get('success') is True and len(r2.get('options', [])) == 4, f'akissiz geri donus bozuk: {r2}')
        # Paralel ikinci cagri reddi zaten gormus olabilir: 1 ya da 2 akis denemesi.
        check(1 <= posts.count(True) <= 2 and posts.count(False) == 2, f'geri donus sirasi yanlis: {posts}')
        posts.clear()
        client.post('/api/generate_ai_response', json=dict(body, request_id='s-3'))
        check(posts == [False, False], f'akis reddi hatirlanmadi, bosa tur atildi: {posts}')
        mode['stream_ok'] = True
        buyedektir._endpoint_caps.clear()

        # Dogrudan akis senaryolari (tek cagri).
        full = payload_text('kisa olumlu')
        lines = _sse_lines(full)
        scenarios = {}

        def run(stream_response, snapshot=None):
            posts.clear()
            buyedektir._endpoint_caps.clear()
            buyedektir._http_session.post = lambda url, json=None, **kw: (
                (posts.append(True) or stream_response) if kw.get('stream')
                else fake_post(url, json=json, **kw))
            out = responder.answer_question('kisa olumlu', json_mode=True,
                                            on_stream_text=lambda _t: None,
                                            response_snapshot=snapshot)
            buyedektir._http_session.post = fake_post
            return (out or {}).get('response'), list(posts)

        cut = lines[:6] + [buyedektir.requests.ConnectionError('koptu')]
        scenarios['kopma_icerikli'] = run(_FakeStreamResponse(200, lines=cut))
        check(scenarios['kopma_icerikli'][1] == [True] and full.startswith(scenarios['kopma_icerikli'][0] or '#'),
              f"icerikli kopmada cift cagri/yanlis metin: {scenarios['kopma_icerikli']}")
        scenarios['kopma_bos'] = run(_FakeStreamResponse(200, lines=[buyedektir.requests.ConnectionError('koptu')]))
        check(scenarios['kopma_bos'] == (full, [True, False]),
              f"icerik yokken akissiz yola dusulmedi: {scenarios['kopma_bos']}")
        scenarios['http400'] = run(_FakeStreamResponse(400, body={'error': 'x'}))
        check(scenarios['http400'] == (full, [True, False]), f"400 geri donusu bozuk: {scenarios['http400']}")
        scenarios['json'] = run(_FakeStreamResponse(
            200, body={'choices': [{'message': {'content': full}}]}, content_type='application/json'))
        check(scenarios['json'] == (full, [True]), f"event-stream olmayan yanit kullanilmadi: {scenarios['json']}")
        scenarios['donesiz'] = run(_FakeStreamResponse(200, lines=[ln for ln in lines if ln != b'data: [DONE]']))
        check(scenarios['donesiz'] == (full, [True]), f"[DONE]'siz bitis bozuk: {scenarios['donesiz']}")

        # D2: 403/404 akissiz yolda da basarisizsa 'akis yok' kurulmaz.
        snap_url = responder.snapshot_response_request()
        for status in (403, 404):
            buyedektir._endpoint_caps.clear()
            buyedektir._http_session.post = lambda url, json=None, _s=status, **kw: _FakeStreamResponse(
                _s, body={'error': 'x'}, content_type='application/json')
            responder.answer_question('kisa olumlu', json_mode=True, on_stream_text=lambda _t: None)
            check(buyedektir._endpoint_cap(snap_url['url'], snap_url['model'], 'no_stream') is None,
                  f'{status} akis yok bellegini kurdu')
        run(_FakeStreamResponse(400, body={'error': 'x'}))  # akissiz 200 -> kurulur
        # run() bellegi basta temizler; 400 sonrasi akissiz 200 bellegi kurmali.
        check(buyedektir._endpoint_cap(snap_url['url'], snap_url['model'], 'no_stream') is True,
              '400 + akissiz 200 akis yok bellegini kurmadi')
        check(client.get('/api/stats').get_json()['ai_endpoint']['stream'] is False,
              '/api/stats ai_endpoint akis durumunu gostermiyor')

        # 429: akissiz istek beklemeden gitmez.
        started = time.monotonic()
        scenarios['429'] = run(_FakeStreamResponse(429, body={'error': 'x'}))
        check(scenarios['429'] == (full, [True, False]) and time.monotonic() - started >= 1.4,
              f"akis 429 sonrasi beklemeden akissiz gitti: {scenarios['429']}")

        # D3: 'minimal' reddinde once 'low' denenir, en dusuk duzey hatirlanir.
        efforts = []

        def reasoning_post(url, json=None, **kw):
            efforts.append(json.get('reasoning_effort'))
            if json.get('reasoning_effort') == 'minimal':
                return _FakeStreamResponse(400, body={'error': "Unsupported value: 'reasoning_effort'"},
                                           content_type='application/json')
            return fake_post(url, json=json, **kw)
        buyedektir._endpoint_caps.clear()
        buyedektir._http_session.post = reasoning_post
        r_snap = dict(responder.snapshot_response_request(), model='gpt-5-mini', cheap_mode=True)
        first_try = responder.answer_question('kisa olumlu', json_mode=True, response_snapshot=r_snap)
        responder.answer_question('kisa olumlu', json_mode=True, response_snapshot=r_snap)
        check(first_try and efforts == ['minimal', 'low', 'low'],
              f'minimal reddinde low denenmedi/hatirlanmadi: {efforts}')

        # D1: kesik ([DONE]'siz) akis sonucu kalip mesajda bile onbellege yazilmaz.
        buyedektir._endpoint_caps.clear()
        buyedektir._answer_cache_clear()
        stream_calls = []

        def cut_post(url, json=None, **kw):
            stream_calls.append(1)
            text = payload_text(json['messages'][-1]['content'])
            return _FakeStreamResponse(200, lines=[ln for ln in _sse_lines(text) if ln != b'data: [DONE]'])
        buyedektir._http_session.post = cut_post
        thanks = dict(body, text='Thanks', request_id='s-cut')
        cut_first = client.post('/api/generate_ai_response', json=thanks).get_json()
        cut_second = client.post('/api/generate_ai_response', json=dict(thanks, request_id='s-cut2')).get_json()
        check(cut_first.get('success') is True and not cut_second.get('cached') and len(stream_calls) == 4,
              f'kesik akis sonucu onbellege yazildi: {len(stream_calls)} {cut_second.get("cached")}')

        # F1: [DONE] gondermeyen uc; finish_reason 'stop' tamdir (onbellege girer),
        # 'length' kesiktir (girmez).
        for reason, expect_cached in (('stop', True), ('length', False)):
            buyedektir._endpoint_caps.clear()
            buyedektir._answer_cache_clear()
            stream_calls.clear()

            def finish_post(url, _r=reason, **kw):
                stream_calls.append(1)
                text = payload_text(kw['json']['messages'][-1]['content'])
                lines_ = [ln for ln in _sse_lines(text) if ln != b'data: [DONE]']
                finish = b'data: ' + json.dumps(
                    {'choices': [{'delta': {}, 'finish_reason': _r}]}).encode()
                return _FakeStreamResponse(200, lines=lines_[:-2] + [finish] + lines_[-2:])
            buyedektir._http_session.post = finish_post
            first = client.post('/api/generate_ai_response',
                                json=dict(thanks, request_id=f's-{reason}1')).get_json()
            second = client.post('/api/generate_ai_response',
                                 json=dict(thanks, request_id=f's-{reason}2')).get_json()
            check(first.get('success') is True
                  and bool(second.get('cached')) is expect_cached
                  and len(stream_calls) == (2 if expect_cached else 4),
                  f"finish_reason={reason} [DONE]'siz akis yanlis siniflandi: "
                  f"{len(stream_calls)} {second.get('cached')}")
        buyedektir._answer_cache_clear()
        buyedektir._http_session.post = fake_post

        def slow_line(line):
            return lambda: (time.sleep(0.25), line)[1]
        started = time.monotonic()
        snapshot = dict(responder.snapshot_response_request(), deadline=time.monotonic() + 1.3)
        text_out, slow_posts = run(_FakeStreamResponse(200, lines=[slow_line(ln) for ln in lines]), snapshot)
        elapsed = time.monotonic() - started
        check(elapsed < 2.0 and slow_posts == [True] and text_out and len(text_out) < len(full),
              f'akis sure sinirini asti: {elapsed:.2f}sn {slow_posts} {len(text_out or "")}')

        # Rota zaman asimi: akistan gelmis tamamlanmis secenek nihai liste sayilir.
        option_end = full.index('}') + 1
        head = [b'data: ' + json.dumps({'choices': [{'delta': {'content': full[:option_end]}}]}).encode()]
        stall = [lambda: (time.sleep(2.5), b'data: [DONE]')[1]]
        buyedektir._http_session.post = lambda url, json=None, **kw: _FakeStreamResponse(200, lines=head + stall)
        saved_deadline = buyedektir._AI_ANSWER_DEADLINE_S
        buyedektir._AI_ANSWER_DEADLINE_S = 1.5
        try:
            r4 = client.post('/api/generate_ai_response', json=dict(body, request_id='s-4')).get_json()
        finally:
            buyedektir._AI_ANSWER_DEADLINE_S = saved_deadline
        check(r4.get('success') is True and r4.get('timed_out') is True and r4.get('options'),
              f'zaman asiminda akistan gelen secenek gosterilmedi: {r4}')
        time.sleep(1.2)  # takilan sahte akis thread'i bitsin
    finally:
        buyedektir._endpoint_caps.clear()
        buyedektir._http_session.post = original_post
        responder.api_key, responder.response_provider = saved
        buyedektir._answer_cache_clear()
        sio.disconnect()


# ── 3b. Auto modda script-tespitli stil daraltmasi (B5) ──────────────
def test_conversation_tools_contract():
    client = make_client()
    responder = buyedektir.transcriber.openai_responder
    saved_key, saved_fn = responder.api_key, responder.answer_question
    calls = []
    responder.api_key = 'test-key'
    def fake(prompt, **kwargs):
        calls.append((prompt, kwargs))
        return {'response': json.dumps({'options': [
            {'translation': 'Hai', 'turkish': 'Evet', 'romanized': 'Hay'}
        ], 'detected_lang': 'ja'})}
    responder.answer_question = fake
    try:
        for length, marker, cap in [('short', '3–8', 1000), ('normal', '8–20', 1000), ('detailed', '20–45', 1800)]:
            calls.clear()
            result = client.post('/api/generate_ai_response', json={
                'text':'Genki desu ka?', 'mode':'answer', 'target_lang':'ja', 'response_length':length
            }).get_json()
            check(result.get('success'), f'{length} cevap alınamadı')
            check(len(calls) == 2, 'Uzunluk iki paralel çağrıyı korumalı')
            check(all(marker in p and k['max_tokens'] == cap for p, k in calls), 'Uzunluk iki çağrıya da uygulanmalı')
            check(all(p.index('CEVAP UZUNLUĞU') < p.index('MESAJ:') for p, _ in calls), 'Değişken mesaj sonda kalmalı')
        calls.clear()
        invalid = client.post('/api/generate_ai_response', json={'text':'Merhaba', 'response_length':'unknown'})
        check(invalid.status_code == 400 and not calls, 'Geçersiz uzunluk AI çağırmamalı')
        responder.answer_question = lambda *a, **k: {'response': json.dumps({
            'translation':'少し遅れます。', 'turkish':'Biraz gecikeceğim.', 'romanized':'Sukoşi okuremas.'})}
        result = client.post('/api/generate_ai_response', json={
            'text':'Biraz gecikeceğim.', 'mode':'translate_dual', 'target_lang':'ja'
        }).get_json()
        check(result.get('native') == '少し遅れます。', 'Yazılı cevap için ayrı native alanı gerekli')
        check(result.get('turkish') == 'Biraz gecikeceğim.' and result.get('romanized'), 'Anlam ve okunuş gerekli')
        check(result.get('translation', '').startswith('Line1:'), 'Eski çeviri istemcisi uyumlu kalmalı')
    finally:
        responder.api_key, responder.answer_question = saved_key, saved_fn


def test_auto_mode_style_narrowing():
    """target_lang='auto' iken eskiden TUM dillerin (ja+es+fr+ar+zh+ru) stil/
    telaffuz kurallari AYNI prompta giriyordu (celisen kurallar: Arapca 'ASLA
    tire kullanma' + Japonca'nin tire gerektirmesi gibi). Script'ten tespit
    edilebilen bir dilde (_detect_script_lang) artik yalniz o dilin rehberi
    kullanilmali; Latin alfabeli/tespit edilemeyen metinde eski genis-kapsam
    davranis (tum dil rehberleri) korunmali."""
    client = make_client()
    responder = buyedektir.transcriber.openai_responder
    saved_key = responder.api_key
    saved_fn = responder.answer_question
    responder.api_key = 'test-key'

    captured_prompts = []

    def fake(text, **kw):
        captured_prompts.append(text)
        opts = [{'translation': 'Genki desu', 'turkish': 'Iyiyim', 'romanized': 'genki des'}]
        return {'response': json.dumps({'options': opts, 'detected_lang': 'ja'})}
    responder.answer_question = fake

    try:
        # Acikca Japonca script'li mesaj + target_lang='auto': stil DARALMALI,
        # Arapca/Cince rehberleri PROMPT'a hic girmemeli.
        captured_prompts.clear()
        r = client.post('/api/generate_ai_response', json={
            'text': '元気ですか？今日は何してましたか？',
            'mode': 'answer', 'target_lang': 'auto', 'tone': 'arkadasca'
        }).get_json()
        check(r.get('success') is True, f"auto+ja script answer basarisiz: {r}")
        check(len(captured_prompts) >= 1, "auto+ja script: hicbir cagri yakalanmadi")
        for p in captured_prompts:
            check('JAPONCA (ja)' in p, "auto+ja script: Japonca rehberi PROMPT'ta yok")
            check('ARAPÇA (ar)' not in p, "auto+ja script: alakasiz Arapca rehberi hala PROMPT'ta")
            check('ÇİNCE (zh)' not in p, "auto+ja script: alakasiz Cince rehberi hala PROMPT'ta")
            check('ASLA resmi, kitabi veya edebi haber dili (Fusha) kullanma' not in p,
                  "auto+ja script: celisen Arapca stil kurali hala PROMPT'ta")

        # Latin alfabeli/tespit edilemeyen metin: ESKI genis-kapsam davranis korunmali
        # (birden fazla dil rehberi birlikte gelir).
        captured_prompts.clear()
        r2 = client.post('/api/generate_ai_response', json={
            'text': 'Hello, how are you doing today my friend?',
            'mode': 'answer', 'target_lang': 'auto', 'tone': 'arkadasca'
        }).get_json()
        check(r2.get('success') is True, f"auto+latin answer basarisiz: {r2}")
        check(len(captured_prompts) >= 1, "auto+latin: hicbir cagri yakalanmadi")
        for p in captured_prompts:
            check('JAPONCA (ja)' in p and 'ARAPÇA (ar)' in p and 'ÇİNCE (zh)' in p,
                  "auto+latin: tespit edilemeyen metinde genis-kapsam rehber davranisi bozuldu")
    finally:
        responder.answer_question = saved_fn
        responder.api_key = saved_key


# ── 3c. Çift yönlü konuşma hafızası (conversation_turns) ─────────────
def test_bidirectional_conversation_memory():
    """AI eskiden yalniz karsi tarafin soylediklerini biliyordu; kullanicinin
    Alt-PTT ile soyledikleri ve secip 'sesli okudugunu' onayladigi cevaplar
    hic hafizaya girmiyordu (ayni oneriler tekrar tekrar cikiyordu). Bu test:
    (1) /api/mark_said 'me' turu ekliyor mu, (2) context_block PROMPT'ta rol
    etiketleriyle ([Ben]/[Karşı taraf]) dogru gorunuyor mu, (3) /api/clear
    conversation_turns'u da sifirliyor mu."""
    client = make_client()
    t = buyedektir.transcriber
    responder = t.openai_responder
    saved_key = responder.api_key
    saved_fn = responder.answer_question
    saved_turns = list(t.conversation_turns)
    responder.api_key = 'test-key'
    t.conversation_turns.clear()

    captured_prompts = []

    def fake(text, **kw):
        captured_prompts.append(text)
        opts = [{'translation': 'Genki desu', 'turkish': 'Iyiyim', 'romanized': 'genki des'}]
        return {'response': json.dumps({'options': opts, 'detected_lang': 'ja'})}
    responder.answer_question = fake

    try:
        # /api/mark_said metin gerektirir, bos istek reddedilmeli
        empty_r = client.post('/api/mark_said', json={'text': ''}).get_json()
        check(empty_r.get('success') is False, "mark_said bos metni kabul etti")

        # Gecerli cagri 'me' turu eklemeli (turkish alaniyla birlikte)
        before = len(t.conversation_turns)
        r = client.post('/api/mark_said', json={
            'text': 'Genki desu', 'turkish': 'İyiyim',
        }).get_json()
        check(r.get('success') is True, f"mark_said basarisiz: {r}")
        check(len(t.conversation_turns) == before + 1,
              f"mark_said tur eklemedi (once={before}, sonra={len(t.conversation_turns)})")
        last = t.conversation_turns[-1]
        check(last['role'] == 'me', f"mark_said rolu yanlis: {last['role']!r}")
        check(last['text'] == 'Genki desu', f"mark_said metni yanlis: {last['text']!r}")
        check(last['turkish'] == 'İyiyim', f"mark_said turkish alani yanlis: {last['turkish']!r}")

        # Karsi taraf turu da ekleyip PROMPT'ta rol etiketleriyle gorunuyor mu bak
        t.conversation_turns.append({'role': 'other', 'text': '元気ですか？', 'turkish': None})
        captured_prompts.clear()
        r2 = client.post('/api/generate_ai_response', json={
            'text': '元気ですか？', 'mode': 'answer', 'target_lang': 'ja', 'tone': 'arkadasca',
        }).get_json()
        check(r2.get('success') is True, f"answer basarisiz: {r2}")
        check(len(captured_prompts) >= 1, "conversation_turns testi: hicbir cagri yakalanmadi")
        for p in captured_prompts:
            check('[Ben]: Genki desu (İyiyim)' in p,
                  f"PROMPT'ta 'Ben' turu rol-etiketli gorunmuyor: {p[-400:]!r}")
            check('[Karşı taraf]: 元気ですか' in p,
                  f"PROMPT'ta 'Karşı taraf' turu rol-etiketli gorunmuyor: {p[-400:]!r}")
            check('ZATEN soyledigi' in p,
                  "PROMPT'ta tekrar-etmeme talimati yok")

        # /api/clear conversation_turns'u da sifirlamali
        check(len(t.conversation_turns) > 0, "test kurulumu: conversation_turns bos olmamali")
        clear_r = client.post('/api/clear').get_json()
        check(clear_r.get('success') is True, "clear basarisiz")
        check(len(t.conversation_turns) == 0,
              f"/api/clear conversation_turns'u sifirlamadi (kalan={len(t.conversation_turns)})")
    finally:
        responder.answer_question = saved_fn
        responder.api_key = saved_key
        t.conversation_turns.clear()
        t.conversation_turns.extend(saved_turns)


# ── 4. Ayar sinirlari ──────────────────────────────────────────────
def test_say_this_contract():
    """/api/say_this: dogrulama 400, basari sekli; taslak hafizaya girmez (AI cagrisiz)."""
    client = make_client()
    t = buyedektir.transcriber
    responder = t.openai_responder
    saved_fn = responder.answer_question
    saved_snapshot = t.translator.snapshot_request
    saved_turns = list(t.conversation_turns)

    def fake_snapshot(source_lang=None, target_lang=None):
        return {'provider': 'openai_official', 'openai': {'api_key': 'test-key'},
                'source_lang': source_lang, 'target_lang': target_lang}

    calls = []

    def fake_answer(prompt, **kw):
        calls.append(kw)
        return {'response': json.dumps({'translation': 'Arigatou', 'romanized': 'arigatoo'})}

    saved_translate = t.translator.translate
    saved_resp_snapshot = responder.snapshot_response_request
    responder.answer_question = fake_answer
    responder.snapshot_response_request = lambda: {
        'provider': 'openai_official', 'api_key': 'test-key', 'url': '', 'model': 'm',
        'cheap_mode': False}
    t.translator.snapshot_request = fake_snapshot
    t.conversation_turns.clear()
    try:
        for body in ({'text': '', 'target_lang': 'ja'}, {'text': 'a' * 501},
                     {'text': 'Merhaba', 'target_lang': 'xx'}, ['liste'],
                     {'text': 'Merhaba', 'target_lang': 'ja', 'stress_marks': 'evet'}):
            r = client.post('/api/say_this', json=body)
            check(r.status_code == 400 and r.get_json()['success'] is False,
                  f'say_this gecersiz istegi kabul etti: {body!r}')
        r = client.post('/api/say_this', json={'text': ' Teşekkürler ', 'target_lang': 'ja'})
        data = r.get_json()
        check(r.status_code == 200 and data.get('success') is True, f'say_this basarisiz: {data}')
        check(data.get('translation') == 'Arigatou' and data.get('romanized')
              and data.get('target_lang') == 'ja' and data.get('turkish') == 'Teşekkürler',
              f'say_this yanit sekli bozuk: {data}')
        check(not t.conversation_turns,
              f"say_this taslagi hafizaya tur ekledi: {list(t.conversation_turns)}")
        check(data.get('romanization_status') == 'done', f'romanization_status yok: {data}')
        deadline = (calls[-1].get('response_snapshot') or {}).get('deadline') if calls else None
        check(deadline is not None and 0 < deadline - time.monotonic() <= 25.5,
              f'say_this AI cagrisina deadline gecmedi: {calls[-1:]}')

        # DeepL + Japonca: ceviri okunussuz gelir; ikinci AI cagrisi okunus uretir.
        t.translator.snapshot_request = lambda source_lang=None, target_lang=None: {
            'provider': 'deepl', 'deepl_api_key': 'k', 'openai': None,
            'source_lang': source_lang, 'target_lang': target_lang}
        t.translator.translate = lambda *a, **kw: 'ありがとう'
        calls.clear()
        responder.answer_question = lambda prompt, **kw: (
            calls.append(kw) or {'response': json.dumps({'romanized': 'arigatoo'})})
        data = client.post('/api/say_this', json={
            'text': 'Teşekkürler', 'target_lang': 'ja', 'stress_marks': True}).get_json()
        check(data.get('success') and data.get('romanization_status') == 'done'
              and data.get('romanized') and len(calls) == 1
              and calls[0].get('response_snapshot', {}).get('deadline'),
              f'DeepL okunus ikinci cagrisi calismadi: {data} {calls}')
        responder.answer_question = lambda prompt, **kw: None
        data = client.post('/api/say_this', json={'text': 'Teşekkürler', 'target_lang': 'ja'}).get_json()
        check(data.get('success') is True and data.get('romanization_status') == 'missing'
              and data.get('romanized') == '', f'okunussuz sonuc missing donmedi: {data}')

        # en + DeepL: kural tabanli okunus yaklasik; AI anahtari varsa ikinci cagri.
        t.translator.translate = lambda *a, **kw: 'Though it is fine'
        calls.clear()
        responder.answer_question = lambda prompt, **kw: (
            calls.append(kw) or {'response': json.dumps({'romanized': 'zo it iz fayn'})})
        data = client.post('/api/say_this', json={'text': 'Olur', 'target_lang': 'en'}).get_json()
        check(data.get('romanization_status') == 'done' and len(calls) == 1
              and data.get('romanized'), f'en ikinci okunus cagrisi yapilmadi: {data} {calls}')
        responder.snapshot_response_request = lambda: {
            'provider': 'openai_official', 'api_key': None, 'url': '', 'model': 'm',
            'cheap_mode': False}
        calls.clear()
        data = client.post('/api/say_this', json={'text': 'Olur', 'target_lang': 'en'}).get_json()
        check(data.get('success') is True and data.get('romanization_status') == 'approximate'
              and data.get('romanized') and not calls,
              f'anahtarsiz en approximate donmedi: {data} {calls}')
        responder.snapshot_response_request = lambda: {
            'provider': 'openai_official', 'api_key': 'test-key', 'url': '', 'model': 'm',
            'cheap_mode': False}
        t.translator.translate = lambda *a, **kw: 'ありがとう'
        responder.answer_question = lambda prompt, **kw: None

        # Ayni metin icin es zamanli istek 409; yuva birakilinca yeniden kabul.
        with buyedektir.app.app_context():
            slot, _err = buyedektir._begin_ai_request('say', 'Teşekkürler')
        try:
            r = client.post('/api/say_this', json={'text': 'Teşekkürler', 'target_lang': 'ja'})
            check(r.status_code == 409, f'es zamanli say_this 409 almadi: {r.status_code}')
        finally:
            buyedektir._finish_ai_request(slot)
        r = client.post('/api/say_this', json={'text': 'Teşekkürler', 'target_lang': 'ja'})
        check(r.status_code == 200, f'say_this yuvasi birakilmadi: {r.status_code}')
    finally:
        responder.answer_question = saved_fn
        responder.snapshot_response_request = saved_resp_snapshot
        t.translator.translate = saved_translate
        t.translator.snapshot_request = saved_snapshot
        t.conversation_turns.clear()
        t.conversation_turns.extend(saved_turns)


def test_said_phrases_contract():
    """/api/said_phrases gruplama/sira/dil/limit; mark_said romanized+lang yazar."""
    import tempfile
    client = make_client()
    t = buyedektir.transcriber
    saved_path = buyedektir.TRANSCRIPT_STATE_FILE
    saved_turns = list(t.conversation_turns)
    saved_said = list(t.said_turns)
    saved_store = buyedektir.SAID_PHRASES_FILE
    tmp = tempfile.TemporaryDirectory()
    buyedektir.TRANSCRIPT_STATE_FILE = os.path.join(tmp.name, 'state.jsonl')
    # Depo yok: ilk okumada onay olaylarindan tohumlanir.
    buyedektir.SAID_PHRASES_FILE = os.path.join(tmp.name, 'said_phrases.json')
    try:
        def ev(i, text, lang=None, romanized=None):
            e = {'event_id': f'e{i}', 'text': text, 'turkish': f'tr{i}', 'after_id': 0}
            if lang:
                e['lang'] = lang
            if romanized:
                e['romanized'] = romanized
            return json.dumps({'said_event': e}, ensure_ascii=False)
        lines = [ev(1, 'Arigatou', 'ja', 'arigatoo'), ev(2, ' arigatou ', 'ja'),
                 ev(3, 'Hola', 'es', 'ola'), ev(4, 'Thanks'),  # eski kayit: dil yok
                 ev(5, 'ARIGATOU', 'ja'), ev(6, 'Hola', 'es')]
        with open(buyedektir.TRANSCRIPT_STATE_FILE, 'w', encoding='utf-8') as f:
            f.write('\n'.join(lines) + '\n')
        data = client.get('/api/said_phrases').get_json()
        phrases = data.get('phrases') or []
        check(data.get('success') and [p['count'] for p in phrases] == [3, 2, 1],
              f'said_phrases gruplama/sira bozuk: {phrases}')
        check(phrases and phrases[0]['romanized'] == 'arigatoo' and phrases[0]['lang'] == 'ja',
              f'said_phrases okunus/dil korunmadi: {phrases[:1]}')
        check(phrases[-1:] and phrases[-1]['romanized'] == '' and phrases[-1]['lang'] == '',
              f'eski kayit bos alanlarla donmedi: {phrases[-1:]}')
        es = client.get('/api/said_phrases?lang=es').get_json()['phrases']
        check([p['text'] for p in es] == ['Hola'], f'dil filtresi bozuk: {es}')
        one = client.get('/api/said_phrases?limit=1').get_json()['phrases']
        many = client.get('/api/said_phrases?limit=999').get_json()['phrases']
        check(len(one) == 1 and len(many) == 3, f'limit siniri bozuk: {len(one)}, {len(many)}')
        r = client.post('/api/mark_said', json={'text': 'Konnichiwa', 'turkish': 'Merhaba',
                                                'romanized': 'konniçiva', 'lang': 'ja'})
        check(r.status_code == 200 and r.get_json().get('persisted'), f'mark_said: {r.get_json()}')
        ja = client.get('/api/said_phrases?lang=ja').get_json()['phrases']
        check(any(p['text'] == 'Konnichiwa' and p['romanized'] == 'konniçiva' for p in ja),
              f'mark_said romanized yazmadi: {ja}')
        bad = client.post('/api/mark_said', json={'text': 'x', 'romanized': 5})
        check(bad.status_code == 400, 'mark_said gecersiz romanized kabul etti')

        # Temizle sayaclari silmez; konusma hafizasi yine sifirlanir.
        before = client.get('/api/said_phrases?limit=50').get_json()['phrases']
        check(client.post('/api/clear').status_code == 200, 'clear basarisiz')
        after = client.get('/api/said_phrases?limit=50').get_json()['phrases']
        check(after == before and len(after) == 4, f'clear kalip sayaclarini sildi: {after}')
        check(not t.conversation_turns, 'clear konusma hafizasini sifirlamadi')

        # Sinir asilinca en az kullanilan atilir; yeni soz korunur.
        saved_max = buyedektir._SAID_PHRASES_MAX
        buyedektir._SAID_PHRASES_MAX = 2
        try:
            buyedektir._record_said_phrase('Neu', lang='de')
        finally:
            buyedektir._SAID_PHRASES_MAX = saved_max
        kept = [p['text'] for p in client.get('/api/said_phrases?limit=50').get_json()['phrases']]
        check(kept == ['ARIGATOU', 'Neu'], f'en az kullanilan atilmadi: {kept}')

        # Silme: gecersiz govdeler 400; tek cumle normalize eslesir; all bosaltir.
        for body in ({}, {'text': ''}, {'text': 5}, {'all': 'evet'}, ['x']):
            r = client.post('/api/said_phrases/forget', json=body)
            check(r.status_code == 400, f'forget gecersiz govdeyi kabul etti: {body!r}')
        r = client.post('/api/said_phrases/forget', json={'text': ' arigatou '}).get_json()
        kept = [p['text'] for p in client.get('/api/said_phrases').get_json()['phrases']]
        check(r == {'success': True, 'removed': 1} and kept == ['Neu'],
              f'tek cumle silinmedi: {r} {kept}')
        r = client.post('/api/said_phrases/forget', json={'all': True}).get_json()
        kept = client.get('/api/said_phrases').get_json()['phrases']
        check(r == {'success': True, 'removed': 1} and kept == [],
              f'tum depo bosaltilmadi: {r} {kept}')
    finally:
        buyedektir.TRANSCRIPT_STATE_FILE = saved_path
        buyedektir.SAID_PHRASES_FILE = saved_store
        t.conversation_turns.clear()
        t.conversation_turns.extend(saved_turns)
        t.said_turns.clear()
        t.said_turns.extend(saved_said)
        tmp.cleanup()


def test_said_phrases_store_backup_and_migration():
    """Bozuk depo .corrupt-<zaman> olarak kenara alinir; Electron varsayilan
    yolunda eski (buyedektir.py klasoru) depo yeni yola tasinir."""
    import glob
    import tempfile
    b = buyedektir
    saved = (b.SAID_PHRASES_FILE, b._SAID_PHRASES_SCRIPT_DIR_FILE, b._said_phrases_migrated,
             os.environ.get('WHISPER_SAID_PHRASES_DEFAULTED'))
    tmp = tempfile.TemporaryDirectory()
    try:
        check(os.path.isabs(saved[0]), f'kalip deposu yolu mutlak degil: {saved[0]}')
        os.environ['WHISPER_SAID_PHRASES_DEFAULTED'] = '1'
        b.SAID_PHRASES_FILE = os.path.join(tmp.name, 'yeni', 'said_phrases.json')
        os.makedirs(os.path.dirname(b.SAID_PHRASES_FILE))
        # Gercek proje klasorundeki depo bu testte asla aday olmasin.
        b._SAID_PHRASES_SCRIPT_DIR_FILE = os.path.join(tmp.name, 'said_phrases.json')
        b._said_phrases_migrated = False
        with open(b._SAID_PHRASES_SCRIPT_DIR_FILE, 'w', encoding='utf-8') as f:
            json.dump({'version': 1, 'phrases': {'hola': {'text': 'Hola', 'count': 2}}}, f)
        cards = b._said_phrase_cards_from_store()
        check([c['text'] for c in cards] == ['Hola'] and os.path.exists(b.SAID_PHRASES_FILE)
              and not os.path.exists(b._SAID_PHRASES_SCRIPT_DIR_FILE)
              and os.path.exists(b._SAID_PHRASES_SCRIPT_DIR_FILE + '.migrated'),
              f'eski depo tasinmadi: {cards}')

        with open(b.SAID_PHRASES_FILE, 'w', encoding='utf-8') as f:
            f.write('{bozuk')
        check(b._record_said_phrase('Gracias', lang='es'), 'bozuk depo sonrasi yazilamadi')
        quarantined = glob.glob(b.SAID_PHRASES_FILE + '.corrupt-*')
        check(len(quarantined) == 1, f'bozuk depo kenara alinmadi: {quarantined}')
        with open(quarantined[0], encoding='utf-8') as f:
            check(f.read() == '{bozuk', 'bozuk depo icerigi korunmadi')
        check([c['text'] for c in b._said_phrase_cards_from_store()] == ['Gracias'],
              'bozuk depo sonrasi yeni kayit okunamadi')
    finally:
        b.SAID_PHRASES_FILE, b._SAID_PHRASES_SCRIPT_DIR_FILE, b._said_phrases_migrated = saved[:3]
        if saved[3] is None:
            os.environ.pop('WHISPER_SAID_PHRASES_DEFAULTED', None)
        else:
            os.environ['WHISPER_SAID_PHRASES_DEFAULTED'] = saved[3]
        tmp.cleanup()


def test_soft_hallucination_filter_and_restore():
    """'Thank you.' baglama gore: guvenli Ingilizce konusmada gecer, sessizlik
    isaretinde silinir; sayac + geri alma; alfabe dili; kuyruk ustverisi."""
    from types import SimpleNamespace as NS
    import numpy as np
    t = buyedektir.transcriber
    seg = lambda **kw: NS(**dict(dict(no_speech_prob=0.05, avg_logprob=-0.2, start=0.0, end=1.2), **kw))
    loud = (np.sin(np.arange(16000) / 5.0) * 0.2).astype(np.float32)
    en = NS(language='en', language_probability=0.98)
    V = t._final_filter_verdict
    check(V('Thank you.', [seg()], en, loud, 'en', False) is None,
          'guvenli Ingilizce "Thank you." silindi')
    check(V('Thank you.', [seg()], en, loud, None, False) is None, 'auto dilde guvenli metin silindi')
    for name, args in (('soft_no_speech', ([seg(no_speech_prob=0.9)], en, loud, 'en', False)),
                       ('soft_low_logprob', ([seg(avg_logprob=-1.4)], en, loud, 'en', False)),
                       ('soft_short', ([seg(end=0.3)], en, loud, 'en', False)),
                       ('soft_quiet', ([seg()], en, loud * 0.001, 'en', False)),
                       ('soft_language', ([seg()], NS(language='tr'), loud, 'tr', False))):
        check(V('Thank you.', *args) == (name, True), f'{name} isaretiyle silinmedi')
    check(V('Thanks for watching!', [seg()], en, loud, 'en', False) == ('noise_keyword', False),
          'kati filtre yumusak sayildi')
    check(t._detect_script_lang('سلام', 'fa') == 'fa' and t._detect_script_lang('سلام', 'en') == 'ar',
          'Farsca alfabe kurali bozuk')

    client = make_client()
    emitted = []
    saved_emit = buyedektir.socketio.emit
    saved = (t._session_id, t._result_generation, t.is_running, t.capture_mode)
    saved_turns, saved_ctx = list(t.conversation_turns), list(t.context_buffer)
    before_ids = {r.get('id') for r in t.transcriptions}
    try:
        buyedektir.socketio.emit = lambda ev, payload=None, **kw: emitted.append((ev, payload))
        t.capture_mode = 'system'
        t.is_running = True
        t.conversation_turns.clear()
        t._hallucination_counts.clear()
        t._note_filtered_final('Thank you.', ('soft_quiet', True), t._session_id,
                               t._result_generation, {}, time.monotonic(), 1.0, en, 10.0)
        t._note_filtered_final('Thanks for watching!', ('noise_keyword', False), t._session_id,
                               t._result_generation, {}, time.monotonic(), 1.0, en, 10.0)
        filtered = [p for ev, p in emitted if ev == 'transcription_filtered']
        check(len(filtered) == 1 and filtered[0]['reason'] == 'soft_quiet'
              and filtered[0]['text'] == 'Thank you.' and filtered[0].get('source') == 'system',
              f'transcription_filtered bozuk: {filtered}')
        # Suzulen satirdan sonra iki gercek cumle gelir.
        for text in ('Birinci gercek cumle.', 'Ikinci gercek cumle.'):
            with t._lifecycle_lock:
                t._commit_final_unlocked(text, t._session_id, t._result_generation, {},
                                         time.monotonic(), 1.0, en, 10.0)
        ctx_before = list(t.context_buffer)
        stats = client.get('/api/stats').get_json()
        check(stats.get('hallucination_filter') == {'soft_quiet': 1, 'noise_keyword': 1},
              f"filtre sayaci bozuk: {stats.get('hallucination_filter')}")
        fid = filtered[0]['filter_id'] if filtered else 'yok'
        r = client.post('/api/restore_filtered', json={'filter_id': fid})
        data = r.get_json()
        check(r.status_code == 200 and data.get('success') and data.get('id'),
              f'geri alma basarisiz: {data}')
        restored = [p for ev, p in emitted if ev == 'transcription_restored']
        check(restored and restored[-1]['text'] == 'Thank you.' and restored[-1]['id'] == data.get('id')
              and restored[-1].get('restored') is True and restored[-1].get('filter_id') == fid,
              'geri alinan metin transcription_restored olarak yayinlanmadi')
        check(not any(ev == 'new_transcription' and p.get('text') == 'Thank you.' for ev, p in emitted),
              'geri almada new_transcription yayinlandi')
        check(('transcription_filter_resolved', {'filter_id': fid, 'restored': True}) in emitted,
              'transcription_filter_resolved yayinlanmadi')
        texts = [turn['text'] for turn in t.conversation_turns]
        check(texts == ['Thank you.', 'Birinci gercek cumle.', 'Ikinci gercek cumle.'],
              f'geri alinan tur ozgun sirasina girmedi: {texts}')
        check(list(t.context_buffer) == ctx_before, 'geri alma baglam tamponunu bozdu')
        # Durmus yakalamada 409; kayit korunur.
        t._note_filtered_final('Music.', ('soft_quiet', True), t._session_id,
                               t._result_generation, {}, time.monotonic(), 1.0, en, 10.0)
        fid2 = [p for ev, p in emitted if ev == 'transcription_filtered'][-1]['filter_id']
        t.is_running = False
        r3 = client.post('/api/restore_filtered', json={'filter_id': fid2})
        check(r3.status_code == 409 and r3.get_json().get('error'), 'durmus oturumda 409 donmedi')
        t.is_running = True
        check(restored[-1].get('latest') is False, 'araya final girince latest false degil')
        # Hemen geri alma: latest true, normal yol (tur sonda, baglam tamponunda).
        r4 = client.post('/api/restore_filtered', json={'filter_id': fid2}).get_json()
        last = [p for ev, p in emitted if ev == 'transcription_restored'][-1]
        check(r4.get('success') and last.get('latest') is True and last['text'] == 'Music.',
              f'hemen geri almada latest true degil: {last}')
        check(t.conversation_turns[-1]['text'] == 'Music.' and t.context_buffer[-1] == 'Music.',
              'latest geri alma normal yoldan islenmedi')
        # Dolu hafiza penceresine araya ekleme IndexError vermez.
        t.conversation_turns.clear()
        t.conversation_turns.extend({'transcript_id': i, 'role': 'other', 'text': f's{i}',
                                     'turkish': None} for i in range(1, 21))
        t._insert_restored_turn_unlocked({'transcript_id': 99, 'role': 'other', 'text': 'geri',
                                          'turkish': None}, 10)
        texts = [x['text'] for x in t.conversation_turns]
        check(len(texts) == 20 and texts[9] == 'geri' and texts[0] == 's2',
              f'dolu pencereye ekleme bozuk: {texts}')
        # Yeniden yuklemede geri alinan kayit ozgun yerine (id degismez).
        order = [item.get('id', 'said') for kind, item in buyedektir._merge_conversation_history(
            [{'id': 1}, {'id': 2}, {'id': 3, 'restored': True, 'restored_after_id': 1}],
            [{'after_id': 2, 'text': 'x'}])]
        check(order == [1, 3, 2, 'said'], f'yeniden yukleme sirasi bozuk: {order}')
        r2 = client.post('/api/restore_filtered', json={'filter_id': fid})
        check(r2.status_code == 404, 'ayni filter_id ikinci kez kabul edildi')
        check(client.post('/api/restore_filtered', json={'filter_id': 'bilinmez'}).status_code == 404,
              'bilinmeyen filter_id 404 donmedi')

        # Kuyruk ustverisi: tuketme/atma/bosaltma sonrasi id-anahtarli kayit kalmaz.
        t._drain_audio_queue()
        for _ in range(7):  # maxsize 5: ikisi atilir
            t._enqueue_audio_unlocked(np.zeros(1600, dtype=np.int16), {'start_seconds': 0.0})
        check(len(t._audio_enqueued_at) == t.audio_queue.qsize() == len(t._audio_metadata),
              'atilan klibin ustverisi kaldi')
        with t._lifecycle_lock:
            clip = t.audio_queue.get_nowait()
            t._audio_enqueued_at.pop(id(clip), None)
            t._audio_metadata.pop(id(clip), None)
        t._drain_audio_queue()
        check(not t._audio_enqueued_at and not t._audio_metadata, 'bosaltma ustveriyi temizlemedi')
    finally:
        buyedektir.socketio.emit = saved_emit
        t._session_id, t._result_generation, t.is_running, t.capture_mode = saved
        t.conversation_turns.clear()
        t.conversation_turns.extend(saved_turns)
        t.context_buffer.clear()
        t.context_buffer.extend(saved_ctx)
        for rec in [r for r in t.transcriptions if r.get('id') not in before_ids]:
            t.transcriptions.remove(rec)
        t._hallucination_counts.clear()


def test_settings_bounds():
    t = buyedektir.transcriber
    saved = t.silence_duration
    try:
        t.silence_duration = buyedektir.DEFAULTS['silence_duration']
        for bad in (None, float('inf'), float('nan'), 999, -1, 0, 'abc'):
            t.update_settings({'silence_duration': bad})
            check(t.silence_duration == buyedektir.DEFAULTS['silence_duration'],
                  f"gecersiz silence_duration {bad!r} mevcut degeri degistirdi: {t.silence_duration}")
        t.update_settings({'silence_duration': 3.0})
        check(t.silence_duration == 3.0, f"gecerli 3.0 reddedildi -> {t.silence_duration}")
        t.update_settings({})
        check(t.silence_duration == 3.0,
              f"eksik silence_duration mevcut degeri degistirdi -> {t.silence_duration}")
        t.update_settings({'silence_duration': float('inf')})
        check(t.silence_duration == 3.0,
              f"inf mevcut gecerli degeri degistirdi -> {t.silence_duration}")
    finally:
        t.silence_duration = saved


# ── 5. Kurtarma parser'i ───────────────────────────────────────────
def test_salvage():
    salvage = buyedektir._salvage_answer_options
    # Kesik JSON: ilk obje tam, ikinci yarim
    raw = '{"detected_lang":"ja","options":[{"translation":"Hai","turkish":"Evet","romanized":"hay"},{"translation":"Iie","turki'
    opts, detected = salvage(raw)
    check(len(opts) >= 1, f"kurtarma 0 secenek dondurdu: {opts}")
    check(opts[0].get('turkish') == 'Evet', f"kurtarilan secenek yanlis: {opts[:1]}")
    check(detected == 'ja', f"kurtarilan detected_lang={detected!r} (beklenen 'ja')")


# ── 5a. Es zamanli dosya yazimlari ────────────────────────────────────────
def test_serialized_file_writes():
    """Transkript append'leri kaybolmasin; konusmaci profili her zaman tam JSON kalsin."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        saved_file = buyedektir.TRANSCRIPT_FILE
        saved_max = buyedektir.TRANSCRIPT_MAX_BYTES
        transcript_path = os.path.join(tmp_dir, 'transcriptions.txt')
        buyedektir.TRANSCRIPT_FILE = transcript_path
        buyedektir.TRANSCRIPT_MAX_BYTES = 1024 * 1024

        def append_worker(worker_id):
            for index in range(40):
                buyedektir._append_transcript(f"{worker_id}:{index}\n")

        try:
            threads = [
                threading.Thread(target=append_worker, args=(worker_id,))
                for worker_id in range(6)
            ]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
            buyedektir._flush_data_writer()  # yazici arka planda calisir

            with open(transcript_path, 'r', encoding='utf-8') as f:
                lines = f.read().splitlines()
            check(len(lines) == 240, f"es zamanli transkript satiri={len(lines)} (beklenen 240)")
            check(len(set(lines)) == 240, "es zamanli transkript yaziminda tekrar/kayip var")
        finally:
            buyedektir.TRANSCRIPT_FILE = saved_file
            buyedektir.TRANSCRIPT_MAX_BYTES = saved_max

        diarizer = buyedektir.SpeakerDiarizer.__new__(buyedektir.SpeakerDiarizer)
        diarizer.speaker_names = {'0': 'Konuşmacı 1'}
        diarizer.profile_file = os.path.join(tmp_dir, 'speaker_profiles.json')
        diarizer._profile_lock = threading.RLock()
        diarizer._profile_write_lock = threading.Lock()
        diarizer._profile_load_failed = False
        diarizer.hf_token = None

        def rename_worker(worker_id):
            for index in range(20):
                diarizer.update_speaker_name('0', f'Ad {worker_id}-{index}')

        threads = [
            threading.Thread(target=rename_worker, args=(worker_id,))
            for worker_id in range(4)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()

        with open(diarizer.profile_file, 'r', encoding='utf-8') as f:
            profile = json.load(f)
        check(profile.get('names', {}).get('0', '').startswith('Ad '),
              f"konusmaci profili gecersiz: {profile}")
        check('hf_token' not in profile, 'HF token profil dosyasina yazildi')
        leftovers = [name for name in os.listdir(tmp_dir) if name.endswith('.tmp')]
        check(not leftovers, f"profil gecici dosyasi kaldi: {leftovers}")

        # Eski profil semasi adlari koruyarak gizli token alanini temizlemeli.
        legacy_path = os.path.join(tmp_dir, 'legacy-speaker-profiles.json')
        with open(legacy_path, 'w', encoding='utf-8') as stream:
            json.dump({'names': {'0': 'Ayse'}, 'hf_token': 'hf_' + 'x' * 30}, stream)
        old_env = os.environ.get('WHISPER_SPEAKER_PROFILE_FILE')
        os.environ['WHISPER_SPEAKER_PROFILE_FILE'] = legacy_path
        try:
            migrated = buyedektir.SpeakerDiarizer()
            check(migrated.speaker_names == {'0': 'Ayse'}, 'eski profil adlari korunmadi')
            check(migrated.hf_token is None, 'eski profil tokeni bellege alindi')
            with open(legacy_path, encoding='utf-8') as stream:
                migrated_payload = json.load(stream)
            check(migrated_payload == {'names': {'0': 'Ayse'}},
                  f'eski profil token alani temizlenmedi: {migrated_payload.keys()}')
        finally:
            if old_env is None:
                os.environ.pop('WHISPER_SPEAKER_PROFILE_FILE', None)
            else:
                os.environ['WHISPER_SPEAKER_PROFILE_FILE'] = old_env


def test_partial_emit_session_guard():
    """Partial emit, session kontrolu ile ayni lifecycle kritik bolgesinde olmali."""
    t = buyedektir.transcriber
    saved = {
        'model': t.current_model,
        'session_id': t._session_id,
        'utterance_seq': t._utterance_seq,
        'is_running': t.is_running,
        'partial_inflight': t._partial_inflight,
        'partial_state_seq': t._partial_state_seq,
        'partial_previous_text': t._partial_previous_text,
        'partial_interval_current': t._partial_interval_current,
        'partial_snapshot_current': t._partial_snapshot_s_current,
        'partial_busy_skips': t._partial_model_busy_skips,
        'final_pending': t._final_model_pending.is_set(),
        'hallucination': t._is_likely_hallucination,
        'emit': buyedektir.socketio.emit,
    }
    emitted = []

    class FakeSegment:
        text = 'Merhaba'

    class FakeModel:
        def transcribe(self, *args, **kwargs):
            return [FakeSegment()], None

    def fake_emit(name, data):
        if name != 'partial_transcription':
            return
        acquired = t._lifecycle_lock.acquire(blocking=False)
        if acquired:
            t._lifecycle_lock.release()
        emitted.append({'data': data, 'lock_held': not acquired})

    try:
        t.current_model = FakeModel()
        t._session_id = 4242
        t._utterance_seq = 7
        t.is_running = True
        t._partial_inflight = True
        t._final_model_pending.clear()
        t._is_likely_hallucination = lambda text: False
        buyedektir.socketio.emit = fake_emit
        audio = buyedektir.np.ones(1600, dtype=buyedektir.np.int16)

        t._transcribe_partial(audio, 4242, 7)
        check(len(emitted) == 1, f"guncel partial emit edilmedi: {emitted}")
        check(emitted[0]['lock_held'], "partial emit lifecycle kilidi disinda yapildi")
        check(emitted[0]['data'].get('stable_text') == '',
              f"ilk partial kararlı sayildi: {emitted[0]['data']}")
        check(emitted[0]['data'].get('draft_text') == 'Merhaba',
              f"ilk partial taslak alani yanlis: {emitted[0]['data']}")

        t._transcribe_partial(audio, 4242, 7)
        check(len(emitted) == 2, f"ikinci partial emit edilmedi: {emitted}")
        check(emitted[1]['data'].get('stable_text') == 'Merhaba',
              f"teyit edilen partial kararlı olmadi: {emitted[1]['data']}")

        t._transcribe_partial(audio, 4241, 7)
        check(len(emitted) == 2, "eski session partial'i emit edildi")

        # Final/mic modeli kullaniyorsa partial kilitte BEKLEMEMELI: olay atlanir,
        # model kilidi ayni thread'de tutulurken deadlock olmadan doner.
        before_skips = t._partial_model_busy_skips
        t._model_lock.acquire()
        try:
            t._transcribe_partial(audio, 4242, 7)
        finally:
            t._model_lock.release()
        check(len(emitted) == 2, "model mesgulken partial emit edildi")
        check(t._partial_model_busy_skips == before_skips + 1,
              "model-mesgul partial atlama sayaci artmadi")
    finally:
        t.current_model = saved['model']
        t._session_id = saved['session_id']
        t._utterance_seq = saved['utterance_seq']
        t.is_running = saved['is_running']
        t._partial_inflight = saved['partial_inflight']
        t._partial_state_seq = saved['partial_state_seq']
        t._partial_previous_text = saved['partial_previous_text']
        t._partial_interval_current = saved['partial_interval_current']
        t._partial_snapshot_s_current = saved['partial_snapshot_current']
        t._partial_model_busy_skips = saved['partial_busy_skips']
        if saved['final_pending']:
            t._final_model_pending.set()
        else:
            t._final_model_pending.clear()
        t._is_likely_hallucination = saved['hallucination']
        buyedektir.socketio.emit = saved['emit']


def test_stable_partial_and_glossary_contract():
    stable, draft = buyedektir._stable_partial_parts(
        'Merhaba nası', 'Merhaba nasılsın bugün'
    )
    check((stable, draft) == ('Merhaba', 'nasılsın bugün'),
          f"kelime sinirli partial yanlis: {(stable, draft)}")
    stable, draft = buyedektir._stable_partial_parts('今日は天', '今日は天気です')
    check((stable, draft) == ('今日は天', '気です'),
          f"bosluksuz partial yanlis: {(stable, draft)}")
    check(buyedektir._stable_partial_parts('', 'ilk tahmin') == ('', 'ilk tahmin'),
          "ilk partial tamamen taslak olmali")

    raw_entries = [
        {'source': '  OpenAI\nLabs ', 'target': 'OpenAI',
         'pronunciation': 'opın ey ay', 'lang': 'EN'},
        {'source': 'openai labs', 'target': 'tekrar', 'lang': 'en'},
        {'source': '渋谷', 'target': '渋谷', 'pronunciation': 'şibuya', 'lang': 'ja'},
        {'source': 'Geçersiz', 'lang': 'not-a-lang'},
        {'source': ''},
    ]
    entries = buyedektir._sanitize_glossary_entries(raw_entries)
    check(len(entries) == 3, f"sozluk ayiklama/dedup yanlis: {entries}")
    check(entries[0]['source'] == 'OpenAI Labs' and entries[0]['lang'] == 'en',
          f"sozluk normalizasyonu yanlis: {entries[0]}")
    check(entries[-1]['lang'] == 'auto',
          f"gecersiz dil auto olmadi: {entries[-1]}")
    ja_prompt = buyedektir._format_glossary_prompt(entries, 'ja')
    check('渋谷' in ja_prompt and 'OpenAI Labs' not in ja_prompt,
          f"hedef dil sozluk filtresi yanlis: {ja_prompt}")
    override = buyedektir._apply_exact_pronunciation_override(
        '渋谷', 'yanlış', 'ja', entries
    )
    check(override == 'şibuya', f"tam okunus override uygulanmadi: {override}")

    summary = buyedektir._latency_summary([10, 20, 30, 40, 100])
    check(summary == {
        'count': 5, 'last_ms': 100.0, 'p50_ms': 30.0, 'p95_ms': 100.0
    }, f"gecikme ozeti yanlis: {summary}")

    transcriber = buyedektir.transcriber
    saved_interval = transcriber._partial_interval_current
    saved_window = transcriber._partial_snapshot_s_current
    try:
        transcriber._partial_interval_current = transcriber.PARTIAL_INTERVAL
        transcriber._partial_snapshot_s_current = transcriber.PARTIAL_SNAPSHOT_S
        slow_budget = transcriber._adapt_partial_budget(2000)
        check(slow_budget['interval_s'] > transcriber.PARTIAL_INTERVAL,
              f"yavas partial araligi buyumedi: {slow_budget}")
        check(slow_budget['snapshot_s'] < transcriber.PARTIAL_SNAPSHOT_S,
              f"yavas partial penceresi kuculmedi: {slow_budget}")
        for _ in range(20):
            fast_budget = transcriber._adapt_partial_budget(100)
        check(fast_budget['interval_s'] == transcriber.PARTIAL_INTERVAL,
              f"hizli partial taban araliga donmedi: {fast_budget}")
    finally:
        transcriber._partial_interval_current = saved_interval
        transcriber._partial_snapshot_s_current = saved_window

    saved_entries = transcriber.get_glossary_snapshot()
    client = make_client()
    try:
        response = client.post('/api/glossary', json={'entries': raw_entries})
        data = response.get_json()
        check(response.status_code == 200 and data.get('count') == 3,
              f"sozluk endpoint sozlesmesi yanlis: {response.status_code} {data}")
        invalid = client.post('/api/glossary', json={'entries': {'source': 'x'}})
        check(invalid.status_code == 400,
              f"sozluk endpoint liste disi girdiyi reddetmedi: {invalid.status_code}")
    finally:
        transcriber.set_glossary(saved_entries)


def test_shared_state_snapshots_are_isolated():
    """API/AI okuyuculari canli deque nesnelerini ve ic dict'leri paylasmamali."""
    transcriber = buyedektir.transcriber
    saved_transcriptions = transcriber.transcriptions
    saved_turns = transcriber.conversation_turns
    try:
        transcriber.transcriptions = buyedektir.deque([
            {'id': 1, 'text': 'bir'},
            {'id': 2, 'text': 'iki'},
        ], maxlen=1000)
        transcriber.conversation_turns = buyedektir.deque([
            {'role': 'other', 'text': 'eski', 'turkish': None},
            {'role': 'me', 'text': 'yeni', 'turkish': 'anlam'},
        ], maxlen=20)

        records = transcriber.get_transcriptions_snapshot(limit=1)
        turns = transcriber.get_conversation_snapshot(limit=1)
        check([record['id'] for record in records] == [2],
              f"transkript snapshot limiti yanlis: {records}")
        check([turn['text'] for turn in turns] == ['yeni'],
              f"konusma snapshot limiti yanlis: {turns}")
        check(transcriber.get_transcriptions_snapshot(limit=0) == [],
              "sifir limit tum transkriptleri dondurdu")

        records[0]['text'] = 'snapshot degisti'
        turns[0]['text'] = 'snapshot degisti'
        check(transcriber.transcriptions[-1]['text'] == 'iki',
              "transkript snapshot'i canli kaydi degistirdi")
        check(transcriber.conversation_turns[-1]['text'] == 'yeni',
              "konusma snapshot'i canli kaydi degistirdi")

        client = make_client()
        payload = client.get('/api/transcriptions').get_json()
        check([record['id'] for record in payload['transcriptions']] == [1, 2],
              f"transkript endpoint snapshot'i yanlis: {payload}")
    finally:
        transcriber.transcriptions = saved_transcriptions
        transcriber.conversation_turns = saved_turns


def test_pause_and_flush_contract():
    """Beklemede Simdi Gonder sahte basari vermemeli; UI/API durumu tutarli olmali."""
    transcriber = buyedektir.transcriber
    saved_running = transcriber.is_running
    saved_paused = transcriber.is_paused
    saved_flush = transcriber.flush_now
    client = make_client()
    try:
        with transcriber._lifecycle_lock:
            transcriber.is_running = False
            transcriber.is_paused = False
            transcriber.flush_now = False
        inactive = client.post('/api/pause', json={'paused': True})
        check(inactive.status_code == 409 and not inactive.get_json()['success'],
              f"pasif yakalama bekletmeyi kabul etti: {inactive.status_code}")

        with transcriber._lifecycle_lock:
            transcriber.is_running = True
        paused = client.post('/api/pause', json={'paused': True})
        check(paused.status_code == 200 and paused.get_json()['paused'] is True,
              f"aktif yakalama bekletilemedi: {paused.status_code}")
        blocked_flush = client.post('/api/flush')
        check(blocked_flush.status_code == 409 and not blocked_flush.get_json()['success'],
              f"beklemede flush sahte basari verdi: {blocked_flush.status_code}")
        check(transcriber.flush_now is False, "beklemede flush bayragi acildi")

        resumed = client.post('/api/pause', json={'paused': False})
        accepted_flush = client.post('/api/flush')
        check(resumed.status_code == 200 and accepted_flush.status_code == 200,
              "devam ettikten sonra flush kabul edilmedi")
        check(transcriber.flush_now is True, "aktif flush bayragi acilmadi")
    finally:
        with transcriber._lifecycle_lock:
            transcriber.is_running = saved_running
            transcriber.is_paused = saved_paused
            transcriber.flush_now = saved_flush


def test_mic_frame_snapshot_and_translation_workers():
    recorder = buyedektir.MicRecorder(rate=16000)
    recorder.is_recording = True
    recorder.thread = None
    recorder.stop_stream = lambda: None
    with recorder._frames_lock:
        recorder.frames = [
            buyedektir.np.ones(80, dtype=buyedektir.np.int16),
            buyedektir.np.ones(40, dtype=buyedektir.np.int16),
        ]
    audio = recorder.stop()
    check(audio is not None and len(audio) == 120,
          f"mic frame snapshot uzunlugu={0 if audio is None else len(audio)} (beklenen 120)")
    with recorder._frames_lock:
        check(not recorder.frames, "mic frame snapshot sonrasi buffer temizlenmedi")
    check(buyedektir.transcriber.translate_executor._max_workers == 2,
          "canli ceviri executor'i iki worker kullanmiyor")


def test_diarization_is_late_and_nonblocking():
    """Pyannote sonucu finalden sonra ayni kaydi guncelleyip slotu birakmali."""
    t = buyedektir.transcriber
    saved = {
        'transcriptions': t.transcriptions,
        'session_id': t._session_id,
        'generation': t._result_generation,
        'slot': t._diarize_slot,
        'emit': buyedektir.socketio.emit,
        'speaker_names': t.diarizer.speaker_names,
    }
    emitted = []

    class DoneFuture:
        @staticmethod
        def result():
            return '0', 'Ayşe'

    try:
        t._session_id = 909
        t.diarizer.speaker_names = {'0': 'Ayşe'}
        t._result_generation = 33
        t.transcriptions = buyedektir.deque([
            {'id': 77, 'text': 'Merhaba', 'speaker_id': None, 'speaker_name': None}
        ], maxlen=1000)
        t._diarize_slot = threading.BoundedSemaphore(1)
        check(t._diarize_slot.acquire(blocking=False), "test diarization slotu alinamadi")
        buyedektir.socketio.emit = lambda name, data: emitted.append((name, data))

        t._finish_diarization(DoneFuture(), 77, 909, 33)
        record = t.transcriptions[0]
        check(record['speaker_id'] == '0' and record['speaker_name'] == 'Ayşe',
              f"gecikmeli konusmaci sonucu kayda islenmedi: {record}")
        check(any(name == 'speaker_identified' for name, _ in emitted),
              f"speaker_identified emit edilmedi: {emitted}")
        released = t._diarize_slot.acquire(blocking=False)
        check(released, "diarization slotu callback sonrasi birakilmadi")
        if released:
            t._diarize_slot.release()
    finally:
        t.transcriptions = saved['transcriptions']
        t._session_id = saved['session_id']
        t._result_generation = saved['generation']
        t._diarize_slot = saved['slot']
        t.diarizer.speaker_names = saved['speaker_names']
        buyedektir.socketio.emit = saved['emit']


# ── 5b. /api/clear sonrasi transkript id'si CAKISMAMALI ─────────────
def test_transcription_id_survives_clear():
    """/api/clear yalniz goruntu sayacini (stats['total_transcriptions']) sifirlar;
    transcription['id'] uretimi HIC sifirlanmayan _next_transcription_id'den gelir.
    Eskiden id de stats'tan uretiliyordu: clear sonrasi yeni transkriptler 1'den
    baslar, 10-30sn suren eski bir async ceviri YENI olusan ayni id'li kayda
    yanlislikla yapisirdi (bkz. buyedektir.py _translate_async)."""
    client = make_client()
    t = buyedektir.transcriber
    saved_next_id = t._next_transcription_id
    try:
        t._next_transcription_id = 42
        r = client.post('/api/clear').get_json()
        check(r.get('success') is True, f"/api/clear basarisiz: {r}")
        check(t.stats['total_transcriptions'] == 0,
              f"goruntu sayaci sifirlanmadi: {t.stats['total_transcriptions']}")
        check(t._next_transcription_id == 42,
              f"_next_transcription_id clear ile SIFIRLANDI (goruldu: {t._next_transcription_id}, "
              f"beklenen 42 — id uretimi hala korunuyor olmali)")
    finally:
        t._next_transcription_id = saved_next_id


# ── 6. Ceviri backlog atlama ───────────────────────────────────────
def test_segment_join_and_speech_onset():
    from types import SimpleNamespace
    from unittest.mock import patch
    from contextlib import ExitStack

    join = lambda parts: buyedektir._join_transcription_segments(
        SimpleNamespace(text=part) for part in parts
    )
    check(join(['Bugün', 'toplantıya gelemem.']) == 'Bugün toplantıya gelemem.',
          'Whisper parça sınırı cümleyi bölmemeli')
    check(join(['Merhaba.', 'Nasılsın?']) == 'Merhaba. Nasılsın?',
          'model noktalaması korunmalı')
    check(join([' ', 'Hello', ',', 'world!']) == 'Hello, world!',
          'boş parça ve ayrı noktalama birleştirilmedi')
    check(join(['こんにちは', '。']) == 'こんにちは。', 'Japonca noktalama ayrıldı')

    t = buyedektir.transcriber
    np = buyedektir.np
    # 12 sessiz kareden yalnız son 6 kare (180 ms) konuşmaya eklenmeli.
    frames = iter(list(range(1, 13)) + [100, 101, 102] + list(range(20, 28)))
    captured = []

    class Stream:
        def read(self, count, **kwargs):
            try:
                value = next(frames)
            except StopIteration:
                t.is_running = False
                value = 0
            return np.full(count, value, dtype=np.int16).tobytes()

        def stop_stream(self):
            pass

        def close(self):
            pass

    stream = Stream()
    audio = SimpleNamespace(open=lambda **kwargs: stream, terminate=lambda: None)
    with ExitStack() as stack:
        for name, value in {
                'is_running': True, '_session_id': 888, 'is_paused': False,
                'ptt_active': False, 'flush_now': False, 'partial_enabled': False,
                'silence_duration': 0.09, 'adaptive_silence': False, '_utterance_seq': 0,
                '_active_audio_stream': None, '_active_audio_p': None}.items():
            stack.enter_context(patch.object(t, name, value))
        stack.enter_context(patch.object(buyedektir.pyaudio, 'PyAudio', return_value=audio))
        stack.enter_context(patch.object(t, '_resolve_capture_device', return_value=(0, {
            'maxInputChannels': 1, 'defaultSampleRate': 16000, 'name': 'Test'})))
        stack.enter_context(patch.object(t, '_enqueue_audio', side_effect=lambda data, *args, **_kw: captured.append(data.copy())))
        stack.enter_context(patch.object(buyedektir, '_vad_is_speech', side_effect=lambda vad, data, rate: data[0] >= 100))
        stack.enter_context(patch.object(buyedektir.socketio, 'emit'))
        t._capture_audio(0, 888)
    check(len(captured) == 1, f'konuşma tek parça olmalı: {len(captured)}')
    if captured:
        check(captured[0][::480].tolist() == [7, 8, 9, 10, 11, 12, 100, 101, 102, 20, 21, 22],
              f'konuşma başlangıcı kayıp veya eski sessizlik sınırsız: {captured[0][::480].tolist()}')


def test_clear_capture_generation():
    from unittest.mock import patch
    t = buyedektir.transcriber
    with patch.object(t, 'audio_queue', _queue_mod.Queue()), \
            patch.object(t, '_session_id', 333), \
            patch.object(t, '_result_generation', 12):
        t._enqueue_audio('eski ses', 333, 11)
        t._enqueue_audio('eski oturum', 332, 12)
        check(t.audio_queue.empty(), 'eski ses sıfırlanmış kuyruğa eklendi')
        t._enqueue_audio('yeni ses', 333, 12)
        check(t.audio_queue.get_nowait() == 'yeni ses', 'güncel ses kayboldu')
        with patch.object(t, 'current_model') as model:
            t._transcribe_partial(buyedektir.np.zeros(480), 333, t._utterance_seq, 11)
            check(not model.transcribe.called, 'eski önizleme modele gönderildi')


def test_translation_backlog():
    t = buyedektir.transcriber
    saved_sess = t._session_id
    saved_generation = t._result_generation
    saved_latest = t._latest_translate_submit_id
    saved_tr = t.translator.translate
    saved_emit = buyedektir.socketio.emit
    saved_records = list(t.transcriptions)
    t._session_id = 1
    t._result_generation = 7
    t._latest_translate_submit_id = 100
    translated = []
    emitted = []
    t.translator.translate = lambda text, *a, **k: (translated.append(text), 'x')[1]
    buyedektir.socketio.emit = lambda event, payload=None, **_kw: emitted.append((event, payload))
    t.transcriptions.clear()
    t.transcriptions.extend([{'id': 95, 'text': 'a'}, {'id': 100, 'text': 'b'}])
    try:
        request_snapshot = {
            'provider': 'openai_reseller', 'enabled': True, 'source_lang': 'TR',
            'target_lang': 'EN', 'deepl_api_key': None, 'openai': {},
        }
        t._translate_async(90, 'eski-90', request_snapshot, session_id=1, result_generation=7)
        t._translate_async(94, 'eski-94', request_snapshot, session_id=1, result_generation=7)
        t._translate_async(95, 'guncel-95', request_snapshot, session_id=1, result_generation=7)
        t._translate_async(100, 'guncel-100', request_snapshot, session_id=1, result_generation=7)
        t._translate_async(100, 'eski-oturum', request_snapshot, session_id=999, result_generation=7)
        t._translate_async(100, 'eski-nesil', request_snapshot, session_id=1, result_generation=6)
        check(translated == ['guncel-95', 'guncel-100'],
              f"backlog atlama yanlis: {translated} (beklenen ['guncel-95','guncel-100'])")
        translation_events = [payload for event, payload in emitted
                              if event == 'transcription_translation']
        check([event.get('id') for event in translation_events] == [95, 100],
              f"ceviri socket olayi eksik/tekrarli: {translation_events}")
        check([record.get('translation') for record in t.transcriptions] == ['x', 'x'],
              f"bellek ceviri guncellemesi yanlis: {list(t.transcriptions)}")
        check(all(record.get('translation_status') == 'done' for record in t.transcriptions),
              'tamamlanan çevirilerin durumu kaydedilmedi')
        t.transcriptions.append({'id': 90, 'text': 'eski'})
        t._translate_async(90, 'eski', request_snapshot, session_id=1, result_generation=7)
        check(t.transcriptions[-1]['translation_status'] == 'skipped', 'atlanmış çeviri görünür değil')
        provider_calls = []
        t.translator.translate = lambda *args, **kwargs: (provider_calls.append(args), None)[1]
        # Terminal 'done' kayıt aynı revision için yeniden çevrilip 'failed'a dönmemeli.
        done_record = t.transcriptions[1]
        t._translate_async(100, 'hata', request_snapshot, session_id=1, result_generation=7)
        check(done_record['translation_status'] == 'done' and done_record.get('translation') == 'x',
              f"tamamlanmış çeviri sonradan bozuldu: {done_record}")
        check(not provider_calls, 'tamamlanmış kayıt için sağlayıcı yeniden çağrıldı')
        # Başarısız sağlayıcı: ayrı, henüz bekleyen yeni kayıt kullanılır.
        failing = {'id': 101, 'text': 'c', 'revision': 0, 'translation_status': 'pending'}
        t.transcriptions.append(failing)
        t._translate_async(101, 'hata', request_snapshot, session_id=1, result_generation=7)
        check(len(provider_calls) == 1, f'bekleyen kayıt sağlayıcıya gitmedi: {provider_calls}')
        check(failing['translation_status'] == 'failed', 'başarısız çeviri bekliyor görünüyor')
        # Eski oturum: terminal olmayan kaydı da değiştirememeli (oturum korumasını sına).
        waiting = {'id': 102, 'text': 'd', 'revision': 0, 'translation_status': 'pending'}
        t.transcriptions.append(waiting)
        before = (len(emitted), failing['translation_status'], waiting['translation_status'])
        t._set_translation_status(101, 'pending', 999, 7)
        t._set_translation_status(102, 'translating', 999, 7)
        t._set_translation_status(102, 'translating', 1, 6)
        check((len(emitted), failing['translation_status'], waiting['translation_status']) == before,
              f'eski oturum çeviri durumunu değiştirdi: {before} -> '
              f"{(len(emitted), failing['translation_status'], waiting['translation_status'])}")
        # Kontrol: güncel oturum aynı bekleyen kaydı gerçekten ilerletebiliyor.
        check(t._set_translation_status(102, 'translating', 1, 7) is True
              and waiting['translation_status'] == 'translating',
              'güncel oturum bekleyen çeviri durumunu ilerletemedi')
    finally:
        t._session_id = saved_sess
        t._result_generation = saved_generation
        t._latest_translate_submit_id = saved_latest
        t.translator.translate = saved_tr
        buyedektir.socketio.emit = saved_emit
        t.transcriptions.clear()
        t.transcriptions.extend(saved_records)


# ── 7. Resample tasma kirpmasi (int16 sarma onleme) ────────────────
def test_resample_clip():
    np = buyedektir.np
    # Tama yakin, tek keskin gecisli adim -> FIR filtresi Gibbs tasmasi uretir.
    sig = np.concatenate([np.full(2205, 32000), np.full(2205, -32000)]).astype(np.int16)
    fl = buyedektir.signal.resample_poly(sig, 160, 441,
                                         window=buyedektir._resample_filter(160, 441))
    check(np.max(np.abs(fl)) > 32767, "test girdisi tasma uretmedi (test gecersiz)")
    out = buyedektir._resample_int16(sig, 44100, 16000)
    check(out.min() >= -32768 and out.max() <= 32767,
          f"resample ciktisi int16 araligini asti: min={out.min()} max={out.max()}")
    over = fl > 32767
    check(bool(np.all(out[over] == 32767)),
          "tasan ornekler 32767'ye kirpilmadi (sarma riski)")


# ── 7b. Akis resampler'i: chunk sinirinda FIR transient'i yok ──────────
def test_stream_resampler_continuity():
    """B-BE-009: StreamResampler parcalara bolunmus girisi, tek parca
    _resample_int16 ciktisiyla BIT-BIREBIR uretmeli. Eski davranis chunk
    basina sifirdan resample edip sinirlarda periyodik tikirti birakiyordu
    (faz hizasi down kati olmayan oranlarda ayrica uzunluk sapmasi)."""
    np = buyedektir.np
    rng = np.random.RandomState(0)
    for src in (48000, 44100, 22050):
        dst = 16000
        chunk = int(src * 0.03)
        t = np.arange(int(src * 0.3)) / src
        sig = (np.sin(2 * np.pi * 440 * t) * 12000
               + rng.randn(len(t)) * 300).astype(np.int16)
        ref = buyedektir._resample_int16(sig, src, dst)
        sr = buyedektir.StreamResampler(src, dst)
        got = np.concatenate([
            sr.process(sig[i:i + chunk]) for i in range(0, len(sig), chunk)])
        n = min(len(ref), len(got))
        check(n > 0, f"{src}: stream resampler hic cikti uretmedi")
        check(int(np.abs(ref[:n].astype(np.int64)
                     - got[:n].astype(np.int64)).max()) == 0,
              f"{src}: stream resampler one-shot ciktidan sapti")
        # Kuyruk tamponda kalir: kayip en fazla carry girdisinin ciktisi kadar.
        check(0 <= len(ref) - len(got) <= sr.tail_out,
              f"{src}: beklenmeyen cikti kaybi {len(ref) - len(got)}")

    # Faz birikimi: carry+down dolmadan cikti verilmez (100 < 441+441).
    sr = buyedektir.StreamResampler(22050, 16000)
    first = sr.process(np.ones(100, dtype=np.int16))
    second = sr.process(np.ones(1323, dtype=np.int16))
    check(len(first) == 0, "kisa ilk chunk'ta erken cikti uretildi")
    check(len(second) > 0, "kisa chunk sonrasi resampler cikti uretmedi")

    # Esit oran: kopya, durum tutmaz.
    sr_eq = buyedektir.StreamResampler(16000, 16000)
    out_eq = sr_eq.process(np.ones(480, dtype=np.int16))
    check(len(out_eq) == 480, "esit oran resampler ciktiyi degistirdi")
    check(len(sr_eq.process(np.zeros(0, dtype=np.int16))) == 0,
          "bos giris resampler'i bozdu")

    # reset(): hata sonrasi kirik veriyle devam etmesin.
    sr.reset()
    check(len(sr.inbuf) == 0 and int(sr.hist.sum()) == 0,
          "reset() resampler durumunu temizlemedi")


# ── 8. Kismi onizleme snapshot kirpmasi (O(n^2) tampon buyumesi onlemi) ──
def test_partial_snapshot_cap():
    t = buyedektir.transcriber
    np = buyedektir.np
    chunk_seconds = 0.03  # gercek CHUNK_DURATION_MS (30ms) ile ayni

    # 60sn'lik tampon (2000 chunk) simule et; her chunk'i indeksiyle isaretle.
    buf = [np.full(10, i, dtype=np.int16) for i in range(2000)]
    snap = t._partial_snapshot(buf, chunk_seconds)
    expected_chunks = int(t.PARTIAL_SNAPSHOT_S / chunk_seconds)
    check(len(snap) == expected_chunks * 10,
          f"snapshot uzunlugu={len(snap)} (beklenen {expected_chunks * 10}, "
          f"PARTIAL_SNAPSHOT_S={t.PARTIAL_SNAPSHOT_S})")
    check(int(snap[-1]) == 1999, f"snapshot son ornegi yanlis: {snap[-1]} (beklenen 1999)")
    check(int(snap[0]) == 2000 - expected_chunks,
          f"snapshot ilk ornegi yanlis: {snap[0]} (beklenen {2000 - expected_chunks})")

    # Tampon PARTIAL_SNAPSHOT_S'den KISAYSA tumu donmeli (mevcut davranis korunur)
    short_buf = buf[:5]
    short_snap = t._partial_snapshot(short_buf, chunk_seconds)
    check(len(short_snap) == 50, f"kisa tampon tumuyle donmedi: {len(short_snap)} (beklenen 50)")

    # chunk_seconds=0 (native rate okunamadi vb.) tumunu donsun, ZeroDivisionError atmasin
    zero_snap = t._partial_snapshot(short_buf, 0)
    check(len(zero_snap) == 50, f"chunk_seconds=0 fallback yanlis: {len(zero_snap)} (beklenen 50)")


# ── 8b. Akilli bolme: MAX_UTTERANCE_S kesimini en sessiz noktaya kaydir ──
def test_quiet_split_index():
    """MAX_UTTERANCE_S zorunlu bolmesi kelimeyi ortadan kesmesin: son
    SPLIT_SEARCH_S penceresindeki en dusuk enerjili chunk sinirindan bolunur.
    Bu test _find_quiet_split_index'i sentetik tamponla dogrular (model/ses yok)."""
    t = buyedektir.transcriber
    np = buyedektir.np
    chunk_seconds = 0.03

    # 850 chunk (~25.5sn) gurultulu tampon; SON pencerede (son ~50 chunk) tek bir
    # SESSIZ chunk yerlestir. Bolme TAM o sessiz chunk'ta olmali.
    n = 850
    buf = [np.full(10, 8000, dtype=np.int16) for _ in range(n)]
    tail_chunks = int(t.SPLIT_SEARCH_S / chunk_seconds)  # ~50
    quiet_at = n - 10  # pencere icinde, sona yakin ama son degil
    buf[quiet_at] = np.zeros(10, dtype=np.int16)  # en sessiz chunk

    idx = t._find_quiet_split_index(buf, chunk_seconds)
    check(idx == quiet_at, f"bolme sessiz chunk'ta degil: idx={idx} (beklenen {quiet_at})")
    # Bolunen kuyruk pencereden kisa olmali, gonderilen kisim buyuk olmali
    check(idx >= n - tail_chunks, f"bolme pencere disinda: idx={idx}, pencere basi={n - tail_chunks}")
    check(idx >= 1, "bolme en az 1 chunk gondermeli (bos segment olmamali)")

    # Sessiz nokta YOKSA (hepsi ayni enerji) pencere basindaki ilk chunk secilir,
    # yine de tum tamponu gondermez (kelime-ortasi kesimden iyi, deterministik).
    buf_flat = [np.full(10, 8000, dtype=np.int16) for _ in range(n)]
    idx_flat = t._find_quiet_split_index(buf_flat, chunk_seconds)
    check(idx_flat == n - tail_chunks,
          f"duz-enerji bolmesi pencere basinda degil: idx={idx_flat} (beklenen {n - tail_chunks})")

    # Cok kisa tampon / chunk_seconds=0: tum tamponu gonder (len doner, eski davranis)
    check(t._find_quiet_split_index([], chunk_seconds) == 0, "bos tampon 0 donmedi")
    short = [np.zeros(10, dtype=np.int16) for _ in range(3)]
    check(t._find_quiet_split_index(short, 0) == 3, "chunk_seconds=0 fallback yanlis (tumu gonderilmeli)")


# ── Sahte PyAudio: _capture_audio'yu GERCEK thread'inde, gercek donanim ────
# olmadan calistirmak icin. read() gercek zamanli (time.sleep) hiz keser ki
# _capture_audio dongusu gercek mikrofon gibi ilerlesin.
class _FakeStream:
    def __init__(self, frames_per_buffer, channels):
        self.frames_per_buffer = frames_per_buffer
        self.channels = channels

    def read(self, n, exception_on_overflow=False):
        time.sleep(n / 16000.0)
        arr = buyedektir.np.random.randint(-20000, 20000, size=n * self.channels, dtype='int16')
        return arr.tobytes()

    def stop_stream(self):
        pass

    def close(self):
        pass


class _FakePyAudio:
    def __init__(self, *a, **k):
        pass

    def get_host_api_info_by_type(self, *a, **k):
        raise RuntimeError('test ortaminda WASAPI yok')

    def get_device_info_by_index(self, idx):
        return {'maxInputChannels': 1, 'defaultSampleRate': 16000,
                'name': 'FakeDevice', 'isLoopbackDevice': False}

    def open(self, format=None, channels=1, rate=16000, input=True,
              input_device_index=None, frames_per_buffer=480):
        return _FakeStream(frames_per_buffer, channels)

    def terminate(self):
        pass


def _run_fake_capture(t, run_seconds, setup_fn):
    """_capture_audio'yu sahte PyAudio ile ayri thread'de calistirir, run_seconds
    sonra durdurur ve join eder. setup_fn(t) capture baslamadan once cagrilir
    (orn. ptt_active=True veya vad.is_speech sahtelemesi icin). Kuyrukta biriken
    segmentleri (numpy array listesi) dondurur. Tum degistirilen singleton
    durumunu finally'de geri yukler; logger gurultusunu (binlerce flush satiri
    olabilir) INFO altina cekip test ciktisini kirletmez."""
    saved = {
        'pyaudio': buyedektir.pyaudio.PyAudio,
        'vad_is_speech': t.vad.is_speech,
        'queue': t.audio_queue,
        'session_id': t._session_id,
        'is_running': t.is_running,
        'partial_enabled': t.partial_enabled,
        'ptt_active': t.ptt_active,
        'log_level': buyedektir.logger.level,
    }
    buyedektir.pyaudio.PyAudio = _FakePyAudio
    t.audio_queue = _queue_mod.Queue(maxsize=500)
    t.partial_enabled = False
    t._session_id = 777777
    t.is_running = True
    buyedektir.logger.setLevel(logging.ERROR)
    setup_fn(t)
    try:
        th = threading.Thread(target=t._capture_audio, args=(0, 777777), daemon=True)
        th.start()
        time.sleep(run_seconds)
        t.is_running = False
        t.ptt_active = False
        th.join(timeout=3)
        still_alive = th.is_alive()
        segments = []
        while not t.audio_queue.empty():
            segments.append(t.audio_queue.get_nowait())
        return segments, still_alive
    finally:
        buyedektir.pyaudio.PyAudio = saved['pyaudio']
        t.vad.is_speech = saved['vad_is_speech']
        t.audio_queue = saved['queue']
        t._session_id = saved['session_id']
        t.is_running = saved['is_running']
        t.partial_enabled = saved['partial_enabled']
        t.ptt_active = saved['ptt_active']
        buyedektir.logger.setLevel(saved['log_level'])


# ── 9. MAX_UTTERANCE_S zorlamasi (kesintisiz konusma/muzik) ───────────────
def test_max_utterance_forced_flush():
    """buyedektir.log'da kayitli GERCEK cokmenin regresyon testi: kesintisiz
    seste (VAD hic sessizlik gormez) audio_buffer ~20dk'ya buyumus, kismi
    transkripsiyon 'Unable to allocate 29.0 GiB' hatasi vermisti. VAD'i hep
    'konusma var' donecek sekilde sahteleyip MAX_UTTERANCE_S asilinca segment
    zorla bolunuyor mu dogrular."""
    t = buyedektir.transcriber
    saved_max_utt = t.MAX_UTTERANCE_S
    saved_seq = t._utterance_seq

    def setup(t):
        t.vad.is_speech = lambda *a, **k: True  # SUREKLI konusma
        t.MAX_UTTERANCE_S = 0.15                # hizli test icin kucuk esik

    try:
        segments, still_alive = _run_fake_capture(t, run_seconds=1.0, setup_fn=setup)
        check(not still_alive, 'capture thread zamaninda durdu')
        check(len(segments) >= 3,
              f'MAX_UTTERANCE_S zorlamasi coklu segment uretti (n={len(segments)}, beklenen >=3)')
        max_seconds = max((len(s) / 16000.0 for s in segments), default=0.0)
        check(max_seconds <= t.MAX_UTTERANCE_S * 2,
              f'segment suresi sinirsiz BUYUMEDI (max={max_seconds:.3f}sn, '
              f'sinir={t.MAX_UTTERANCE_S}sn) — cokme senaryosu regresyonu')
        check(t._utterance_seq > saved_seq + 2,
              f'_utterance_seq coklu kez artti ({saved_seq} -> {t._utterance_seq})')
    finally:
        t.MAX_UTTERANCE_S = saved_max_utt
        t._utterance_seq = saved_seq


# ── 10. MAX_PTT_S zorlamasi (tus birakma olayi kacirilirsa) ───────────────
def test_max_ptt_forced_flush():
    """PTT (Ctrl basili tutma) suresiz birikmesin: tus birakma olayi
    kacirilirsa (pencere blur/OS event kaybi) ptt_buffer MAX_PTT_S'te
    zorla bosaltilmali. ptt_active=True baslangictan itibaren sabit tutulur
    (gercek birakma olayi simule edilmez); bu, senaryoyu en kotu durumda test eder."""
    t = buyedektir.transcriber
    saved_max_ptt = t.MAX_PTT_S

    def setup(t):
        t.MAX_PTT_S = 0.15
        t.ptt_active = True  # capture basladiginda tus zaten basili

    try:
        segments, still_alive = _run_fake_capture(t, run_seconds=1.0, setup_fn=setup)
        check(not still_alive, 'capture thread zamaninda durdu (ptt)')
        check(len(segments) >= 3,
              f'MAX_PTT_S zorlamasi coklu segment uretti (n={len(segments)}, beklenen >=3)')
        max_seconds = max((len(s) / 16000.0 for s in segments), default=0.0)
        check(max_seconds <= t.MAX_PTT_S * 2,
              f'ptt segment suresi sinirsiz BUYUMEDI (max={max_seconds:.3f}sn, sinir={t.MAX_PTT_S}sn)')
    finally:
        t.MAX_PTT_S = saved_max_ptt


def test_api_token_and_model_load_lock():
    # Dis bir web sayfasinin token'siz form POST'u durum degistirememeli.
    raw_client = buyedektir.app.test_client()
    denied = raw_client.post('/api/clear')
    check(denied.status_code == 403, f"token'siz POST reddedilmedi: {denied.status_code}")
    denied_get = raw_client.get('/api/transcriptions')
    check(denied_get.status_code == 403,
          f"token'siz transkript GET reddedilmedi: {denied_get.status_code}")
    allowed = make_client().post('/api/clear')
    check(allowed.status_code == 200, f"token'li POST gecmedi: {allowed.status_code}")
    # DNS rebinding: yabanci Host ile ana sayfa (token tasiyabilir) ve API kapali.
    rebound = raw_client.get('/', headers={'Host': 'evil.example:5000'})
    check(rebound.status_code == 421, f'yabanci Host ana sayfayi okudu: {rebound.status_code}')
    rebound_api = make_client().get('/api/transcriptions', headers={'Host': 'evil.example'})
    check(rebound_api.status_code == 421, f'yabanci Host API okudu: {rebound_api.status_code}')
    for local_host in ('127.0.0.1:5000', 'localhost', '[::1]:5000'):
        local = make_client().get('/api/settings', headers={'Host': local_host})
        check(local.status_code == 200, f'yerel Host reddedildi: {local_host} {local.status_code}')
    settings_response = make_client().get('/api/settings')
    check(settings_response.status_code == 200, 'tokenli GET /api/settings gecmedi')
    check('silence_duration' in (settings_response.get_json().get('settings') or {}),
          'GET /api/settings runtime snapshot dondurmedi')
    from unittest.mock import patch
    with patch.object(buyedektir.transcriber.diarizer, 'hf_token', 'synthetic-private-token'), \
            patch.object(buyedektir.transcriber.diarizer, 'speaker_names', {'private-id': 'synthetic-private-name'}):
        health = raw_client.get('/healthz')
    check(health.status_code == 200, 'tokensiz /healthz proses gozlemine kapali')
    health_data = health.get_json()
    check(set(health_data) == {
        'ok', 'model_loaded', 'capture_running', 'executors_alive', 'last_error', 'speaker'
    }, f'healthz gizli/fazla alan dondurdu: {set(health_data)}')
    speaker = health_data.get('speaker', {})
    check(set(speaker) == {'status', 'reason', 'inference'}, 'healthz konusmaci yapisi fazla alan tasiyor')
    check(speaker.get('status') in {'disabled', 'missing_token', 'loading', 'ready', 'error'},
          'healthz konusmaci durumu sabit kod degil')
    check(speaker.get('reason') in {None, 'token_required', 'dependency_unavailable',
          'model_access_denied', 'model_load_failed', 'pipeline_unavailable'},
          'healthz konusmaci nedeni sabit kod degil')
    metrics = speaker.get('inference', {})
    check(set(metrics) == {'completed', 'unknown', 'failed', 'total_ms', 'last_ms'},
          'healthz konusmaci olcumleri fazla alan tasiyor')
    import math
    check(all((value is None and key == 'last_ms') or
              (type(value) in (int, float) and math.isfinite(value) and value >= 0)
              for key, value in metrics.items()), 'healthz konusmaci olcumleri sayisal degil')
    serialized_speaker = json.dumps(speaker)
    check(all(secret not in serialized_speaker for secret in
          ('synthetic-private-token', 'synthetic-private-name', 'private-id')),
          'healthz konusmaci tanisi ozel veri tasiyor')
    with buyedektir._health_error_lock:
        previous_health_error = buyedektir._last_health_error
    try:
        buyedektir._record_health_error('synthetic test: gizli ayrinti')
        error = raw_client.get('/healthz').get_json()['last_error']
        check(error['code'] == 'synthetictestgizliayrinti',
              f'health hata kodu temizlenmedi: {error}')
        check(set(error) == {'code', 'at'}, f'health hata yapisi gereksiz alan tasiyor: {error}')
    finally:
        with buyedektir._health_error_lock:
            buyedektir._last_health_error = previous_health_error

    # Cift model yukleme ayni anda iki constructor/VRAM tahsisi baslatmamali.
    t = buyedektir.transcriber
    original = t._load_model_unlocked
    entered = threading.Event()
    release = threading.Event()

    def blocked_loader(*_args, **_kwargs):
        entered.set()
        release.wait(timeout=2)
        return {'success': True}

    t._load_model_unlocked = blocked_loader
    first = {}
    worker = threading.Thread(
        target=lambda: first.update(t.load_model('tiny')),
        daemon=True,
    )
    try:
        worker.start()
        check(entered.wait(timeout=1), 'ilk model yukleme kilide girmedi')
        second = t.load_model('base')
        check(second.get('success') is False,
              f'eszamanli ikinci model yukleme reddedilmedi: {second}')
    finally:
        release.set()
        worker.join(timeout=2)
        t._load_model_unlocked = original


def test_ai_request_rate_limit():
    slots = []
    with buyedektir.app.app_context():
        try:
            first, error = buyedektir._begin_ai_request('answer', 'merhaba', 'req-1', '42')
            check(first is not None and error is None, 'ilk AI slotu alinamadi')
            slots.append(first)
            duplicate, duplicate_error = buyedektir._begin_ai_request(
                'answer', 'merhaba', 'req-2', '42'
            )
            check(duplicate is None and duplicate_error[1] == 409,
                  'ayni transkriptin ikinci aktif AI istegi reddedilmedi')
            second, error = buyedektir._begin_ai_request('answer', 'diger', 'req-3', '43')
            check(second is not None and error is None, 'ikinci kuresel AI slotu alinamadi')
            slots.append(second)
            overflow, overflow_error = buyedektir._begin_ai_request(
                'answer', 'ucuncu', 'req-4', '44'
            )
            check(overflow is None and overflow_error[1] == 429,
                  'kuresel AI in-flight ust siniri uygulanmadi')
        finally:
            for slot in slots:
                buyedektir._finish_ai_request(slot)


def test_ai_chat_validation_and_identity():
    from unittest.mock import patch
    client = make_client()
    for question in (None, [], {}, 7, True, '', '   '):
        response = client.post('/api/ai_chat', json={'action': 'question', 'question': question})
        check(response.status_code == 400, f'ai_chat gecersiz soru reddedilmedi: {question!r}')
    check(client.post('/api/ai_chat', json={'action': []}).status_code == 400,
          'ai_chat gecersiz action reddedilmedi')
    responder = buyedektir.transcriber.openai_responder
    identities = []
    original_begin = buyedektir._begin_ai_request

    def capture_identity(kind, text, request_id=''):
        identities.append(text)
        return original_begin(kind, text, request_id)

    with patch.object(responder, 'api_key', 'test-only'), \
            patch.object(responder, 'answer_question', return_value={'response': 'Yanıt'}) as answer, \
            patch.object(buyedektir.transcriber, 'get_transcriptions_snapshot',
                         return_value=[{'text': 'Toplantı yarın.'}]), \
            patch.object(buyedektir, '_begin_ai_request', side_effect=capture_identity):
        for question in ('Ne zaman?', 'Nerede?', 'x' * 1100):
            response = client.post('/api/ai_chat', json={'action': 'question', 'question': question})
            check(response.status_code == 200 and response.json['success'], 'ai_chat gecerli soru basarisiz')
        check(identities[0] != identities[1], 'farkli sorular ayni istek saniliyor')
        check(answer.call_args.args[0].endswith('x' * 1000), 'uzun soru sinirlanmadi')
        check(not buyedektir._ai_active_keys, 'ai_chat slotu serbest birakilmadi')


def test_transkribe_helpers():
    import transkribe

    check(transkribe.remove_overlap(['Merhaba dünya'], '... dünya yeniden') == 'yeniden',
          'remove_overlap noktalama tokenini filtrelemedi')
    check(transkribe.remove_overlap(['Bugün hava güzel'], 'güzel gerçekten') == 'gerçekten',
          'remove_overlap belirgin tek kelimelik ortusmeyi kaldirmadi')
    check(transkribe.remove_overlap(['I am ready'], 'I agree') == 'I agree',
          'remove_overlap tek harfli dogal baslangici yanlis sildi')

    with tempfile.TemporaryDirectory() as tmp_dir:
        model_root = os.path.join(tmp_dir, 'models--Test--faster-whisper-demo', 'snapshots')
        older = os.path.join(model_root, 'older')
        newer = os.path.join(model_root, 'newer')
        os.makedirs(older)
        os.makedirs(newer)
        for folder in (older, newer):
            with open(os.path.join(folder, 'model.bin'), 'wb') as stream:
                stream.write(b'x')
        os.utime(older, (1000, 1000))
        os.utime(newer, (2000, 2000))
        saved_models_dir = transkribe.MODELS_DIR
        transkribe.MODELS_DIR = tmp_dir
        try:
            models = transkribe.find_models()
            check(list(models.values()) == [newer],
                  f'find_models en yeni snapshoti secmedi: {models}')
        finally:
            transkribe.MODELS_DIR = saved_models_dir

    history = make_client().get('/api/transcriptions').get_json()
    check(history.get('instance_id') == buyedektir.INSTANCE_ID,
          f"transkript endpoint instance kimligi vermedi: {history.keys()}")


def test_capture_open_after_stop_is_stale():
    """Cihaz open'i Stop'tan sonra donerse capture_started yaymamali."""
    t = buyedektir.transcriber
    entered = threading.Event()
    release = threading.Event()
    emitted = []

    class FakeStream:
        def is_active(self): return True
        def stop_stream(self): pass
        def close(self): pass

    class FakePyAudio:
        def get_device_info_by_index(self, _index):
            return {'maxInputChannels': 1, 'defaultSampleRate': 16000, 'name': 'Sahte'}

        def open(self, **_kwargs):
            entered.set()
            release.wait(timeout=2)
            return FakeStream()

        def terminate(self): pass

    saved_py_audio = buyedektir.pyaudio.PyAudio
    saved_emit = buyedektir.socketio.emit
    saved_session = t._session_id
    saved_running = t.is_running
    saved_active_stream = t._active_audio_stream
    saved_active_p = t._active_audio_p
    try:
        buyedektir.pyaudio.PyAudio = FakePyAudio
        buyedektir.socketio.emit = lambda event, payload=None, **_kw: emitted.append(event)
        with t._lifecycle_lock:
            t._session_id = saved_session + 100
            session_id = t._session_id
            t.is_running = True
            t._active_audio_stream = None
            t._active_audio_p = None
        worker = threading.Thread(target=t._capture_audio, args=(0, session_id), daemon=True)
        worker.start()
        check(entered.wait(timeout=1), 'sahte ses cihazi open asamasina gelmedi')
        with t._lifecycle_lock:
            t.is_running = False
        release.set()
        worker.join(timeout=2)
        check(not worker.is_alive(), 'stale capture thread kapanmadi')
        check('capture_started' not in emitted,
              f'Stop sonrasi capture_started yayildi: {emitted}')
    finally:
        release.set()
        buyedektir.pyaudio.PyAudio = saved_py_audio
        buyedektir.socketio.emit = saved_emit
        with t._lifecycle_lock:
            t._session_id = saved_session
            t.is_running = saved_running
            t._active_audio_stream = saved_active_stream
            t._active_audio_p = saved_active_p


def test_watchdog_ignores_slow_device_open():
    """Cihaz acilisi CAPTURE_STALL_S'den uzun surerse watchdog stall ilan etmemeli."""
    t = buyedektir.WhisperWebTranscriber.__new__(buyedektir.WhisperWebTranscriber)
    t._lifecycle_lock = threading.Lock()
    t.translate_executor = None
    t._session_id = 1
    t.is_running = True
    t._capture_stalled = False
    t._stop_in_progress = False
    t.CAPTURE_STALL_S = 0.1
    t._last_capture_read = time.monotonic() - 60  # acilis cok uzun surdu
    t.transcriptions = []
    handshake = {'event': threading.Event(), 'error': None}
    th = threading.Thread(target=t._capture_watchdog, args=(1, 'dev0'),
                          kwargs={'handshake': handshake}, daemon=True)
    th.start()
    time.sleep(1.2)
    check(not t._capture_stalled, 'acilis surerken watchdog stall ilan etti')
    t.is_running = False
    th.join(timeout=2)
    check(not th.is_alive(), 'watchdog kapanmadi')


def test_ai_config_tests_connection_once():
    responder = buyedektir.transcriber.openai_responder
    saved_set = responder.set_api_key
    saved_test = responder.test_connection
    calls = []
    try:
        responder.set_api_key = lambda key: (calls.append(key), True)[1]
        responder.test_connection = lambda: (_ for _ in ()).throw(
            AssertionError('test_connection ikinci kez cagrildi')
        )
        response = make_client().post(
            '/api/ai_response_config', json={'openai_key': 'test-key'}
        ).get_json()
        check(response.get('success') is True, f'AI config endpoint basarisiz: {response}')
        check(calls == ['test-key'], f'AI config set_api_key sayisi yanlis: {calls}')
    finally:
        responder.set_api_key = saved_set
        responder.test_connection = saved_test


def test_openai_compatible_reseller_config():
    normalize = buyedektir._normalize_openai_chat_url
    check(
        normalize('https://api.shuaiapi.com/')
        == 'https://api.shuaiapi.com/v1/chat/completions',
        'reseller kok URL chat completions adresine donusmedi',
    )
    check(
        normalize('https://api.shuaiapi.com/v1')
        == 'https://api.shuaiapi.com/v1/chat/completions',
        'reseller /v1 URL yanlis donustu',
    )
    check(
        normalize('https://user:secret@api.shuaiapi.com/')
        == buyedektir._DEFAULT_OPENAI_CHAT_URL,
        'URL icindeki kimlik bilgisi reddedilmedi',
    )

    names = ('OPENAI_BASE_URL', 'OPENAI_MODEL', 'OPENAI_RESPONSE_MODEL')
    saved = {name: os.environ.get(name) for name in names}
    try:
        os.environ['OPENAI_BASE_URL'] = 'https://oai.sb/'
        os.environ['OPENAI_MODEL'] = 'gpt-5.4'
        os.environ['OPENAI_RESPONSE_MODEL'] = 'gpt-5.4'
        responder = buyedektir.OpenAIResponder()
        check(responder.base_url == buyedektir._DEFAULT_OPENAI_CHAT_URL,
              f'ana AI resmi endpoint yerine gitti: {responder.base_url}')
        check(responder.reseller_base_url == 'https://oai.sb/v1/chat/completions',
              f'reseller ceviri endpointi yuklenmedi: {responder.reseller_base_url}')
        with responder._config_lock:
            responder.api_key = 'official-response-key'
        check(not responder.translation_is_configured('openai_reseller'),
              'reseller ceviri resmi cevap anahtarina geri dusmemeli')
        reseller_snapshot = responder.snapshot_translation_request('openai_reseller')
        check(reseller_snapshot.get('api_key') is None,
              'reseller snapshot resmi cevap anahtarini tasimamali')
        connection_urls = []
        original_post = buyedektir._http_session.post
        class ConnectionResponse:
            status_code = 200
            text = ''
        try:
            buyedektir._http_session.post = lambda url, **kwargs: (
                connection_urls.append(url) or ConnectionResponse()
            )
            check(responder.test_connection(), 'resmi ana AI baglanti testi basarisiz')
        finally:
            buyedektir._http_session.post = original_post
        check(connection_urls == [buyedektir._DEFAULT_OPENAI_CHAT_URL],
              f'ana AI baglanti testi resmi endpoint disina gitti: {connection_urls}')
        check(responder.model == 'gpt-5.4',
              f'reseller ceviri modeli yuklenmedi: {responder.model}')
        check(responder.response_model == 'gpt-5.4',
              f'reseller cevap modeli yuklenmedi: {responder.response_model}')
    finally:
        for name, value in saved.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value


def test_translation_provider_snapshot_is_immutable():
    """Kuyruktaki reseller isi, ayar resmi OpenAI'a gecse bile eski URL+anahtar
    ciftiyle gitmeli. Aksi halde resmi anahtar reseller sunucusuna sizabilir."""
    responder = buyedektir.OpenAIResponder()
    calls = []
    original_post = buyedektir._http_session.post

    class FakeResponse:
        status_code = 200
        text = ''

        @staticmethod
        def json():
            return {'choices': [{'message': {'content': 'hello'}}], 'usage': {}}

    def fake_post(url, headers=None, **_kwargs):
        calls.append((url, (headers or {}).get('Authorization')))
        return FakeResponse()

    try:
        with responder._config_lock:
            responder.reseller_base_url = 'https://reseller.invalid/v1/chat/completions'
            responder.api_key = 'response-key'
        responder.configure_translation('openai_reseller', 'reseller-key')
        queued = responder.snapshot_translation_request()
        responder.configure_translation('openai_official', 'official-key')
        buyedektir._http_session.post = fake_post

        result = responder.answer_question(
            'çevir', model_type='translation', translation_snapshot=queued,
        )
        check(result and result.get('response') == 'hello',
              f'snapshot ceviri sonucu beklenmedik: {result}')
        check(calls == [(
            'https://reseller.invalid/v1/chat/completions', 'Bearer reseller-key'
        )], f'kuyruk URL/anahtari ayar degisiminden etkilendi: {calls}')
    finally:
        buyedektir._http_session.post = original_post


def test_translation_settings_snapshot_is_atomic():
    translator = buyedektir.DeepLTranslator()
    translator.enabled = True
    translator.provider = 'deepl'
    translator.source_lang = 'TR'
    translator.target_lang = 'EN'
    translator.api_key = 'old-deepl-key'
    queued = translator.snapshot_request()
    captured = []
    original_post = buyedektir._http_session.post

    class FakeResponse:
        status_code = 200

        @staticmethod
        def json():
            return {'translations': [{'text': 'hello'}]}

    def fake_post(url, headers=None, data=None, **_kwargs):
        captured.append((url, headers, data))
        return FakeResponse()

    try:
        with translator._config_lock:
            translator.enabled = False
            translator.source_lang = 'JA'
            translator.target_lang = 'DE'
            translator.api_key = 'new-deepl-key'
        buyedektir._http_session.post = fake_post
        result = translator.translate('merhaba', request_snapshot=queued)
        check(result == 'hello', f'kuyruktaki enabled snapshot korunmadi: {result!r}')
        check(len(captured) == 1, f'DeepL snapshot istegi sayisi yanlis: {len(captured)}')
        if captured:
            _url, headers, data = captured[0]
            # Degisen anahtar kuyruktaki iste de guncellenir (eski/silinen
            # anahtarla istek gitmez); dil cifti snapshot'tan korunur.
            check(headers.get('Authorization') == 'DeepL-Auth-Key new-deepl-key',
                  f'DeepL kuyruk isi eski anahtari kullandi: {headers}')
            check(data.get('source_lang') == 'TR' and data.get('target_lang') == 'EN',
                  f'DeepL snapshot dil cifti degisti: {data}')
    finally:
        buyedektir._http_session.post = original_post


def test_speaker_reset_invalidates_inflight_result():
    """Reset'ten once baslayan yavas diarization profili sonradan diriltmemeli."""
    # identify_speaker torch'u tembel import eder; bu testin 1sn'lik yarisi model
    # kutuphanesinin ilk import suresini degil, pipeline yarisi davranisini olcer.
    __import__('torch')
    entered = threading.Event()
    release = threading.Event()

    class Turn:
        start = 0.0
        end = 2.0
        duration = 2.0

    class Diarization:
        @staticmethod
        def labels():
            return ['SPEAKER_00']

        @staticmethod
        def itertracks(yield_label=False):
            return iter([(Turn(), None, 'SPEAKER_00')])

    def slow_pipeline(_audio):
        entered.set()
        release.wait(timeout=2)
        return type('DiarizeOutput', (), {
            'speaker_diarization': Diarization(),
            'speaker_embeddings': buyedektir.np.array([[1., 0.]])
        })()

    with tempfile.TemporaryDirectory() as tmp_dir:
        diarizer = buyedektir.SpeakerDiarizer.__new__(buyedektir.SpeakerDiarizer)
        diarizer.enabled = True
        diarizer.is_ready = True
        diarizer.pipeline = slow_pipeline
        diarizer.speaker_names = {}
        diarizer.profile_file = os.path.join(tmp_dir, 'speaker_profiles.json')
        diarizer._profile_lock = threading.RLock()
        diarizer._profile_write_lock = threading.Lock()
        diarizer._profile_load_failed = False
        diarizer._profile_generation = 0
        diarizer._speaker_tracker = buyedektir.SessionSpeakerTracker()
        diarizer._inference_lock = threading.Lock()
        diarizer.hf_token = None
        result = []
        worker = threading.Thread(
            target=lambda: result.append(
                diarizer.identify_speaker(buyedektir.np.ones(32000, dtype=buyedektir.np.int16))
            ),
            daemon=True,
        )
        try:
            worker.start()
            check(entered.wait(timeout=3), 'diarization worker baslamadi')
            diarizer.reset()
            release.set()
            worker.join(timeout=2)
            check(result == [(None, None)], f'reset eski sonucu iptal etmedi: {result}')
            check(diarizer.speaker_names == {},
                  f'reset sonrasi profil yeniden olustu: {diarizer.speaker_names}')
            with open(diarizer.profile_file, encoding='utf-8') as profile_stream:
                profile = json.load(profile_stream)
            check(profile == {'names': {}},
                  'reset sonrasi bos profil korunmadi veya token alani yazildi')
        finally:
            release.set()
            worker.join(timeout=2)


def test_verified_report_regressions():
    """19/15 Eylul raporlarindan dogrulanan API ve dil regresyonlari."""
    client = make_client()
    transcriber = buyedektir.transcriber
    responder = transcriber.openai_responder

    unauth = buyedektir.socketio.test_client(buyedektir.app)
    check(not unauth.is_connected(), 'tokensiz Socket.IO baglantisi kabul edildi')
    auth = buyedektir.socketio.test_client(
        buyedektir.app, auth={'token': buyedektir.APP_TOKEN})
    check(auth.is_connected(), 'tokenli Socket.IO baglantisi reddedildi')
    auth.disconnect()

    check(transcriber._detect_script_lang('This is a long Latin sentence with Я') is None,
          'tek yabanci harf Latin metnin dilini ele gecirdi')
    check(transcriber._detect_script_lang('こんにちは世界', 'ja') == 'ja',
          'gercek Japonca script algilanmadi')

    old_translation = transcriber.translator.snapshot_request()
    with responder._config_lock:
        old_keys = dict(responder.translation_api_keys)
        old_resp_provider = responder.translation_provider
        old_resp_key = responder.translation_api_key
        old_resp_url = responder.translation_base_url
        responder.translation_api_keys['anthropic'] = 'keep-me'
    try:
        invalid = client.post('/api/translation_settings', json={
            'provider': 'anthropic', 'enabled': 'false',
            'sourceLang': 'TR', 'targetLang': ['JA']
        })
        check(invalid.status_code == 400, 'gecersiz ceviri ayari kabul edildi')
        valid = client.post('/api/translation_settings', json={
            'provider': 'anthropic', 'enabled': True,
            'sourceLang': 'TR', 'targetLang': 'JA'
        })
        check(valid.status_code == 200, 'gecerli ceviri ayari reddedildi')
        check(responder.translation_api_keys['anthropic'] == 'keep-me',
              'apiKey alani olmayan ayar mevcut Claude anahtarini sildi')
        # W-1: frontend nesnesi 'apiKey' alanini her kayitta tasir ('' olabilir);
        # bos deger kayitli anahtari silmemeli, dolu deger uygulanmali.
        client.post('/api/translation_settings', json={
            'provider': 'anthropic', 'enabled': True,
            'sourceLang': 'TR', 'targetLang': 'JA', 'apiKey': ''
        })
        check(responder.translation_api_keys['anthropic'] == 'keep-me',
              'bos apiKey kayitli Claude ceviri anahtarini sildi (W-1)')
        client.post('/api/translation_settings', json={
            'provider': 'anthropic', 'enabled': True,
            'sourceLang': 'TR', 'targetLang': 'JA', 'apiKey': 'new-key'
        })
        check(responder.translation_api_keys['anthropic'] == 'new-key',
              'dolu apiKey Claude ceviri anahtarina uygulanmadi')
        with responder._config_lock:
            responder.translation_api_keys['anthropic'] = 'keep-me'
        with transcriber.translator._config_lock:
            transcriber.translator.api_key = 'deepl-keep'
        client.post('/api/translation_settings', json={
            'provider': 'deepl', 'enabled': True,
            'sourceLang': 'TR', 'targetLang': 'EN', 'apiKey': ''
        })
        check(transcriber.translator.api_key == 'deepl-keep',
              'bos apiKey kayitli DeepL anahtarini sildi (W-1)')
        # W-1 kardes yuzeyi: /api/deepl_config 'api_key' alani yoksa anahtara
        # dokunmaz; bos alan bilincli silme olarak uygulanmaya devam eder.
        with responder._config_lock:
            responder.translation_api_keys['openai_reseller'] = 'reseller-keep'
        client.post('/api/deepl_config', json={'provider': 'openai_reseller'})
        check(responder.translation_api_keys['openai_reseller'] == 'reseller-keep',
              'api_key alani olmayan deepl_config reseller anahtarini sildi')
        client.post('/api/deepl_config', json={
            'provider': 'openai_reseller', 'api_key': ''
        })
        check(responder.translation_api_keys['openai_reseller'] is None,
              'bos api_key acik silme olarak uygulanmadi')
        status_payload = client.get('/api/status').get_json()
        check(status_payload['translation_key_available'].get('anthropic') is True,
              'backend ceviri anahtari varligi UI durumuna tasinmadi')
        check('session_id' in status_payload,
              '/api/status session_id alanini dusurdu (W-5)')
    finally:
        with transcriber.translator._config_lock:
            transcriber.translator.enabled = old_translation['enabled']
            transcriber.translator.provider = old_translation['provider']
            transcriber.translator.source_lang = old_translation['source_lang']
            transcriber.translator.target_lang = old_translation['target_lang']
            transcriber.translator.api_key = old_translation['deepl_api_key']
        with responder._config_lock:
            responder.translation_api_keys.clear()
            responder.translation_api_keys.update(old_keys)
            responder.translation_provider = old_resp_provider
            responder.translation_api_key = old_resp_key
            responder.translation_base_url = old_resp_url

    bad_text = client.post('/api/generate_ai_response', json={
        'text': 123, 'mode': 'answer', 'target_lang': 'ja'})
    bad_lang = client.post('/api/generate_ai_response', json={
        'text': 'Merhaba', 'mode': 'answer', 'target_lang': ['ja']})
    check(bad_text.status_code == 400 and not bad_text.get_json()['success'],
          'string olmayan AI metni kontrollu reddedilmedi')
    check(bad_lang.status_code == 400, 'string olmayan hedef dil kontrollu reddedilmedi')

    saved_answer = responder.answer_question
    saved_response_key = responder.api_key
    saved_context = transcriber.get_translation_context
    context_ids = []
    responder.api_key = 'test-key'
    responder.answer_question = lambda *_a, **_k: {'response': json.dumps({
        'translation': 'Hello', 'turkish': 'Merhaba', 'romanized': 'helo',
        'detected_lang': 'tr'
    })}
    transcriber.get_translation_context = lambda before_id: context_ids.append(before_id) or ''
    try:
        invalid_context = client.post('/api/generate_ai_response', json={
            'text': 'Merhaba', 'mode': 'translate_dual', 'target_lang': 'en',
            'transcript_id': 'gecersiz'
        })
        check(invalid_context.status_code == 200 and context_ids == [],
              'gecersiz transcript_id onceki kaydi baglama katti')
        numeric_context = client.post('/api/generate_ai_response', json={
            'text': 'Merhaba', 'mode': 'translate_dual', 'target_lang': 'en',
            'transcript_id': '42'
        })
        check(numeric_context.status_code == 200 and context_ids == [42],
              'sayisal string transcript_id kontrollu int olarak kullanilmadi')
    finally:
        responder.answer_question = saved_answer
        responder.api_key = saved_response_key
        transcriber.get_translation_context = saved_context

    with responder._config_lock:
        old_provider = responder.response_provider
        old_anthropic_key = responder.anthropic_api_key
        responder.response_provider = 'anthropic'
        responder.anthropic_api_key = 'claude-only'
    old_answer = responder.answer_question
    with transcriber._lifecycle_lock:
        old_records = list(transcriber.transcriptions)
        transcriber.transcriptions.clear()
        transcriber.transcriptions.append({
            'id': 999001, 'source': 'system', 'text': 'Hello there'
        })
    responder.answer_question = lambda *_a, **_k: {'response': 'Kısa özet'}
    try:
        chat = client.post('/api/ai_chat', json={'action': 'summary'}).get_json()
        check(chat.get('success') is True and chat.get('response') == 'Kısa özet',
              'Claude-only kullanicida ai_chat kapali kaldi')
    finally:
        responder.answer_question = old_answer
        with responder._config_lock:
            responder.response_provider = old_provider
            responder.anthropic_api_key = old_anthropic_key
        with transcriber._lifecycle_lock:
            transcriber.transcriptions.clear()
            transcriber.transcriptions.extend(old_records)

    old_running = transcriber.is_running
    old_ptt = transcriber.ptt_active
    old_sequences = dict(transcriber._ptt_sequences)
    old_retired = {
        source: buyedektir.deque(clients, maxlen=clients.maxlen)
        for source, clients in transcriber._ptt_retired_clients.items()
    }
    try:
        transcriber.is_running = True
        client.post('/api/ptt', json={
            'active': False, 'source': 'smoke', 'sequence': 2,
            'client': 'first-page'})
        stale = client.post('/api/ptt', json={
            'active': True, 'source': 'smoke', 'sequence': 1,
            'client': 'first-page'}).get_json()
        check(stale.get('stale') is True and transcriber.ptt_active is False,
              'gecikmis PTT start komutu stop sonrasinda uygulandi')
        reloaded = client.post('/api/ptt', json={
            'active': True, 'source': 'smoke', 'sequence': 1,
            'client': 'reloaded-page'}).get_json()
        check(reloaded.get('stale') is not True and transcriber.ptt_active is True,
              'sayfa yenilendikten sonra PTT komutu stale sayildi')
        old_stop = client.post('/api/ptt', json={
            'active': False, 'source': 'smoke', 'sequence': 3,
            'client': 'first-page'}).get_json()
        check(old_stop.get('stale') is True and transcriber.ptt_active is True,
              'eski sayfanin gec stop komutu yeni sayfanin PTT tutusunu kesti')
        old_start = client.post('/api/ptt', json={
            'active': True, 'source': 'smoke', 'sequence': 4,
            'client': 'first-page'}).get_json()
        check(old_start.get('stale') is True and transcriber.ptt_active is True,
              'emekli sayfanin gec start komutu PTT sahipligini geri aldi')
        client.post('/api/ptt', json={
            'active': False, 'source': 'smoke', 'sequence': 2,
            'client': 'reloaded-page'})
        check(transcriber.ptt_active is False,
              'yeni sayfanin stop komutu uygulanmadi')
    finally:
        transcriber.is_running = old_running
        transcriber.ptt_active = old_ptt
        transcriber._ptt_sequences = old_sequences
        transcriber._ptt_retired_clients = old_retired


def test_anthropic_provider_contract():
    """Claude secimi, ayrik anahtarlar ve Messages sozlesmesi agsiz dogrulanir."""
    responder = buyedektir.OpenAIResponder()
    check(responder.set_response_provider('anthropic'), 'Claude cevap saglayicisi secilemedi')
    check(not responder.set_response_provider('unknown'), 'gecersiz AI saglayicisi kabul edildi')
    check(responder.set_response_model('claude-sonnet-4-6'), 'Claude cevap modeli secilemedi')
    check(responder.set_model('claude-haiku-4-5-20251001'), 'Claude ceviri modeli secilemedi')
    with responder._config_lock:
        responder.anthropic_api_key = 'response-only-key'
        responder.api_key = 'openai-response-key'
    responder.configure_translation('anthropic', 'translation-only-key')
    queued = responder.snapshot_translation_request('anthropic')
    check(queued['api_key'] == 'translation-only-key', 'Claude ceviri anahtari snapshotta yok')
    check(responder.anthropic_api_key == 'response-only-key',
          'Claude ceviri anahtari cevap anahtarini ezdi')
    calls = []
    original_post = buyedektir._http_session.post
    class FakeResponse:
        status_code = 200
        text = ''
        @staticmethod
        def json():
            return {'content': [{'type': 'text', 'text': '{"ok":true}'}],
                    'usage': {'input_tokens': 10, 'output_tokens': 4}}
    def fake_post(url, **kwargs):
        calls.append((url, kwargs))
        return FakeResponse()
    try:
        buyedektir._http_session.post = fake_post
        answer = responder.answer_question('Merhaba', json_mode=True)
        translation = responder.answer_question(
            'Cevir', model_type='translation', translation_snapshot=queued)
        check(answer and answer['response'] == '{"ok":true}' and
              answer['source'] == 'anthropic', 'Claude cevap ayrismasi basarisiz')
        check(translation and translation['source'] == 'anthropic',
              'Claude ceviri snapshoti cagrilmadi')
        check(len(calls) == 2, f'Claude cagri sayisi yanlis: {len(calls)}')
        for url, kwargs in calls:
            check(url == buyedektir._ANTHROPIC_MESSAGES_URL,
                  'Claude resmi Messages endpointine gitmedi')
            check(kwargs['headers'].get('anthropic-version') == '2023-06-01',
                  'Claude API surum basligi eksik')
            check('Authorization' not in kwargs['headers'],
                  'Claude anahtari OpenAI Authorization basligina girdi')
            check('system' in kwargs['json'] and
                  kwargs['json']['messages'][0]['role'] == 'user' and
                  'max_tokens' in kwargs['json'] and
                  'response_format' not in kwargs['json'],
                  'Claude Messages govdesi gecersiz')
        check(calls[0][1]['headers']['x-api-key'] == 'response-only-key',
              'Claude cevap anahtari kullanilmadi')
        check(calls[1][1]['headers']['x-api-key'] == 'translation-only-key',
              'Claude ceviri anahtari karisti')
        check(responder.session_tokens['total'] == 28,
              'Claude input/output token sayaci yanlis')
    finally:
        buyedektir._http_session.post = original_post


def test_answer_parse_and_pronunciation_fixes():
    """JSON on/son metni, bolgeli detected_lang ve dile ozgu okunus duzeltmeleri."""
    b = buyedektir
    # Anthropic'te JSON modu yok: on-metinli gecerli yanit secenekleri kaybetmesin
    raw = 'Iste: ```json\n{"options":[{"translation":"はい","turkish":"evet",' \
          '"romanized":"hai des ka"}],"detected_lang":"ja-JP"}\n```'
    entries, detected = b._extract_answer_options(raw, 'auto')
    check(detected == 'ja' and len(entries) == 1
          and entries[0]['romanized'] == 'hai-des-ka',
          f'on-metinli JSON / ja-JP okunusu bozuk: {entries} {detected}')
    # detected_lang yoksa yazidan tespit edilen dil kullanilir
    entries, _ = b._extract_answer_options(
        '{"options":[{"translation":"はい","turkish":"evet","romanized":"hai des ka"}]}',
        'auto', fallback_lang='ja')
    check(entries and entries[0]['romanized'] == 'hai-des-ka',
          f'auto fallback dili uygulanmadi: {entries}')
    # Kesilmis cikti hala tum tamamlanmis secenekleri kurtarir
    cands, _ = b._parse_answer_options(
        '{"options":[{"translation":"a","turkish":"b"},{"translation":"c","turkish":"d"},{"tr')
    check(len(cands) == 2, f'kesik JSON kurtarma bozuldu: {cands}')
    N = b._normalize_turkish_pronunciation
    # Hazir Almanca okunusta z = yumusak s; 'tseer' olmamali
    check(N('zeer gut, danke', 'de', phonetic=True) == 'zeer gut, danke',
          'Almanca okunusta z->ts uygulandi')
    check(N('Ja, vielen Dank', 'de') == 'ya, filen dank', 'Almanca yazim j/v donusmedi')
    # Korece romaji j/ch/w sizintisi
    check(N('jal jinaeyo / bwayo', 'ko', phonetic=True) == 'cal cineyo / buayo',
          f"Korece j/w okunusu bozuk: {N('jal jinaeyo / bwayo', 'ko', phonetic=True)}")


class _FakeDeepLResponse:
    def __init__(self, status, data=None, headers=None):
        self.status_code = status
        self._data = data or {}
        self.headers = headers or {}

    def json(self):
        return self._data


def test_deepl_provider_status():
    T = buyedektir.DeepLTranslator
    events = []
    calls = []
    replies = []
    original_emit = buyedektir.socketio.emit
    original_post = buyedektir._http_session.post
    original_get = buyedektir._http_session.get
    buyedektir.socketio.emit = lambda name, payload=None, **kw: events.append((name, payload))

    def fake_post(url, **kw):
        calls.append(url)
        return replies.pop(0)
    buyedektir._http_session.post = fake_post
    status_events = lambda: [p for n, p in events if n == 'translation_provider_status']
    try:
        t = T()
        t.api_key, t.enabled = 'k1:fx', True
        # 456: kota -> 10 dk durdurma, saglik kaydi, tek durum olayi
        replies.append(_FakeDeepLResponse(456))
        check(t.translate('Merhaba', 'TR', 'EN') is None, '456 ceviri dondurdu')
        check((buyedektir._health_error_snapshot() or {}).get('code') == 'deepl_http_456',
              '456 saglik kaydi yok')
        snap = t.provider_status_snapshot()
        check(snap['state'] == 'quota_exceeded' and 590 <= snap['retry_in_s'] <= 600,
              f'456 durumu yanlis: {snap}')
        check(t.translate('Merhaba', 'TR', 'EN') is None and len(calls) == 1,
              f'kota dolunca DeepL yine cagrildi: {len(calls)}')
        check(status_events() == [{'provider': 'deepl', 'state': 'quota_exceeded', 'retry_in_s': 600,
                                   'fallback': None, 'retries': False}],
              f'456 durum olayi yanlis: {status_events()}')
        # Anahtar degisince durdurma kalkar
        t.api_key = 'k2:fx'
        replies.append(_FakeDeepLResponse(200, {'translations': [{'text': 'Hello'}]}))
        check(t.translate('Merhaba', 'TR', 'EN') == 'Hello', 'anahtar degisince ceviri gelmedi')
        check(status_events()[-1]['state'] == 'ok' and len(status_events()) == 2,
              f'ok olayi yanlis: {status_events()}')
        # 403: anahtar gecersiz, anahtar degisene kadar istek yok
        replies.append(_FakeDeepLResponse(403))
        t.translate('Merhaba', 'TR', 'EN')
        n = len(calls)
        t.translate('Merhaba', 'TR', 'EN')
        check(len(calls) == n, '403 sonrasi DeepL yine cagrildi')
        check(t.provider_status_snapshot() == {'provider': 'deepl', 'state': 'invalid_key', 'retry_in_s': None,
                                               'fallback': None, 'retries': False, 'glossary_applied': False},
              f'403 durumu yanlis: {t.provider_status_snapshot()}')
        t.provider = 'openai_reseller'
        check(t.provider_status_snapshot()['state'] == 'ok', 'saglayici degisince durum sifirlanmadi')
        t.provider = 'deepl'
        # 429: Retry-After kadar kisa geri cekilme
        replies.append(_FakeDeepLResponse(429, headers={'Retry-After': '5'}))
        t.translate('Merhaba', 'TR', 'EN')
        snap = t.provider_status_snapshot()
        check(snap['state'] == 'rate_limited' and 1 <= snap['retry_in_s'] <= 5, f'429 durumu yanlis: {snap}')

        # Desteklenmeyen dil: AI anahtari varsa AI'ya dus, yoksa istek gitmesin
        class _Responder:
            translation_provider = 'openai_reseller'
            key = 'ai-key'

            def snapshot_translation_request(self, name):
                return {'provider': name, 'api_key': self.key if name == 'openai_reseller' else None}

            def answer_question(self, text, **kw):
                return {'response': 'gamarjoba'}
        u = T()
        u.api_key, u.enabled = 'k3:fx', True
        u.attach_openai_responder(_Responder())
        snap = u.snapshot_request(source_lang='TR', target_lang='KA')
        check(snap['provider'] == 'openai_reseller' and snap['deepl_unsupported'],
              f'desteklenmeyen dilde AI secilmedi: {snap["provider"]}')
        n = len(calls)
        check(u.translate('Merhaba', 'TR', 'KA') == 'gamarjoba' and len(calls) == n,
              'desteklenmeyen dilde AI cevirisi kullanilmadi')
        check(u.snapshot_request(source_lang='TR', target_lang='EN-US')['provider'] == 'deepl',
              'desteklenen varyant AI ya dustu')
        _Responder.key = None
        check(u.translate('Merhaba', 'TR', 'AZ') is None and len(calls) == n,
              'anahtarsiz desteklenmeyen dilde DeepL cagrildi')
        check((buyedektir._health_error_snapshot() or {}).get('code') == 'deepl_unsupported_lang',
              'desteklenmeyen dil saglik kaydi yok')

        # say_this: DeepL anahtari var, AI yok -> acik hata
        tr = buyedektir.transcriber.translator
        saved = (tr.provider, tr.api_key)
        tr.provider, tr.api_key = 'deepl', 'k4:fx'
        tr._ai_fallback_snapshot = lambda: None
        client = make_client()
        try:
            r = client.post('/api/say_this', json={'text': 'Merhaba', 'target_lang': 'ka'})
            check(r.status_code == 400 and 'DeepL bu dili desteklemiyor' in r.get_json().get('error', ''),
                  f'say_this desteklenmeyen dil hatasi yanlis: {r.status_code} {r.get_json()}')
            check(client.get('/api/stats').get_json().get('translation_provider', {}).get('provider') == 'deepl',
                  '/api/stats translation_provider yok')
            # deepl_usage: ~5 dk onbellek; cevrimdisi modda ag cagrisi yok
            gets = []
            buyedektir._http_session.get = lambda url, **kw: (
                gets.append(url) or _FakeDeepLResponse(200, {'character_count': 10, 'character_limit': 500000}))
            saved_env = os.environ.pop('WHISPER_SKIP_API_VERIFY', None)
            try:
                a = client.get('/api/deepl_usage').get_json()
                b = client.get('/api/deepl_usage').get_json()
            finally:
                if saved_env is not None:
                    os.environ['WHISPER_SKIP_API_VERIFY'] = saved_env
            check(a == b == {'success': True, 'character_count': 10, 'character_limit': 500000},
                  f'deepl_usage yaniti yanlis: {a}')
            check(len(gets) == 1 and gets[0].endswith('api-free.deepl.com/v2/usage'),
                  f'deepl_usage onbellegi calismadi: {gets}')
            tr._usage_cache = None
            os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
            try:
                c = client.get('/api/deepl_usage').get_json()
            finally:
                if saved_env is None:
                    os.environ.pop('WHISPER_SKIP_API_VERIFY', None)
                else:
                    os.environ['WHISPER_SKIP_API_VERIFY'] = saved_env
            check(c['success'] is False and len(gets) == 1, 'cevrimdisi modda DeepL sorgulandi')
            tr.provider = 'openai_reseller'
            check(client.get('/api/deepl_usage').get_json()['success'] is False,
                  'DeepL disi saglayicida kullanim basarili dondu')
        finally:
            del tr._ai_fallback_snapshot
            tr.provider, tr.api_key = saved
            tr._usage_cache = None
    finally:
        buyedektir.socketio.emit = original_emit
        buyedektir._http_session.post = original_post
        buyedektir._http_session.get = original_get



def test_deepl_pause_fallback():
    T = buyedektir.DeepLTranslator
    events, calls, replies = [], [], []
    original_emit = buyedektir.socketio.emit
    original_post = buyedektir._http_session.post
    buyedektir.socketio.emit = lambda name, payload=None, **kw: events.append((name, payload))
    status_events = lambda: [p for n, p in events if n == 'translation_provider_status']

    def fake_post(url, headers=None, **kw):
        calls.append((headers or {}).get('Authorization', ''))
        return replies.pop(0)
    buyedektir._http_session.post = fake_post

    class _Responder:
        translation_provider = 'openai_reseller'
        key = 'ai-key'
        seen = []

        def snapshot_translation_request(self, name):
            return {'provider': name, 'api_key': self.key if name == 'openai_reseller' else None}

        def snapshot_response_request(self):
            return {'provider': 'openai_reseller', 'api_key': 'r', 'url': 'u', 'model': 'm', 'cheap_mode': False}

        def answer_question(self, text, **kw):
            self.seen.append(kw)
            return {'response': 'Hello AI'}
    try:
        v = T()
        v.api_key, v.enabled = 'k5:fx', True
        v.attach_openai_responder(_Responder())
        # 456 alan istek ayni anda AI'ya gecer; sonraki isler DeepL'e hic gitmez
        replies.append(_FakeDeepLResponse(456))
        check(v.translate('Merhaba', 'TR', 'EN') == 'Hello AI', '456 sonrasi AI cevirisine gecilmedi')
        check(v.translate('Merhaba', 'TR', 'EN') == 'Hello AI' and len(calls) == 1,
              f'durdurulmus DeepL yine cagrildi: {len(calls)}')
        ev = status_events()
        check(ev and ev[-1]['state'] == 'quota_exceeded' and ev[-1]['fallback'] == 'ai'
              and ev[-1]['retries'] is False, f'durum olayinda fallback/retries yok: {ev}')
        stat = v.provider_status_snapshot()
        check(stat['fallback'] == 'ai' and stat['glossary_applied'] is False, f'stats alanlari eksik: {stat}')
        snap = v.snapshot_request(source_lang='TR', target_lang='EN')
        check(snap['provider'] == 'openai_reseller', 'durdurulmus DeepL snapshot AI ya gecmedi')
        check(v.failure_reason(dict(snap, provider='deepl')) is None, 'AI varken hata nedeni dondu')
        # Sure dolunca 'ok' yayinlanmaz; yalniz gercek 200 ile kalkar
        with v._status_lock:
            v._status['until'] = time.monotonic() - 1
        n_events = len(status_events())
        check(v.provider_status_snapshot()['state'] == 'quota_exceeded' and len(status_events()) == n_events,
              'sure dolunca durum olayi gidip geldi')
        # Durdurmadan once baslamis istegin gec 200'u 'ok' yayinlamaz
        v._set_status('quota_exceeded', 600, v._key_fingerprint('k5:fx'))
        v._note_http_status(_FakeDeepLResponse(200), 'k5:fx', started=time.monotonic() - 5)
        check(v.provider_status_snapshot()['state'] == 'quota_exceeded', 'eski istegin 200u durumu sildi')

        # Canli: snapshot DeepL iken alinip sonra durdurulursa AI tam 1 kez, deadline'li
        x = T()
        x.api_key, x.enabled = 'k8:fx', True
        x.attach_openai_responder(_Responder())
        live_snap = x.snapshot_request(source_lang='TR', target_lang='EN')
        check(live_snap['provider'] == 'deepl' and live_snap['ai_fallback'], 'canli snapshot yedegi yok')
        x._set_status('quota_exceeded', 600, x._key_fingerprint('k8:fx'))
        _Responder.seen.clear()
        n = len(calls)
        check(x.translate('Merhaba', request_snapshot=live_snap) == 'Hello AI' and len(_Responder.seen) == 1
              and len(calls) == n, f'canli yedek AI cagri sayisi yanlis: {len(_Responder.seen)}')
        check(_Responder.seen and (_Responder.seen[0].get('response_snapshot') or {}).get('deadline') is not None,
              'yedek AI cagrisinda deadline yok')
        # Butce bittiyse AI cagrisi yapilmaz
        _Responder.seen.clear()
        check(v.translate('Merhaba', request_snapshot=dict(snap, deadline=time.monotonic()), force=True) is None
              and not _Responder.seen, 'biten butceyle AI cagrildi')
        # DeepL anahtari yok + AI var: desteklenen dilde de AI
        y = T()
        y.enabled = True
        y.attach_openai_responder(_Responder())
        check(y.snapshot_request(source_lang='TR', target_lang='EN')['provider'] == 'openai_reseller',
              'DeepL anahtarsiz desteklenen dilde AI secilmedi')

        # AI anahtari yokken nedeni soyleyen ayri hata
        _Responder.key = None
        deepl_snap = v.snapshot_request(source_lang='TR', target_lang='EN')
        check(deepl_snap['provider'] == 'deepl', 'AI yokken saglayici degisti')
        for code, msg in ((456, 'DeepL kotası doldu (≈'), (403, 'DeepL anahtarı geçersiz'),
                          (429, 'DeepL hız sınırında')):
            v.reset_status()
            v._note_http_status(_FakeDeepLResponse(code), v.api_key)
            reason = v.failure_reason(deepl_snap) or ''
            check(reason.startswith(msg), f'{code} hata nedeni yanlis: {reason}')
        check(y.failure_reason(dict(deepl_snap, deepl_api_key=None, deepl_unsupported=True)) == 'DeepL API anahtarı yok',
              'anahtarsiz durumda neden yanlis')
        # 456 kota onbellegini gecersiz kilar
        v.reset_status()
        v._usage_cache = {'key_fp': v._key_fingerprint(v.api_key), 'at': time.monotonic(), 'result': {}}
        v._note_http_status(_FakeDeepLResponse(456), v.api_key)
        check(v._usage_cache is None, '456 sonrasi kota onbellegi kaldi')
        _Responder.key = 'ai-key'

        # Anahtar degisince kuyruktaki eski is guncel anahtari kullanir; eski
        # anahtarin gec sonucu durumu degistirmez; silinen anahtarla istek yok
        w = T()
        w.api_key, w.enabled = 'old:fx', True
        old_snap = w.snapshot_request(source_lang='TR', target_lang='EN')
        w.api_key = 'new:fx'
        replies.append(_FakeDeepLResponse(200, {'translations': [{'text': 'Hi'}]}))
        check(w.translate('Merhaba', request_snapshot=old_snap) == 'Hi' and calls[-1].endswith('new:fx'),
              'eski is eski anahtarla gitti')
        w._note_http_status(_FakeDeepLResponse(403), 'old:fx')
        check(w.provider_status_snapshot()['state'] == 'ok', 'eski anahtarin 403u durumu bozdu')
        w._set_status('invalid_key', None, w._key_fingerprint('new:fx'))
        w._note_http_status(_FakeDeepLResponse(200), 'old:fx')
        check(w.provider_status_snapshot()['state'] == 'invalid_key', 'eski anahtarin 200u yeni durumu sildi')
        w.api_key = None
        n = len(calls)
        check(w.translate('Merhaba', request_snapshot=old_snap) is None and len(calls) == n,
              'silinen anahtarla istek gitti')

        # say_this: DeepL kota dolu + AI var -> AI tam 1 kez, DeepL hic
        tr = buyedektir.transcriber.translator
        responder = buyedektir.transcriber.openai_responder
        saved = (tr.provider, tr.api_key, responder.answer_question)
        tr.provider, tr.api_key = 'deepl', 'k6:fx'
        tr._set_status('quota_exceeded', 600, tr._key_fingerprint('k6:fx'))
        tr._ai_fallback_snapshot = lambda: {'provider': 'openai_reseller', 'api_key': 'ai', 'url': 'http://x',
                                            'model': 'm', 'cheap_mode': False}
        seen = []

        def fake_answer(text, **kw):
            seen.append(kw)
            return {'response': json.dumps({'translation': 'Hello', 'romanized': 'helo'})}
        responder.answer_question = fake_answer
        client = make_client()
        try:
            n = len(calls)
            r = client.post('/api/say_this', json={'text': 'Merhaba', 'target_lang': 'en'})
            body = r.get_json()
            check(r.status_code == 200 and body.get('translation') == 'Hello',
                  f'say_this durdurulmus DeepL de AI ya gecmedi: {r.status_code} {body}')
            check(len(seen) == 1 and len(calls) == n,
                  f'say_this AI/DeepL cagri sayisi yanlis: ai={len(seen)} deepl={len(calls) - n}')
            check((seen[0].get('response_snapshot') or {}).get('deadline') is not None,
                  'say_this AI cagrisinda deadline yok')
            # Bozuk JSON: hamdan kurtarilir, ikinci ucretli cagri yok
            seen.clear()
            responder.answer_question = lambda text, **kw: (seen.append(kw) or {
                'response': '{"translation":"Hi there","romanized":"hay der"'})
            r = client.post('/api/say_this', json={'text': 'Selam', 'target_lang': 'en'})
            check(r.status_code == 200 and r.get_json().get('translation') == 'Hi there' and len(seen) == 1,
                  f'bozuk JSON kurtarilmadi: {r.get_json()} ai={len(seen)}')
            tr._ai_fallback_snapshot = lambda: None
            r = client.post('/api/say_this', json={'text': 'Merhaba', 'target_lang': 'en'})
            check(r.status_code == 503 and 'kota' in r.get_json().get('error', ''),
                  f'AI yokken say_this nedeni yanlis: {r.status_code} {r.get_json()}')
            # 403 sonrasi ayni anahtar yeniden kaydedilince durum ok (olayla)
            tr._set_status('invalid_key', None, tr._key_fingerprint('k6:fx'))
            replies.append(_FakeDeepLResponse(200))
            r = client.post('/api/deepl_config', json={'provider': 'deepl', 'api_key': 'k6:fx'})
            check(r.get_json().get('success') and tr.provider_status_snapshot()['state'] == 'ok'
                  and status_events()[-1]['state'] == 'ok',
                  f'ayni anahtar kaydi durumu temizlemedi: {r.get_json()}')
            # 456: anahtar kaydedilir, mesajda 'geçersiz' yok
            replies.append(_FakeDeepLResponse(456))
            r = client.post('/api/deepl_config', json={'provider': 'deepl', 'api_key': 'k7:fx'})
            text = json.dumps(r.get_json(), ensure_ascii=False)
            check(r.get_json().get('success') and tr.api_key == 'k7:fx' and 'geçersiz' not in text
                  and 'kota' in text, f'456 anahtar kaydi yanlis: {text}')
            check(tr.provider_status_snapshot()['state'] == 'quota_exceeded', '456 kaydinda durum yok')
            replies.append(_FakeDeepLResponse(403))
            r = client.post('/api/deepl_config', json={'provider': 'deepl', 'api_key': 'bad:fx'})
            check(not r.get_json().get('success') and tr.api_key == 'k7:fx', '403 anahtari kaydedildi')
        finally:
            del tr._ai_fallback_snapshot
            tr.provider, tr.api_key, responder.answer_question = saved
            tr.reset_status()
    finally:
        buyedektir.socketio.emit = original_emit
        buyedektir._http_session.post = original_post

def test_data_paths_follow_env():
    """Paketli Electron'un verdigi yollar kullanilir; yoksa eski goreli adlar."""
    print("[data_paths] veri yollari ortamdan gelir, icerik donmez")
    import ast
    import logging.handlers
    base = _import_state.name
    data = make_client().get('/api/data_paths').get_json()
    paths = (data or {}).get('paths', {})
    check(data and data.get('success') is True, 'data_paths basarili donmeli')
    check(paths == {
        'transcript': os.path.join(base, 'transcriptions.txt'),
        'state': os.path.join(base, 'transcriptions.state.jsonl'),
        'speaker_profiles': os.path.join(base, 'speaker_profiles.json'),
        'said_phrases': os.path.join(base, 'said_phrases.json'),
        'log': os.path.join(base, 'buyedektir.log'),
    }, f'data_paths ortam yollarini dondurmeli: {paths}')
    handlers = [h for h in buyedektir.logger.handlers
                if isinstance(h, logging.handlers.RotatingFileHandler)]
    check(handlers and handlers[0].baseFilename == os.path.join(base, 'buyedektir.log'),
          'log dosyasi WHISPER_LOG_FILE yoluna yazilmali')
    # Degisken yokken varsayilanlar birebir eski goreli adlar olmali (yeniden import etmeden).
    with open(buyedektir.__file__, encoding='utf-8') as f:
        tree = ast.parse(f.read())
    defaults = {}
    for node in tree.body:
        if (isinstance(node, ast.Assign) and len(node.targets) == 1
                and isinstance(node.targets[0], ast.Name)
                and node.targets[0].id in ('LOG_FILE', 'TRANSCRIPT_FILE', 'TRANSCRIPT_STATE_FILE')):
            defaults[node.targets[0].id] = eval(compile(ast.Expression(node.value), '<default>', 'eval'),
                                               {'os': type('E', (), {'environ': {}})})
    check(defaults == {'LOG_FILE': 'buyedektir.log', 'TRANSCRIPT_FILE': 'transcriptions.txt',
                       'TRANSCRIPT_STATE_FILE': 'transcriptions.state.jsonl'},
          f'ortam yokken eski varsayilan yollar korunmali: {defaults}')


def main():
    for fn in (test_pronunciation, test_answer_parse_and_pronunciation_fixes, test_hallucination, test_answer_contract, test_answer_cache, test_answer_overlay_events, test_answer_row_reuse_and_scenario, test_answer_option_count_and_usage, test_user_profile_note, test_answer_streaming, test_deepl_provider_status, test_deepl_pause_fallback, test_answer_memory_flags, test_stress_dotless_i_and_auto_language,
               test_conversation_tools_contract,
               test_auto_mode_style_narrowing, test_bidirectional_conversation_memory,
               test_say_this_contract, test_said_phrases_contract,
               test_said_phrases_store_backup_and_migration,
               test_soft_hallucination_filter_and_restore,
               test_settings_bounds, test_data_paths_follow_env, test_salvage, test_serialized_file_writes,
               test_partial_emit_session_guard,
               test_stable_partial_and_glossary_contract,
               test_shared_state_snapshots_are_isolated,
               test_pause_and_flush_contract,
               test_mic_frame_snapshot_and_translation_workers,
               test_diarization_is_late_and_nonblocking,
               test_transcription_id_survives_clear,
               test_segment_join_and_speech_onset,
               test_clear_capture_generation,
               test_translation_backlog, test_resample_clip,
               test_stream_resampler_continuity, test_partial_snapshot_cap,
               test_quiet_split_index,
               test_max_utterance_forced_flush, test_max_ptt_forced_flush,
               test_api_token_and_model_load_lock,
               test_ai_request_rate_limit,
               test_ai_chat_validation_and_identity,
               test_transkribe_helpers,
               test_capture_open_after_stop_is_stale,
               test_watchdog_ignores_slow_device_open,
               test_ai_config_tests_connection_once,
               test_openai_compatible_reseller_config,
               test_anthropic_provider_contract,
               test_translation_provider_snapshot_is_immutable,
               test_translation_settings_snapshot_is_atomic,
               test_speaker_reset_invalidates_inflight_result,
               test_verified_report_regressions):
        print(f"-> {fn.__name__}")
        try:
            fn()
        except Exception as e:
            _failures.append(f"{fn.__name__} ISTISNA: {e}")
            print(f"  ISTISNA: {e}")
    print()
    if _failures:
        print(f"BASARISIZ: {len(_failures)} sorun")
        return 1
    # Eski rapor turlarindaki ayrik unittest dosyalari geriye donuk kanit olarak
    # archive'de kalir; kalici tek giris noktasi yine bu smoke komutudur.
    archive_dir = os.path.join(os.path.dirname(__file__), 'tests', 'archive')
    archived_suites = tuple(
        os.path.join(archive_dir, name) for name in (
            'test_complete_audit.py',
            'test_followup_regressions.py',
            'test_fourth_report.py',
            'test_new_report.py',
            'test_report_regressions.py',
            'test_third_report.py',
        )
    ) + (
        # Es-zamanlilik/lifecycle audit paketi tests/ altinda kalici durur.
        os.path.join(os.path.dirname(__file__), 'tests', 'test_concurrency_audit.py'),
        # Capture yasam dongusu (start el sikismasi + capture_stopped yayini).
        os.path.join(os.path.dirname(__file__), 'tests', 'test_capture_lifecycle.py'),
        # Kredisiz okunus regresyonu: ham model ciktisi fixture'lari (vurgu acik/kapali).
        os.path.join(os.path.dirname(__file__), 'tests', 'test_okunus_fixtures.py'),
        # Kisa cumlede erken kesim (sahte VAD/kismi metinle capture dongusu).
        os.path.join(os.path.dirname(__file__), 'tests', 'test_early_cut.py'),
        # Kokten tasinan eski yetim testler.
        os.path.join(os.path.dirname(__file__), 'tests', 'test_audio_diagnostics.py'),
        os.path.join(os.path.dirname(__file__), 'tests', 'test_live_enhancements.py'),
        os.path.join(os.path.dirname(__file__), 'tests', 'test_translation_worker.py'),
        os.path.join(os.path.dirname(__file__), 'tests', 'test_live_audio.py'),
    )
    child_env = os.environ.copy()
    child_env['PYTHONPATH'] = os.path.dirname(__file__) + os.pathsep + child_env.get('PYTHONPATH', '')
    for path in archived_suites:
        suite = os.path.relpath(path, os.path.dirname(__file__))
        print(f"-> {suite}")
        result = subprocess.run([sys.executable, path], cwd=os.path.dirname(__file__),
                                env=child_env, check=False)
        if result.returncode:
            print(f"BASARISIZ: {suite} cikis kodu {result.returncode}")
            return result.returncode
    print("TUM TESTLER GECTI")
    return 0


if __name__ == '__main__':
    sys.exit(main())
