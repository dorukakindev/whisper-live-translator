"""Girdi sertlestirme regresyonlari (2026-10-12 denetimi).

Kapsam:
- ASCII disi uygulama tokeni 500/istisna degil 403/ret uretmeli.
- Hashlenemeyen JSON degerleri (liste/sozluk) model/mod/ton alanlarinda 500
  degil 400 veya success:false uretmeli.
- Bool alanlari kati: 'false' string'i sessizce True sayilmamali.
- .env yer tutuculari gercek anahtar sayilmamali; DEEPL_API_KEY okunmali.
- OPENAI_BASE_URL ornek alan adi (reseller.example.com) kullanilmamali.
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import buyedektir as b  # noqa: E402


@pytest.fixture
def client():
    return b.app.test_client()


def _headers():
    return {'X-Whisper-Token': b.APP_TOKEN}


class TestTokenComparison:
    def test_non_ascii_http_token_is_rejected_not_crashing(self, client):
        weird = 'ş'.encode('utf-8').decode('latin-1')
        resp = client.get('/api/status', headers={'X-Whisper-Token': weird})
        assert resp.status_code == 403

    def test_valid_token_still_accepted(self, client):
        assert client.get('/api/status', headers=_headers()).status_code == 200

    def test_token_matches_helper(self):
        assert b._app_token_matches(b.APP_TOKEN)
        assert not b._app_token_matches('şifre')
        assert not b._app_token_matches(None)
        assert not b._app_token_matches('')

    def test_non_ascii_socket_auth_refused(self):
        sc = b.socketio.test_client(b.app, auth={'token': 'şifre'})
        assert not sc.is_connected()

    def test_valid_socket_auth_connects(self):
        sc = b.socketio.test_client(b.app, auth={'token': b.APP_TOKEN})
        try:
            assert sc.is_connected()
        finally:
            if sc.is_connected():
                sc.disconnect()


UNHASHABLE = [[], ['a'], {}, {'a': 1}]


class TestUnhashableValues:
    @pytest.mark.parametrize('value', UNHASHABLE)
    @pytest.mark.parametrize('route', ['/api/ai_response_model', '/api/ai_translation_model'])
    def test_model_routes(self, client, route, value):
        resp = client.post(route, json={'model': value}, headers=_headers())
        assert resp.status_code < 500
        assert resp.get_json()['success'] is False

    @pytest.mark.parametrize('value', UNHASHABLE)
    @pytest.mark.parametrize('field', ['mode', 'tone', 'response_length'])
    def test_generate_ai_response_fields(self, client, field, value):
        body = {'text': 'merhaba nasılsın', 'mode': 'answer', 'target_lang': 'ja', field: value}
        resp = client.post('/api/generate_ai_response', json=body, headers=_headers())
        assert resp.status_code == 400

    def test_set_model_rejects_non_string(self):
        responder = b.transcriber.openai_responder
        assert responder.set_model(['gpt-4.1-mini']) is False
        assert responder.set_response_model({'x': 1}) is False


class TestStrictBooleans:
    @pytest.mark.parametrize('route,field', [
        ('/api/partial_toggle', 'enabled'),
        ('/api/cheap_mode', 'enabled'),
        ('/api/speaker_settings', 'enabled'),
        ('/api/pause', 'paused'),
        ('/api/ptt_mic', 'active'),
        ('/api/load_model', 'use_cpu'),
    ])
    @pytest.mark.parametrize('value', ['false', 'true', 0, 1, None, []])
    def test_non_bool_rejected(self, client, route, field, value):
        body = {field: value}
        if route == '/api/load_model':
            body['model'] = 'tiny'
        before_partial = b.transcriber.partial_enabled
        before_cheap = b.transcriber.openai_responder.cheap_mode
        resp = client.post(route, json=body, headers=_headers())
        assert resp.status_code == 400, (route, value, resp.get_json())
        assert b.transcriber.partial_enabled == before_partial
        assert b.transcriber.openai_responder.cheap_mode == before_cheap

    def test_bool_values_still_work(self, client):
        before = b.transcriber.partial_enabled
        try:
            resp = client.post('/api/partial_toggle', json={'enabled': False}, headers=_headers())
            assert resp.status_code == 200 and resp.get_json()['enabled'] is False
            assert b.transcriber.partial_enabled is False
            resp = client.post('/api/cheap_mode', json={'enabled': True}, headers=_headers())
            assert resp.get_json()['enabled'] is True
        finally:
            b.transcriber.partial_enabled = before
            b.transcriber.openai_responder.cheap_mode = False

    def test_missing_field_is_rejected(self, client):
        before = b.transcriber.openai_responder.cheap_mode
        try:
            b.transcriber.openai_responder.cheap_mode = True
            resp = client.post('/api/cheap_mode', json={}, headers=_headers())
            # Eksik alan ucuz modu sessizce kapatmaz.
            assert resp.status_code == 400
            assert b.transcriber.openai_responder.cheap_mode is True
        finally:
            b.transcriber.openai_responder.cheap_mode = before


class TestEnvPlaceholders:
    @pytest.mark.parametrize('value', [
        'your-openai-api-key-here', 'your-deepl-api-key-here',
        'your-huggingface-token-here', 'YOUR_KEY', '<api-key>', 'changeme',
        '  ', '', '""', 'xxxx',
    ])
    def test_placeholder_values_ignored(self, monkeypatch, value):
        monkeypatch.setenv('WHISPER_TEST_SECRET', value)
        assert b._env_secret('WHISPER_TEST_SECRET') is None

    @pytest.mark.parametrize('value', ['sk-proj-abc123', 'hf_ABCdef123', 'abc:fx'])
    def test_real_values_kept(self, monkeypatch, value):
        monkeypatch.setenv('WHISPER_TEST_SECRET', f'  {value} ')
        assert b._env_secret('WHISPER_TEST_SECRET') == value

    def test_example_env_has_no_live_placeholders(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(os.path.join(root, '.env.example'), encoding='utf-8') as fh:
            for raw in fh:
                line = raw.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                name, value = line.split('=', 1)
                if name.endswith(('_KEY', '_TOKEN')):
                    assert value == '', f'{name} ornek dosyada bos olmali'
                assert 'example.com' not in value, line

    def test_transcriber_ignores_placeholders_and_reads_deepl(self, monkeypatch):
        monkeypatch.setenv('OPENAI_API_KEY', 'your-openai-api-key-here')
        monkeypatch.setenv('ANTHROPIC_API_KEY', 'your-anthropic-key-here')
        monkeypatch.setenv('HF_TOKEN', 'your-huggingface-token-here')
        monkeypatch.setenv('DEEPL_API_KEY', 'real-deepl-key:fx')
        t = b.WhisperWebTranscriber()
        try:
            assert t.openai_responder.api_key is None
            assert t.openai_responder.anthropic_api_key is None
            assert t.diarizer.hf_token is None
            assert t.translator.api_key == 'real-deepl-key:fx'
        finally:
            for ex in (t.translate_executor, t.diarize_executor, t._partial_executor):
                ex.shutdown(wait=False)


class TestResellerUrlPlaceholder:
    @pytest.mark.parametrize('url', [
        'https://reseller.example.com/', 'https://example.org/v1',
        'https://api.example/', 'https://foo.invalid', 'https://x.test/v1',
    ])
    def test_reserved_hosts_fall_back(self, url):
        assert b._normalize_openai_chat_url(url) == b._DEFAULT_OPENAI_CHAT_URL

    def test_real_host_kept(self):
        assert (b._normalize_openai_chat_url('https://api.reseller-real.com/v1')
                == 'https://api.reseller-real.com/v1/chat/completions')
