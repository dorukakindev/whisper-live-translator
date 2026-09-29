"""X5: /api/update_settings eszamanli yazma yarisi sozlesmesi.

`update_settings` birden fazla alani (adaptive_silence, translation_context,
silence_duration, vad + vad_level) tek tek yazar; `get_settings_snapshot` ve
`get_capture_profile` bunlari okur. Sozlesme: bu yazma/okuma yollari ayni
`_settings_lock` uzerinde serilesmeli — aksi halde eszamanli iki POST'un
atamalari ic ice gecip `self.vad` ile `self.vad_level` arasinda KALICI
yirtik cift birakabilir (motor seviye 3 calisirken snapshot 1 raporlar).
"""
import os
import sys
import threading
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import buyedektir as b  # noqa: E402


@pytest.fixture(autouse=True)
def _restore_settings():
    """Singleton ayarlarin ve VAD nesnesinin testler arasinda sizmasini onle."""
    t = b.transcriber
    fields = ('silence_duration', 'adaptive_silence', 'translation_context',
              'vad', 'vad_level', 'game_mode', 'partial_enabled')
    with t._settings_lock:
        saved = {name: getattr(t, name) for name in fields}
    yield
    with t._settings_lock:
        for name, value in saved.items():
            setattr(t, name, value)


def _join_with_timeout(thread, seconds=2.0):
    thread.start()
    thread.join(seconds)
    return not thread.is_alive()


class TestSettingsLockContract:
    """Ayar yazma/okuma yollari _settings_lock uzerinde serilesmeli."""

    def test_snapshot_blocked_while_settings_lock_held(self):
        t = b.transcriber
        lock = getattr(t, '_settings_lock', None)
        assert lock is not None, (
            'Transcriber._settings_lock yok — ayar yazma/okuma seri degil'
        )
        done = threading.Event()
        errors = []

        def reader():
            try:
                t.get_settings_snapshot()
                done.set()
            except Exception as e:  # pragma: no cover - teshis icin
                errors.append(e)
                done.set()

        lock.acquire()
        try:
            th = threading.Thread(target=reader)
            th.start()
            time.sleep(0.3)
            assert not done.is_set(), (
                'get_settings_snapshot kilidi tutarken dondu — okuma '
                'yazmayla serilesmiyor (yirtik okuma mumkun)'
            )
        finally:
            lock.release()
        th.join(2)
        assert done.is_set(), 'kilit birakildi ama snapshot tamamlanmadi'
        assert not errors, f'snapshot hatasi: {errors}'

    def test_update_settings_blocked_while_settings_lock_held(self):
        t = b.transcriber
        lock = getattr(t, '_settings_lock', None)
        assert lock is not None
        done = threading.Event()

        def writer():
            t.update_settings({'silence_duration': 1.5})
            done.set()

        lock.acquire()
        try:
            th = threading.Thread(target=writer)
            th.start()
            time.sleep(0.3)
            assert not done.is_set(), (
                'update_settings kilidi tutarken calisti — yazmalar seri degil'
            )
        finally:
            lock.release()
        th.join(2)
        assert done.is_set()

    def test_capture_profile_blocked_while_settings_lock_held(self):
        t = b.transcriber
        lock = getattr(t, '_settings_lock', None)
        assert lock is not None
        done = threading.Event()

        def reader():
            t.get_capture_profile()
            done.set()

        lock.acquire()
        try:
            th = threading.Thread(target=reader)
            th.start()
            time.sleep(0.3)
            assert not done.is_set(), (
                'get_capture_profile kilidi tutarken dondu'
            )
        finally:
            lock.release()
        th.join(2)
        assert done.is_set()


class TestVadPairConsistency:
    """Eszamanli vad_level guncellemelerinde self.vad ile self.vad_level
    ayni istegin degerini gostermeli (yirtik cift yasak)."""

    def test_concurrent_vad_updates_end_consistent(self, monkeypatch):
        t = b.transcriber

        class _FakeVad:
            def __init__(self, level):
                self.level = level

            def is_speech(self, *a, **k):
                return True

        monkeypatch.setattr(b.webrtcvad, 'Vad', _FakeVad)

        errors = []

        def upd(level):
            try:
                # Tek istegin iki atamasi (vad + vad_level) kilitle serilesecek
                # sekilde tekrar tekrar calistirilir.
                for _ in range(200):
                    t.update_settings({'vad_level': level})
            except Exception as e:
                errors.append(e)

        t1 = threading.Thread(target=upd, args=(1,))
        t2 = threading.Thread(target=upd, args=(3,))
        t1.start(); t2.start()
        t1.join(10); t2.join(10)
        assert not t1.is_alive() and not t2.is_alive()
        assert not errors, f'update_settings hatasi: {errors}'
        snap = t.get_settings_snapshot()
        assert snap['vad_level'] == t.vad.level, (
            f"yirtik cift: snapshot vad_level={snap['vad_level']} "
            f'ama motor Vad(level={t.vad.level}) kullaniyor'
        )

    def test_partial_toggle_uses_settings_lock(self):
        """partial_enabled yazmasi da ayni kilidi kullanmali (ayni sozlesme)."""
        t = b.transcriber
        lock = getattr(t, '_settings_lock', None)
        assert lock is not None
        client = b.app.test_client()
        headers = {'X-Whisper-Token': b.APP_TOKEN}
        done = threading.Event()

        def poster():
            client.post('/api/partial_toggle',
                        json={'enabled': True}, headers=headers)
            done.set()

        lock.acquire()
        try:
            th = threading.Thread(target=poster)
            th.start()
            time.sleep(0.5)
            assert not done.is_set(), (
                '/api/partial_toggle kilidi tutarken yazdi — '
                'partial_enabled ayar kilidinin disinda'
            )
        finally:
            lock.release()
        th.join(5)
        assert done.is_set()
