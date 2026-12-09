"""Y18: secret/.env serve yuzeyi ve token gomme sozlesmesi.

Depo kokundeki hassas/uretilmis dosyalarin (.env, loglar, transkriptler,
profiller, kaynak dosyalar) Flask uzerinden HTTP ile okunamadigini kilitler:
Flask yalniz `static/` klasorunu (safe_join) ve render edilen sablonlari
sunuyor — dosya-sunma route'u yok. Ayrica `/api/*` token kapisi ve
`_page_token()`'in Electron (WHISPER_BACKEND_NONCE) altinda sayfaya token
YAZMAMA sozlesmesi burada regresyon altinda.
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
    b.app.config['TESTING'] = True
    return b.app.test_client()


# Depo kokundeki hicbir dosya HTTP ile sunulmamali — ne hassas dosyalar ne
# kaynak dosyalar. Flask'in varsayilan static klasoru yalniz `static/` dir.
REPO_FILES = [
    '/.env', '/.env.local', '/.env.example',
    '/speaker_profiles.json', '/transcriptions.txt', '/transcriptions.txt.1',
    '/transcriptions.state.jsonl', '/buyedektir.log', '/buyedektir.py',
    '/main.js', '/preload.js', '/requirements.txt', '/config.json',
    '/.gitignore', '/package.json', '/api.txt', '/OPENAI.txt',
]


@pytest.mark.parametrize('path', REPO_FILES)
def test_repo_files_not_served(client, path):
    resp = client.get(path)
    assert resp.status_code == 404, f'{path} servis edildi: {resp.status_code}'


# Static traversal denemeleri: werkzeug safe_join `..` parcalarini bloklar.
# Normalize yonlendirme (308) verilebilir; takip edince 404'e varmali.
TRAVERSAL_PATHS = [
    '/static/../.env',
    '/static/%2e%2e/.env',
    '/static/%2E%2E%2F.env',
    '/static/..%5c.env',
    '/static/%252e%252e/.env',
]


@pytest.mark.parametrize('path', TRAVERSAL_PATHS)
def test_static_traversal_blocked(client, path):
    resp = client.get(path, follow_redirects=True)
    assert resp.status_code in (400, 404), (
        f'{path} traversal engellenmedi: {resp.status_code}'
    )


def test_api_requires_token(client):
    """Token olmayan istek /api/* uzerinden 403 almali (GET dahil)."""
    assert client.get('/api/settings').status_code == 403


def test_page_token_blank_under_nonce(client, monkeypatch):
    """Electron spawn'i (WHISPER_BACKEND_NONCE): sayfaya token yazilmaz.

    Boylece ayni makinedeki bir surec `curl 127.0.0.1:PORT/` cekip HTML'den
    token okuyamaz; renderer tokeni preload IPC'siyle alir.
    """
    monkeypatch.setattr(b, 'BACKEND_NONCE', 'y18-test-nonce')
    assert b._page_token() == ''
    resp = client.get('/')
    assert resp.status_code == 200
    assert b.APP_TOKEN.encode() not in resp.data


def test_page_token_standalone_embeds(monkeypatch):
    """Standalone `python buyedektir.py` calistirmada eski davranis: token
    sayfaya gomulur (localhost gelistirme icin korunan yol)."""
    monkeypatch.setattr(b, 'BACKEND_NONCE', '')
    assert b._page_token() == b.APP_TOKEN


def test_settings_snapshot_has_no_secret_fields(client):
    """`/api/settings` snapshot'i yalniz bilinen zararsiz alanlari tasimali —
    ileride buraya api key/token benzeri bir alan eklenirse kapi duser."""
    resp = client.get('/api/settings', headers={'X-Whisper-Token': b.APP_TOKEN})
    assert resp.status_code == 200
    snapshot = resp.get_json()['settings']
    # discord_mode/discord_revision: Discord modu ayari ve surumu; instance_id:
    # /api/status'ta da yayinlanan backend kimligi (erisim token'i degil).
    assert set(snapshot) == {
        'game_mode', 'silence_duration', 'adaptive_silence',
        'translation_context', 'vad_level', 'partial_enabled',
        'discord_mode', 'discord_revision', 'instance_id',
        'early_cut_enabled',
    }
