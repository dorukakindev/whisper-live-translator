"""Ayar/saglayici/anahtar yonetimi regresyonlari. Ag, ses aygiti veya gercek anahtar yok."""
import json
import os
import threading
from unittest.mock import patch

import pytest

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
        assert 'Türkçe' in resp.get_json()['reason']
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


# ── Kalip deposu (C3/C4/C6) ──────────────────────────────────────────────────
state_path = g1.state_path


@pytest.fixture
def said_store(tmp_path, monkeypatch, state_path):
    """Gercek depoya dokunmadan gecici yollarla kalip deposu ve durum dosyasi."""
    for d in ('userdata', 'app'):
        (tmp_path / d).mkdir()
    monkeypatch.setattr(b, 'SAID_PHRASES_FILE', str(tmp_path / 'userdata' / 'said_phrases.json'))
    monkeypatch.setattr(b, '_SAID_PHRASES_SCRIPT_DIR_FILE',
                        str(tmp_path / 'app' / 'said_phrases.json'))
    monkeypatch.setattr(b, '_said_phrases_migrated', True)
    monkeypatch.delenv('WHISPER_SAID_PHRASES_DEFAULTED', raising=False)
    t = b.transcriber
    saved = (list(t.conversation_turns), list(t.said_turns), dict(t._said_confirmations))
    yield tmp_path
    t.conversation_turns.clear()
    t.conversation_turns.extend(saved[0])
    t.said_turns.clear()
    t.said_turns.extend(saved[1])
    t._said_confirmations.clear()
    t._said_confirmations.update(saved[2])


def _write_store(path, phrases):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({'version': 1, 'phrases': phrases}, f)


def _read_store(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)['phrases']


def _migrate(monkeypatch, defaulted=True):
    if defaulted:
        monkeypatch.setenv('WHISPER_SAID_PHRASES_DEFAULTED', '1')
    monkeypatch.setattr(b, '_said_phrases_migrated', False)
    return b._said_phrase_cards_from_store(limit=50)


def test_migration_only_with_electron_default_flag(said_store, monkeypatch):
    _write_store(b._SAID_PHRASES_SCRIPT_DIR_FILE, {'hola': {'text': 'Hola', 'count': 3}})
    assert _migrate(monkeypatch, defaulted=False) == []
    assert os.path.exists(b._SAID_PHRASES_SCRIPT_DIR_FILE)
    cards = _migrate(monkeypatch)
    assert [(c['text'], c['count']) for c in cards] == [('Hola', 3)]
    # Eski dosya silinmez; .migrated adiyla kalir.
    assert not os.path.exists(b._SAID_PHRASES_SCRIPT_DIR_FILE)
    assert os.path.exists(b._SAID_PHRASES_SCRIPT_DIR_FILE + '.migrated')


def test_migration_merges_into_existing_target_with_max_count(said_store, monkeypatch):
    _write_store(b.SAID_PHRASES_FILE, {
        'hola': {'text': 'Hola', 'count': 2, 'last': 5},
        'yeni': {'text': 'Yeni', 'count': 1}})
    _write_store(b._SAID_PHRASES_SCRIPT_DIR_FILE, {
        'hola': {'text': 'Hola', 'count': 7, 'romanized': 'ola'},
        'eski': {'text': 'Eski', 'count': 4}})
    _migrate(monkeypatch)
    store = _read_store(b.SAID_PHRASES_FILE)
    assert {k: v['count'] for k, v in store.items()} == {'hola': 7, 'yeni': 1, 'eski': 4}
    assert store['hola']['romanized'] == 'ola'
    assert os.path.exists(b._SAID_PHRASES_SCRIPT_DIR_FILE + '.migrated')


def _locked_open_for(path):
    real_open = open
    target = os.path.abspath(path)

    def locked_open(p, mode='r', *a, **kw):
        # Virus tarayicisi kilidi benzeri: depo okunurken PermissionError.
        if os.path.abspath(str(p)) == target and 'r' in mode:
            raise PermissionError('kilitli')
        return real_open(p, mode, *a, **kw)
    return locked_open


def test_transient_read_error_does_not_overwrite_store(said_store):
    _write_store(b.SAID_PHRASES_FILE, {'hola': {'text': 'Hola', 'count': 5}})
    with open(b.SAID_PHRASES_FILE, encoding='utf-8') as f:
        original = f.read()
    with patch('builtins.open', side_effect=_locked_open_for(b.SAID_PHRASES_FILE)):
        report = {}
        assert b._record_said_phrase('Gracias', lang='es', report=report) is False
        assert report == {'warning': 'busy'}
        resp = _client().post('/api/said_phrases/forget', json={'text': 'Hola'})
        assert resp.status_code == 503 and resp.get_json()['retry'] is True
        busy = _client().get('/api/said_phrases').get_json()
        assert busy['phrases'] == [] and busy['store_warning']
    with open(b.SAID_PHRASES_FILE, encoding='utf-8') as f:
        assert f.read() == original


def test_corrupt_store_is_quarantined_and_forget_errors(said_store):
    with open(b.SAID_PHRASES_FILE, 'w', encoding='utf-8') as f:
        f.write('{bozuk')
    resp = _client().post('/api/said_phrases/forget', json={'text': 'Hola'})
    assert resp.status_code == 500 and resp.get_json()['success'] is False
    quarantined = [p for p in os.listdir(os.path.dirname(b.SAID_PHRASES_FILE))
                   if '.corrupt-' in p]
    assert len(quarantined) == 1 and not os.path.exists(b.SAID_PHRASES_FILE + '.bak')


def test_non_numeric_last_does_not_500(said_store):
    _write_store(b.SAID_PHRASES_FILE, {
        'a': {'text': 'A', 'count': 1, 'last': 'x'}, 'b': {'text': 'B', 'count': 1, 'last': [1]}})
    assert b._record_said_phrase('C') is True
    assert _client().get('/api/said_phrases').status_code == 200


# ── /api/update_settings, /api/glossary, /api/user_profile ──────────────────
def test_update_settings_reports_rejected_fields_and_keeps_vad():
    t = b.transcriber
    before = (t.silence_duration, t.vad_level, t.adaptive_silence, t.vad)
    try:
        resp = _client().post('/api/update_settings', json={
            'silence_duration': -1, 'vad_level': 9, 'adaptive_silence': 'evet'})
        body = resp.get_json()
        assert resp.status_code == 200 and body['success'] is True
        assert sorted(body['rejected']) == ['adaptive_silence', 'silence_duration', 'vad_level']
        assert t.silence_duration == before[0] and t.vad_level == before[1]
        # Deger degismediyse Vad yeniden kurulmaz.
        ok = _client().post('/api/update_settings', json={
            'silence_duration': 1.5, 'vad_level': before[1]}).get_json()
        assert ok['rejected'] == [] and t.vad is before[3]
    finally:
        t.silence_duration, t.vad_level, t.adaptive_silence, t.vad = before


def test_glossary_missing_or_null_entries_does_not_clear():
    t = b.transcriber
    before = t.get_glossary_snapshot()
    try:
        assert _client().post('/api/glossary', json={
            'entries': [{'source': 'Kagi', 'target': 'anahtar'}]}).status_code == 200
        for body in ({}, {'entries': None}, ['x']):
            assert _client().post('/api/glossary', json=body).status_code == 400
        assert [e['source'] for e in t.get_glossary_snapshot()] == ['Kagi']
        assert _client().post('/api/glossary', json={'entries': []}).status_code == 200
        assert t.get_glossary_snapshot() == []
    finally:
        t.set_glossary(before)


def test_user_profile_list_body_is_400_not_500():
    assert _client().post('/api/user_profile', json=['x']).status_code == 400


# ── /api/mark_said ───────────────────────────────────────────────────────────
def test_mark_said_rejects_non_text_and_ignores_bad_lang(said_store):
    for body in ({'text': ['x']}, {'text': 'x', 'turkish': ['y']}, {'text': 5},
                 {'text': 'x', 'lang': 5}):
        assert _client().post('/api/mark_said', json=body).status_code == 400
    for lang in ('auto', 'ja-JP!'):
        resp = _client().post('/api/mark_said', json={'text': f'Arigatou {lang}', 'lang': lang})
        body = resp.get_json()
        assert resp.status_code == 200 and body['success'] is True
        assert body['lang_ignored'] is True
    body = _client().post('/api/mark_said', json={'text': 'Hola', 'lang': 'ES'}).get_json()
    assert 'lang_ignored' not in body and body['persisted'] is True
    langs = {c['text']: c['lang'] for c in b._said_phrase_cards_from_store(limit=50)}
    assert langs == {'Arigatou auto': '', 'Arigatou ja-JP!': '', 'Hola': 'es'}


def test_mark_said_store_failure_is_not_reported_as_persisted(said_store):
    _write_store(b.SAID_PHRASES_FILE, {'hola': {'text': 'Hola', 'count': 1}})
    with patch.object(b, '_write_said_phrase_store_locked', return_value=False):
        body = _client().post('/api/mark_said', json={'text': 'Hola'}).get_json()
    assert body['success'] is True and body['persisted'] is False
    assert body['store_warning']


def test_mark_said_emits_said_confirmed_once(said_store):
    sock = b.socketio.test_client(b.app, auth={'token': b.APP_TOKEN})
    try:
        sock.get_received()
        body = {'text': 'Merci', 'lang': 'fr', 'confirmation_id': 'emit-1'}
        assert _client().post('/api/mark_said', json=body).get_json()['success'] is True
        # Tekrar ve eski nesil olay yaymaz.
        assert _client().post('/api/mark_said', json=body).get_json()['duplicate'] is True
        stale = dict(body, confirmation_id='emit-2', instance_id='baska-instance')
        assert _client().post('/api/mark_said', json=stale).status_code == 409
        got = [m for m in sock.get_received() if m['name'] == 'said_confirmed']
        assert len(got) == 1
        payload = got[0]['args'][0]
        assert payload['text'] == 'Merci' and payload['lang'] == 'fr'
        assert payload['confirmation_id'] == 'emit-1'
        assert payload['instance_id'] == b.INSTANCE_ID
        assert payload['conversation_generation'] == b.transcriber._conversation_generation
    finally:
        sock.disconnect()


def test_mark_said_store_write_runs_outside_lifecycle_lock(said_store):
    t = b.transcriber
    entered, gate = threading.Event(), threading.Event()
    real_write = b._write_said_phrase_store_locked

    def gated_write(store):
        entered.set()
        gate.wait(5)
        return real_write(store)

    results = []
    with patch.object(b, '_write_said_phrase_store_locked', side_effect=gated_write):
        th = threading.Thread(target=lambda: results.append(
            _client().post('/api/mark_said', json={'text': 'Danke'}).status_code))
        th.start()
        try:
            assert entered.wait(5)
            lock_free = t._lifecycle_lock.acquire(blocking=False)
            if lock_free:
                t._lifecycle_lock.release()
            assert lock_free, 'kalip deposu yazilirken _lifecycle_lock tutuluyor'
        finally:
            gate.set()
            th.join(5)
    assert results == [200]


def test_seeding_does_not_double_count_new_event(said_store):
    # Depo yok; durum dosyasinda ayni sozden 2 onay olayi var.
    for i in range(2):
        b._append_said_event({'event_id': f'eski-{i}', 'text': 'Gracias', 'after_id': 0,
                              'lang': 'es'})
    assert not os.path.exists(b.SAID_PHRASES_FILE)
    assert _client().post('/api/mark_said', json={'text': 'Gracias', 'lang': 'es'}).status_code == 200
    counts = {c['text']: c['count'] for c in b._said_phrase_cards_from_store(limit=50)}
    assert counts == {'Gracias': 3}

