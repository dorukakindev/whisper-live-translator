"""Y19 (backend tarafi): transkript deposu buyume siniri sozlesmesi.

Frontend DOM'u MAX_DOM_ITEMS=100'de tutuyor; backend'in bellekteki kayit
listesi `transcriptions` deque(maxlen=1000) ile sinirli. Bu sinir kaldirilirsa
ya da kayitlar baska bir sinirsiz kaba tasinirsa uzun oturumlarda backend
bellegi ve `/api/transcriptions` snapshot boyutu sinirsiz buyur — burada
kilitli.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import buyedektir as b  # noqa: E402
import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _preserve_transcriptions():
    """Singleton deque'in icini testler arasinda sizdirmaz hale getir."""
    t = b.transcriber
    with t._lifecycle_lock:
        saved = list(t.transcriptions)
    yield
    with t._lifecycle_lock:
        t.transcriptions.clear()
        t.transcriptions.extend(saved)


def _record(rid):
    return {
        'id': rid, 'revision': 0, 'text': f'satir {rid}', 'source': 'system',
        'timestamp': '12:00:00',
    }


def test_transcriptions_deque_is_bounded():
    """Kayit kabi deque maxlen ile sinirli olmali — sinirsiz listeleme yok."""
    maxlen = b.transcriber.transcriptions.maxlen
    assert maxlen is not None and 0 < maxlen <= 10000, (
        f'transcriptions deque sinirsiz veya asiri buyuk: maxlen={maxlen}'
    )


def test_snapshot_bounded_under_flood():
    """Kapasiteyi asan ekleme sonrasi snapshot boyutu maxlen'i asmamali."""
    t = b.transcriber
    maxlen = t.transcriptions.maxlen
    with t._lifecycle_lock:
        for i in range(maxlen + 5000):
            t.transcriptions.append(_record(i))
        assert len(t.transcriptions) == maxlen
    snapshot = t.get_transcriptions_snapshot()
    assert len(snapshot) == maxlen
    # En yeni kayitlar tutulmali (en eski atilir — canli gorunum icin dogru yon)
    assert snapshot[-1]['id'] == maxlen + 5000 - 1
    assert snapshot[0]['id'] == 5000


def test_snapshot_limit_contract():
    """`limit` parametresi son N kaydi donmeli; /api/transcriptions icin
    tek seferde giden veri boyutu boylece kontrol altinda."""
    t = b.transcriber
    with t._lifecycle_lock:
        for i in range(50):
            t.transcriptions.append(_record(100000 + i))
    tail = t.get_transcriptions_snapshot(limit=10)
    assert [r['id'] for r in tail] == list(range(100040, 100050))
