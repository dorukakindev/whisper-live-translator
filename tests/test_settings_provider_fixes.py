"""Ayar/saglayici/anahtar yonetimi regresyonlari. Ag, ses aygiti veya gercek anahtar yok."""
import threading
from unittest.mock import patch

import test_audit_group1 as g1

b = g1.b
_client = g1._client


# ── Anahtar dogrulamasi: gec gelen eski sonuc yeni anahtarin durumunu ezmesin ──
def test_late_probe_of_old_key_does_not_overwrite_new_key_status():
    r = b.transcriber.openai_responder
    saved = (r.api_key, r._api_key_status, r._verified_api_key)
    started, release = threading.Event(), threading.Event()

    def slow_probe(selected, key):
        started.set()
        release.wait(5)
        return 'invalid'

    try:
        with r._config_lock:
            r.api_key, r._api_key_status, r._verified_api_key = 'eski-sentetik', 'checking', None
        with patch.object(r, '_probe_api_key', side_effect=slow_probe):
            th = threading.Thread(target=r.test_connection, args=('openai_official',))
            th.start()
            assert started.wait(5)
            # Kullanici bu sirada yeni anahtari kaydetti ve dogrulandi.
            with r._config_lock:
                r.api_key, r._api_key_status = 'yeni-sentetik', 'valid'
            release.set()
            th.join(5)
        assert r._api_key_status == 'valid'
    finally:
        with r._config_lock:
            r.api_key, r._api_key_status, r._verified_api_key = saved


def test_probe_result_still_recorded_when_key_unchanged():
    r = b.transcriber.openai_responder
    saved = (r.api_key, r._api_key_status, r._verified_api_key)
    try:
        with r._config_lock:
            r.api_key, r._api_key_status, r._verified_api_key = 'ayni-sentetik', 'checking', None
        with patch.object(r, '_probe_api_key', return_value='invalid'):
            assert r.test_connection('openai_official') is False
        assert r._api_key_status == 'invalid'
    finally:
        with r._config_lock:
            r.api_key, r._api_key_status, r._verified_api_key = saved


# ── /api/whisper_language ────────────────────────────────────────────────────
def test_whisper_language_missing_field_is_rejected_not_turkish():
    t = b.transcriber
    before = t.whisper_language
    try:
        t.whisper_language = 'ja'
        resp = _client().post('/api/whisper_language', json={})
        assert resp.status_code == 400
        assert t.whisper_language == 'ja'
        assert _client().post('/api/whisper_language', json=['tr']).status_code == 400
    finally:
        t.whisper_language = before


def test_whisper_language_change_clears_context_prompt():
    t = b.transcriber
    before_lang, before_ctx = t.whisper_language, list(t.context_buffer)
    try:
        t.whisper_language = 'en'
        t.context_buffer.clear()
        t.context_buffer.append('english context sentence')
        # Ayni dil: baglam korunur.
        assert _client().post('/api/whisper_language', json={'language': 'en'}).status_code == 200
        assert list(t.context_buffer) == ['english context sentence']
        # Dil degisti: eski dilin metni yeni dile initial_prompt olarak gitmez.
        assert _client().post('/api/whisper_language', json={'language': 'ja'}).status_code == 200
        assert t.whisper_language == 'ja'
        assert list(t.context_buffer) == []
    finally:
        t.whisper_language = before_lang
        t.context_buffer.clear()
        t.context_buffer.extend(before_ctx)


# ── /api/partial_toggle ──────────────────────────────────────────────────────
def test_partial_toggle_missing_enabled_is_rejected():
    t = b.transcriber
    before = t.partial_enabled
    try:
        t.partial_enabled = False
        assert _client().post('/api/partial_toggle', json={}).status_code == 400
        assert t.partial_enabled is False
    finally:
        t.partial_enabled = before


# ── /api/translation_settings ────────────────────────────────────────────────
def test_translation_settings_missing_fields_do_not_reset_silently():
    tr = b.transcriber.translator
    before = (tr.enabled, tr.provider, tr.source_lang, tr.target_lang)
    try:
        tr.enabled, tr.provider, tr.source_lang, tr.target_lang = True, 'openai_official', 'EN', 'JA'
        # 'enabled' yok: ceviri sessizce kapanmaz.
        assert _client().post('/api/translation_settings', json={}).status_code == 400
        assert tr.enabled is True
        # Yalniz 'enabled': saglayici/diller korunur.
        resp = _client().post('/api/translation_settings', json={'enabled': True})
        assert resp.status_code == 200
        assert (tr.provider, tr.source_lang, tr.target_lang) == ('openai_official', 'EN', 'JA')
    finally:
        tr.enabled, tr.provider, tr.source_lang, tr.target_lang = before


# ── Acilis yarisi: model yuklenmemisken durum uclari 500 vermez ──────────────
def test_status_and_stats_without_model():
    with patch.object(b.transcriber, 'current_model', None):
        status = _client().get('/api/status')
        assert status.status_code == 200
        assert status.get_json()['model_loaded'] is False
        assert _client().get('/api/stats').status_code == 200


# ── Suren mikrofon oturumuna yabanci dil uygulanmaz ──────────────────────────
def test_whisper_language_not_applied_during_mic_capture():
    t = b.transcriber
    before = (t.whisper_language, t.is_running, t.capture_mode)
    try:
        t.whisper_language, t.is_running, t.capture_mode = 'tr', True, 'mic'
        resp = _client().post('/api/whisper_language', json={'language': 'ja'})
        assert resp.status_code == 200
        assert resp.get_json()['applied'] is False
        assert t.whisper_language == 'tr'
        t.capture_mode = 'system'
        resp = _client().post('/api/whisper_language', json={'language': 'ja'})
        assert resp.get_json()['applied'] is True
        assert t.whisper_language == 'ja'
    finally:
        t.whisper_language, t.is_running, t.capture_mode = before


# ── /api/cheap_mode ──────────────────────────────────────────────────────────
def test_cheap_mode_missing_enabled_is_rejected():
    r = b.transcriber.openai_responder
    before = r.cheap_mode
    try:
        r.cheap_mode = True
        assert _client().post('/api/cheap_mode', json={}).status_code == 400
        assert r.cheap_mode is True
    finally:
        r.cheap_mode = before


# ── Model/saglayici rotalari normallestirilmis gercek degeri dondurur ────────
def test_model_and_provider_routes_return_applied_value():
    r = b.transcriber.openai_responder
    with r._config_lock:
        before = (r.model, r.response_model, r.response_provider)
    try:
        for route in ('/api/ai_response_model', '/api/ai_translation_model'):
            resp = _client().post(route, json={'model': 'MiniMax-M2.7'})
            assert resp.get_json() == {'success': True, 'model': r.DEFAULT_MODEL}
        resp = _client().post('/api/ai_response_model', json={'model': 'gpt-4.1'})
        assert resp.get_json()['model'] == 'gpt-4.1'
        resp = _client().post('/api/ai_provider', json={'provider': ' OpenAI_Official '})
        assert resp.get_json() == {'success': True, 'provider': 'openai_official'}
    finally:
        with r._config_lock:
            r.model, r.response_model, r.response_provider = before
