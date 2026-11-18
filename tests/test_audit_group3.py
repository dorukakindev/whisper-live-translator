"""Denetim grubu 3: AI yapilandirmasi ve kapasite (B22, B23, B09).

B22 — Reddedilen aday anahtar calisan anahtarin yerini aliyordu. Artik aday
      yapilandirmaya dokunmadan denenir, yalniz basarida uygulanir; ag
      kesintisi gecersiz anahtardan ayrilir; art arda iki adaydan sonuncusu
      kazanir.
B23 — Tek cevap istegindeki iki paralel cagri farkli model kullanabiliyordu.
      Artik istek basinda tek ayar goruntusu alinir.
B09 — 30 sn zaman asiminda calisan saglayici islerinin kabul kaydi erken
      birakiliyor, ayni transkript icin ikinci istek iki cagri daha
      baslatabiliyordu. Artik kayit son calisan is bitince birakilir.

Gercek ag/anahtar kullanilmaz; HTTP katmani sahtelenir.
"""
import json
import os
import sys
import tempfile
import threading
import time
from concurrent.futures import as_completed as _real_as_completed
from types import SimpleNamespace
from unittest.mock import patch

import pytest

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, _ROOT)
_TMP = tempfile.mkdtemp(prefix='wlt-audit-g3-')
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
os.environ.setdefault('WHISPER_SPEAKER_PROFILE_FILE', os.path.join(
    _TMP, 'speaker_profiles.json'))

import buyedektir as b  # noqa: E402


def _client():
    c = b.app.test_client()
    c.environ_base['HTTP_X_WHISPER_TOKEN'] = b.APP_TOKEN
    return c


_SAVED_FIELDS = ('response_provider', 'api_key', '_api_key_status', '_verified_api_key',
                 'anthropic_api_key', '_anthropic_api_key_status',
                 '_verified_anthropic_api_key', 'response_model', 'enabled',
                 'last_key_candidate_status')


@pytest.fixture
def responder():
    r = b.transcriber.openai_responder
    saved = {f: getattr(r, f) for f in _SAVED_FIELDS}
    with r._config_lock:
        r.response_provider = 'openai_official'
        r.api_key = 'calisan-anahtar'
        r._verified_api_key = 'calisan-anahtar'
        r._api_key_status = 'valid'
    yield r
    with r._config_lock:
        for f, v in saved.items():
            setattr(r, f, v)


def _resp(status, body=None):
    return SimpleNamespace(status_code=status, text='', json=lambda: body or {})


# ── B22 ──────────────────────────────────────────────────────────────────────
class TestKeyCandidate:
    def test_rejected_candidate_keeps_working_key(self, responder):
        with patch.object(b._http_session, 'post', return_value=_resp(401)):
            r = _client().post('/api/ai_response_config', json={
                'provider': 'openai_official', 'api_key': 'reddedilen'})
        data = r.get_json()
        assert data['success'] is False and data['key_status'] == 'invalid'
        assert responder.api_key == 'calisan-anahtar'
        assert responder._api_key_status == 'valid'
        assert responder.snapshot_response_request()['api_key'] == 'calisan-anahtar'

    def test_network_failure_is_not_invalid_and_keeps_key(self, responder):
        import requests
        with patch.object(b._http_session, 'post',
                          side_effect=requests.ConnectionError('ag yok')):
            assert responder.set_api_key('aday', 'openai_official') is False
        assert responder.last_key_candidate_status == 'unavailable'
        assert responder.api_key == 'calisan-anahtar'
        with patch.object(b._http_session, 'post', return_value=_resp(503)):
            responder.set_api_key('aday', 'openai_official')
        assert responder.last_key_candidate_status == 'unavailable'
        assert responder.api_key == 'calisan-anahtar'

    def test_valid_candidate_applied(self, responder):
        with patch.object(b._http_session, 'post', return_value=_resp(200)):
            assert responder.set_api_key('yeni', 'openai_official') is True
        assert responder.api_key == 'yeni' and responder._api_key_status == 'valid'

    def test_reordered_candidates_last_selection_wins(self, responder):
        first_entered, release_first = threading.Event(), threading.Event()

        def post(url, headers=None, **kw):
            if 'ilk' in headers.get('Authorization', ''):
                first_entered.set()
                release_first.wait(5)
            return _resp(200)
        with patch.object(b._http_session, 'post', side_effect=post):
            results = {}
            th = threading.Thread(target=lambda: results.setdefault(
                'ilk', responder.set_api_key('ilk-aday', 'openai_official')))
            th.start()
            assert first_entered.wait(5)
            results['son'] = responder.set_api_key('son-aday', 'openai_official')
            release_first.set()
            th.join(5)
        assert results == {'ilk': False, 'son': True}
        assert responder.api_key == 'son-aday'
        assert responder.last_key_candidate_status == 'superseded'


# ── B23 ──────────────────────────────────────────────────────────────────────
def _answer_body(tr):
    content = json.dumps({'options': [{'translation': 'Hai ' + tr, 'turkish': tr,
                                       'romanized': 'hay ' + tr}], 'detected_lang': 'ja'})
    return {'choices': [{'message': {'content': content}}]}


class TestSingleConfigPerRequest:
    def test_both_parallel_calls_use_same_model(self, responder):
        with responder._config_lock:
            responder.response_model = 'gpt-5.4-mini'
        models = []
        barrier = threading.Barrier(2, timeout=5)
        lock = threading.Lock()

        def post(url, headers=None, json=None, **kw):
            barrier.wait()          # iki cagri da yuklerini hazirladi
            with lock:
                models.append(json['model'])
                if len(models) == 1:
                    # Istek surerken ayar degisir.
                    responder.set_response_model('gpt-5.4-nano')
            return _resp(200, _answer_body('x%d' % len(models)))

        with patch.object(b._http_session, 'post', side_effect=post), \
                patch.object(b.socketio, 'emit'):
            r = _client().post('/api/generate_ai_response', json={
                'text': 'How are you doing today?', 'mode': 'answer',
                'target_lang': 'ja', 'transcript_id': 'g3-b23'})
        assert r.get_json()['success'] is True
        assert models == ['gpt-5.4-mini', 'gpt-5.4-mini']
        # Sonraki istek yeni ayari kullanir.
        assert responder.snapshot_response_request()['model'] == 'gpt-5.4-nano'


# ── B09 ──────────────────────────────────────────────────────────────────────
class TestTimeoutKeepsReservation:
    def test_running_provider_work_keeps_slot_until_done(self, responder):
        release = threading.Event()
        started = []
        lock = threading.Lock()

        def stub(text, **kw):
            with lock:
                started.append(text[:10])
            release.wait(10)
            return {'response': json.dumps({'options': [
                {'translation': 'Hai', 'turkish': 'Evet', 'romanized': 'hay'}],
                'detected_lang': 'ja'})}

        def short_as_completed(futures, timeout=None):
            return _real_as_completed(futures, timeout=0.3)

        body = {'text': 'Are you coming tonight?', 'mode': 'answer',
                'target_lang': 'ja', 'transcript_id': 'g3-b09'}
        try:
            with patch.object(responder, 'answer_question', stub), \
                    patch.object(b, 'as_completed', short_as_completed), \
                    patch.object(b.socketio, 'emit'):
                r1 = _client().post('/api/generate_ai_response', json=body)
                assert r1.get_json()['success'] is False   # HTTP zamaninda doner
                assert len(started) == 2
                # Saglayici isleri surerken ayni transkript reddedilir.
                r2 = _client().post('/api/generate_ai_response', json=body)
                assert r2.status_code == 409
                assert len(started) == 2, 'eski isler surerken yeni saglayici isi basladi'
                release.set()
                deadline = time.monotonic() + 5
                while b._ai_active_keys and time.monotonic() < deadline:
                    time.sleep(0.02)
                assert not b._ai_active_keys, 'rezervasyon is bitince birakilmadi'
                r3 = _client().post('/api/generate_ai_response', json=body)
                assert r3.get_json()['success'] is True
        finally:
            release.set()

    def test_release_helper_releases_once(self):
        from concurrent.futures import Future
        calls = []
        f1, f2 = Future(), Future()
        f1.set_result(None)        # biri zaten bitmis
        with patch.object(b, '_finish_ai_request', lambda slot: calls.append(slot)):
            b._release_ai_slot_when_done(('k', ''), [f1, f2])
            assert calls == []
            f2.set_result(None)
        assert calls == [('k', '')]
