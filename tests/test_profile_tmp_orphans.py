"""X6: kalici-state gecici dosya hijyeni.

`save_profiles` yazimi `.{ad}.{tid}.tmp` + os.replace ile yapar; surec
yazim ortasinda SIGKILL yerse yetim tmp artigi kalir (tid adli oldugundan
her crash ayri dosya birakir). Sozlesme: diarizer kurulurken ayni basename'in
yetim tmp'leri supurulur; baska dosyalara dokunulmaz.

PTT/mic akisi hic gecici dosya uretmez (bellek tamponu + np.concatenate) —
bu yuzden supurme kapsami yalnizca profil tmp'leridir.
"""
import json
import os
import sys
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import buyedektir as b  # noqa: E402


@pytest.fixture
def profile_dir(tmp_path, monkeypatch):
    monkeypatch.setenv('WHISPER_SPEAKER_PROFILE_FILE',
                       str(tmp_path / 'speaker_profiles.json'))
    return tmp_path


def _new_diarizer():
    return b.SpeakerDiarizer()


class TestOrphanTmpSweep:
    def test_startup_sweeps_orphan_profile_tmps(self, profile_dir):
        """Crash artigi .speaker_profiles.json.<tid>.tmp kurulusda silinir."""
        orphans = []
        old = time.time() - 3600  # crash artigi: yas esiginin uzerinde
        for tid in (11111, 22222, 33333):
            p = profile_dir / f'.speaker_profiles.json.{tid}.tmp'
            p.write_text('{"names": ', encoding='utf-8')  # yarim kalmis yazim
            os.utime(p, (old, old))
            orphans.append(p)
        _new_diarizer()
        for p in orphans:
            assert not p.exists(), f'yetim tmp supurulmemis: {p.name}'

    def test_sweep_only_touches_matching_basename(self, profile_dir):
        """Baska basename'e ait tmp'ler ve canli profil korunur."""
        foreign = profile_dir / '.other_state.json.7777.tmp'
        foreign.write_text('x', encoding='utf-8')
        # Gercek olmayan ama basename'i benzeyen dosya: benzer ad desen disi.
        near = profile_dir / '.speaker_profiles_extra.json.1.tmp'
        near.write_text('x', encoding='utf-8')
        profile = profile_dir / 'speaker_profiles.json'
        profile.write_text(
            json.dumps({'names': {'SPEAKER_00': 'Ahmet'}}), encoding='utf-8')
        d = _new_diarizer()
        assert d.speaker_names == {'SPEAKER_00': 'Ahmet'}
        assert foreign.exists(), 'yabanci tmp yanlislikla silindi'
        assert near.exists(), 'benzer adli dosya yanlislikla silindi'
        assert profile.exists(), 'profil dosyasi silindi'

    def test_profile_file_itself_never_swept(self, profile_dir):
        """Yetim olmayan tek tmp'ye benzemeyen hedef dosya silinmemeli."""
        profile = profile_dir / 'speaker_profiles.json'
        profile.write_text(
            json.dumps({'names': {'SPEAKER_00': 'Test'}}), encoding='utf-8')
        orphan = profile_dir / '.speaker_profiles.json.42.tmp'
        orphan.write_text('{"names": ', encoding='utf-8')
        old = time.time() - 3600
        os.utime(orphan, (old, old))
        _new_diarizer()
        assert profile.exists()
        assert json.loads(profile.read_text(encoding='utf-8'))['names'] == \
            {'SPEAKER_00': 'Test'}

    def test_save_then_init_keeps_real_file_and_sweeps_stale(self, profile_dir):
        """Normal save sonrasi init, gercek profili korur + eski yetimi siler."""
        d = _new_diarizer()
        d.speaker_names = {'SPEAKER_00': 'K1'}
        d.save_profiles()
        stale = profile_dir / '.speaker_profiles.json.55555.tmp'
        stale.write_text('{"names": ', encoding='utf-8')
        old = time.time() - 3600
        os.utime(stale, (old, old))
        d2 = _new_diarizer()
        assert d2.speaker_names == {'SPEAKER_00': 'K1'}
        assert not stale.exists()

    def test_fresh_tmp_not_swept(self, profile_dir):
        """Taze tmp = muhtemelen eszamanli surecin canli save'i; dokunulmaz."""
        live = profile_dir / '.speaker_profiles.json.99999.tmp'
        live.write_text('{"names": ', encoding='utf-8')  # simdi yaziliyor
        _new_diarizer()
        assert live.exists(), 'canli surecin taze tmp\'si yanlislikla silindi'

    def test_non_numeric_tmp_not_swept(self, profile_dir):
        """'.backup.tmp' gibi sayisal olmayan uzantili dosyalar korunur."""
        backup = profile_dir / '.speaker_profiles.json.backup.tmp'
        backup.write_text('{"names": {"X": "yedek"}}', encoding='utf-8')
        old = time.time() - 3600
        os.utime(backup, (old, old))  # eski de olsa desen disi
        _new_diarizer()
        assert backup.exists(), 'sayisal-olmayan tmp yanlislikla silindi'


class TestPttNoTempFiles:
    """PTT akisi diske hic gecici dosya yazmaz (bellek tamponu)."""

    def test_ptt_flow_creates_no_files_in_cwd(self, tmp_path, monkeypatch):
        """ptt_mic stop yolu dosya yazmaz — yetim-dosya riski yok."""
        monkeypatch.setenv('WHISPER_SPEAKER_PROFILE_FILE',
                           str(tmp_path / 'speaker_profiles.json'))
        client = b.app.test_client()
        headers = {'X-Whisper-Token': b.APP_TOKEN}
        cwd_before = set(os.listdir('.'))
        # Kayit olmadan stop: erken cikis; dosya dokunusu hic olmamali.
        r = client.post('/api/ptt_mic',
                        json={'active': False, 'recording_id': 'x6-probe'},
                        headers=headers)
        assert r.status_code == 200
        assert set(os.listdir('.')) == cwd_before, \
            'ptt_mic calisma dizininde dosya birakti'
        assert list(tmp_path.iterdir()) == [], \
            'ptt_mic profil dizininde dosya birakti'
