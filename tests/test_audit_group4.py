"""Denetim grubu 4: sayac, API sozlesmesi ve kalicilik (B05, B08, B12, B13, B19).

B05 — Sifirlama oncesi baslayan AI cagrisinin tokenlari yeni sayaca yaziliyordu.
B08 — bool("false") True oldugu icin metin degerler ayarlari tersine ceviriyordu.
B12 — Model/Start girdilerindeki liste/nesne 500 uretiyordu.
B13 — Ceviri failed/skipped durumu diske yazilmadigi icin restart'ta kayboluyordu.
B19 — Model yokken mikrofon kaydi basariyla baslatilabiliyordu.

B06/B07 (SRT zaman ekseni) istemci testi: test_transcript_export.js.
Gercek ses aygiti, ag veya API anahtari kullanilmaz.
"""
import json
import os
import sys
from types import SimpleNamespace
from unittest.mock import patch

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import test_audit_group1 as g1  # noqa: E402

b = g1.b
_client = g1._client
state_path = g1.state_path
clear_env = g1.clear_env
mic_env = g1.mic_env


# ── B05 ──────────────────────────────────────────────────────────────────────
@pytest.fixture
def responder():
    r = b.transcriber.openai_responder
    saved = (r.response_provider, r.api_key, dict(r.session_tokens))
    with r._config_lock:
        r.response_provider = 'openai_official'
        r.api_key = 'sahte-anahtar'
    yield r
    with r._config_lock:
        r.response_provider, r.api_key = saved[0], saved[1]
    with r._token_lock:
        r.session_tokens = saved[2]


def _usage_response(prompt, completion):
    body = {'choices': [{'message': {'content': 'tamam'}}],
            'usage': {'prompt_tokens': prompt, 'completion_tokens': completion,
                      'total_tokens': prompt + completion}}
    return SimpleNamespace(status_code=200, text='', json=lambda: body)


class TestTokenCounterGeneration:
    def test_usage_before_clear_not_added_to_new_counter(self, clear_env, responder):
        def post(*a, **k):
            # Saglayici yaniti donmeden once kullanici Temizle'ye basar.
            assert _client().post('/api/clear').status_code == 200
            return _usage_response(7, 3)
        with patch.object(b._http_session, 'post', side_effect=post):
            assert responder.answer_question('merhaba')['response'] == 'tamam'
        assert responder.session_tokens['total'] == 0
        usage_events = [d for n, d in clear_env.events if n == 'ai_token_usage']
        assert usage_events and usage_events[-1]['total'] == 0

    def test_current_counter_still_counts(self, clear_env, responder):
        _client().post('/api/clear')
        with patch.object(b._http_session, 'post', return_value=_usage_response(7, 3)):
            responder.answer_question('merhaba')
            responder.answer_question('merhaba')
        assert responder.session_tokens['total'] == 20


# ── B08 ──────────────────────────────────────────────────────────────────────
class TestStrictBooleans:
    @pytest.mark.parametrize('bad', ['false', 'true', 0, 1, [], {}, None])
    def test_cheap_mode_rejects_non_bool(self, bad):
        r = b.transcriber.openai_responder
        before = r.cheap_mode
        resp = _client().post('/api/cheap_mode', json={'enabled': bad})
        assert resp.status_code == 400
        assert r.cheap_mode == before

    def test_cheap_mode_bool_and_missing(self):
        r = b.transcriber.openai_responder
        before = r.cheap_mode
        try:
            assert _client().post('/api/cheap_mode', json={'enabled': True}).get_json()['enabled'] is True
            # Eksik alan artik sessizce kapatmaz: 400 ve deger korunur.
            assert _client().post('/api/cheap_mode', json={}).status_code == 400
            assert r.cheap_mode is True
        finally:
            r.cheap_mode = before

    def test_ptt_mic_string_active_has_no_side_effect(self, mic_env):
        resp = _client().post('/api/ptt_mic', json={
            'active': 'false', 'recording_id': 'b08', 'target_lang': 'en'})
        assert resp.status_code == 400
        assert mic_env.fake.start_calls == 0 and mic_env.fake.stop_calls == 0
        assert g1._slot_value() == 2

    def test_load_model_string_use_cpu_rejected(self):
        with patch.object(b.transcriber, 'load_model') as load:
            resp = _client().post('/api/load_model', json={'model': 'tiny', 'use_cpu': 'false'})
        assert resp.status_code == 400
        load.assert_not_called()

    def test_speaker_settings_string_rejected(self):
        before = b.transcriber.diarizer.enabled
        resp = _client().post('/api/speaker_settings', json={'enabled': 'false'})
        assert resp.status_code == 400
        assert b.transcriber.diarizer.enabled == before


# ── B12 ──────────────────────────────────────────────────────────────────────
class TestControlledValidation:
    @pytest.mark.parametrize('route', ['/api/ai_response_model', '/api/ai_translation_model'])
    @pytest.mark.parametrize('bad', [[], {}, 1, True])
    def test_model_routes_400_not_500(self, route, bad):
        r = b.transcriber.openai_responder
        before = (r.model, r.response_model, r.anthropic_response_model)
        resp = _client().post(route, json={'model': bad})
        assert resp.status_code == 400 and resp.get_json()['success'] is False
        assert (r.model, r.response_model, r.anthropic_response_model) == before

    @pytest.mark.parametrize('body', [
        {'settings': [1]}, {'settings': 'x'}, {'device_id': 'abc'}, {'device_id': True},
        {'device_id': []}, {'whisper_language': ['tr']}, {'whisper_language': 'xx'},
        {'speaker_diarization': 'false'}, {'capture_mode': 'both'}, {'capture_mode': None},
    ])
    def test_start_rejects_bad_fields_without_side_effect(self, body):
        with patch.object(b.transcriber, 'start_capture') as start:
            resp = _client().post('/api/start', json=body)
        assert resp.status_code == 400, resp.get_json()
        start.assert_not_called()

    def test_start_accepts_valid_payload(self):
        with patch.object(b.transcriber, 'start_capture', return_value=(True, None, 5)) as start:
            resp = _client().post('/api/start', json={
                'device_id': '3', 'settings': {'vad_level': 2}, 'whisper_language': 'ja',
                'speaker_diarization': False, 'capture_mode': 'mic'})
        assert resp.get_json()['success'] is True
        start.assert_called_once_with(3, {'vad_level': 2}, 'ja', False, 'mic')


# ── B13 ──────────────────────────────────────────────────────────────────────
class TestTerminalStatusPersisted:
    @pytest.mark.parametrize('status', ['failed', 'skipped'])
    def test_terminal_status_survives_restart(self, clear_env, status):
        t = clear_env.t
        with t._lifecycle_lock:
            t._next_transcription_id += 1
            rec = g1._record(t._next_transcription_id, 'cevrilecek',
                             translation_status='pending')
            t.transcriptions.append(rec)
            b._append_transcript_state(rec)
        assert t._set_translation_status(rec['id'], status, t._session_id,
                                         t._result_generation, 0) is True
        restored = {r['id']: r for r in b._load_transcript_state()}
        assert restored[rec['id']]['translation_status'] == status

    def test_stale_session_does_not_persist(self, clear_env):
        t = clear_env.t
        with t._lifecycle_lock:
            t._next_transcription_id += 1
            rec = g1._record(t._next_transcription_id, 'x', translation_status='pending')
            t.transcriptions.append(rec)
            b._append_transcript_state(rec)
        assert t._set_translation_status(rec['id'], 'failed', t._session_id + 99,
                                         t._result_generation, 0) is False
        restored = {r['id']: r for r in b._load_transcript_state()}
        assert 'translation_status' not in restored[rec['id']]

    def test_pending_not_persisted(self, clear_env):
        t = clear_env.t
        with t._lifecycle_lock:
            t._next_transcription_id += 1
            rec = g1._record(t._next_transcription_id, 'x')
            t.transcriptions.append(rec)
            b._append_transcript_state(rec)
        t._set_translation_status(rec['id'], 'translating', t._session_id,
                                  t._result_generation, 0)
        b._flush_data_writer()
        lines = [json.loads(x) for x in open(b.TRANSCRIPT_STATE_FILE, encoding='utf-8') if x.strip()]
        assert all(line.get('translation_status') != 'translating' for line in lines)


# ── B19 ──────────────────────────────────────────────────────────────────────
class TestMicRequiresModel:
    def test_no_model_rejected_before_device(self, mic_env):
        mic_env.t.current_model = None
        resp = _client().post('/api/ptt_mic', json={
            'active': True, 'recording_id': 'b19', 'target_lang': 'en'})
        assert resp.status_code == 409
        data = resp.get_json()
        assert data['success'] is False and data['model_missing'] is True
        assert mic_env.fake.start_calls == 0
        assert g1._slot_value() == 2
        assert mic_env.mr._job_slot_reserved is False

    def test_model_ready_starts(self, mic_env):
        resp = _client().post('/api/ptt_mic', json={
            'active': True, 'recording_id': 'b19-ok', 'target_lang': 'en'})
        assert resp.status_code == 200 and mic_env.fake.start_calls == 1
        _client().post('/api/ptt_mic', json={
            'active': False, 'recording_id': 'b19-ok', 'target_lang': 'en'})
        g1._drain_mic_executor()
