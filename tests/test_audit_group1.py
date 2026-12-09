"""Denetim grubu 1: gecmisin dayanikliligi (B10, B11, B15).

B10 — transcriptions.state.jsonl 5 MiB sinirinda log gibi .1'e dondurulup
      loader yalniz aktif dosyayi okudugu icin restart'ta gecmis eksik
      geliyordu (700 kayittan 49'u). Artik sinirda dosya, guncel durumun
      (id basina son revizyon, clear sonrasi) atomik snapshot'iyla yeniden
      yaziliyor.
B11 — clear isareti diske yazilamazsa /api/clear 200/success donuyor,
      restart eski kayitlari geri getiriyordu. Artik basarisizlik iletiliyor
      ve bellek/disk tutarli kaliyor (bellek de temizlenmiyor).
B15 — Clear oncesi baslayan mikrofon kaydi bitiste guncel nesli
      sahipleniyordu. Artik kayit baslangic nesline bagli; nesil degistiyse
      ses atilir, slot bir kez birakilir. ASR sonrasi da nesil yeniden
      denetlenir ki temizlenmis is icin ceviri saglayicisi cagrilmasin.

Gercek ses aygiti, ag veya API anahtari kullanilmaz.
"""
import json
import os
import stat
import sys
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, _ROOT)
_TMP = tempfile.mkdtemp(prefix='wlt-audit-g1-')
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
os.environ.setdefault('WHISPER_SPEAKER_PROFILE_FILE', os.path.join(
    _TMP, 'speaker_profiles.json'))

import numpy as np  # noqa: E402
import pytest  # noqa: E402

import buyedektir as b  # noqa: E402


def _client():
    c = b.app.test_client()
    c.environ_base['HTTP_X_WHISPER_TOKEN'] = b.APP_TOKEN
    return c


def _record(rid, text='merhaba', revision=0, **extra):
    rec = {
        'id': rid, 'revision': revision, 'text': text, 'source': 'system',
        'timestamp': '12:00:00', 'date': '2026-11-18',
        'model_language': 'EN', 'instance_id': 'eski-instance',
    }
    rec.update(extra)
    return rec


def _loaded_ids():
    return [r['id'] for r in b._load_transcript_state()]


@pytest.fixture
def state_path(tmp_path, monkeypatch):
    path = tmp_path / 'transcriptions.state.jsonl'
    monkeypatch.setattr(b, 'TRANSCRIPT_STATE_FILE', str(path))
    monkeypatch.setattr(b, '_state_compacted_bytes', 0, raising=False)
    return path


# ─────────────────────────────────────────────────────────────────────────────
# B10 — durum dosyasi sikistirmasi
# ─────────────────────────────────────────────────────────────────────────────
class TestStateCompaction:
    def test_default_limit_restores_all_records(self, state_path):
        # Raporun kanit senaryosu: varsayilan 5 MiB, 700 sentetik kayit
        # (4.000 kaynak + 4.000 ceviri karakteri). Eskiden yalniz 49 donerdi.
        assert b.TRANSCRIPT_MAX_BYTES == 5 * 1024 * 1024
        src, tr = 'k' * 4000, 't' * 4000
        for rid in range(1, 701):
            b._append_transcript_state(_record(
                rid, src, translation=tr, translation_status='done'))
        b._flush_data_writer()
        assert state_path.stat().st_size <= b.TRANSCRIPT_MAX_BYTES * 2
        assert not os.path.exists(str(state_path) + '.1')
        assert _loaded_ids() == list(range(1, 701))

    def test_many_revisions_keep_latest(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 2000)
        for rid in (1, 2, 3):
            b._append_transcript_state(_record(rid, 'x' * 50))
        for rev in range(1, 80):
            b._append_transcript_state(_record(2, 'duzeltme %d' % rev, revision=rev))
        records = b._load_transcript_state()
        assert [r['id'] for r in records] == [1, 2, 3]
        assert records[1]['revision'] == 79
        assert records[1]['text'] == 'duzeltme 79'
        # Sikistirma gercekten oldu: dosya her revizyonu tutmuyor.
        b._flush_data_writer()
        assert state_path.stat().st_size < 4000

    def test_clear_before_compaction_not_resurrected(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 1500)
        for rid in (1, 2, 3):
            b._append_transcript_state(_record(rid, 'eski' * 20))
        b._mark_transcript_state_cleared()
        for rid in range(4, 30):
            b._append_transcript_state(_record(rid, 'yeni' * 20))
        assert _loaded_ids() == list(range(4, 30))

    def test_clear_after_compaction(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 1500)
        for rid in range(1, 30):
            b._append_transcript_state(_record(rid, 'eski' * 20))
        b._mark_transcript_state_cleared()
        assert _loaded_ids() == []
        b._append_transcript_state(_record(30, 'yeni'))
        assert _loaded_ids() == [30]

    def test_truncated_last_line_tolerated(self, state_path):
        b._append_transcript_state(_record(1, 'bir'))
        b._flush_data_writer()
        with open(state_path, 'ab') as f:
            f.write(b'{"id": 2, "text": "yari')  # crash: satir sonu yok
        b._append_transcript_state(_record(3, 'uc'))
        records = b._load_transcript_state()
        assert [r['id'] for r in records] == [1, 3]
        assert records[1]['text'] == 'uc'

    def test_truncated_line_during_compaction(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 800)
        b._append_transcript_state(_record(1, 'bir'))
        b._flush_data_writer()
        with open(state_path, 'ab') as f:
            f.write(b'{"id": 2, "text": "yari')
        for rid in range(3, 15):
            b._append_transcript_state(_record(rid, 'z' * 40))
        assert _loaded_ids() == [1] + list(range(3, 15))

    def test_locked_file_replace_failure_keeps_data(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 1500)

        def locked_replace(src, dst):
            raise PermissionError(32, 'dosya baska surec tarafindan kullaniliyor')

        monkeypatch.setattr(b.os, 'replace', locked_replace)
        for rid in range(1, 40):
            b._append_transcript_state(_record(rid, 'kilit' * 10))
        assert _loaded_ids() == list(range(1, 40))
        leftovers = [n for n in os.listdir(state_path.parent)
                     if n != state_path.name]
        assert leftovers == [], leftovers

    def test_legacy_rotated_backup_merged_once(self, state_path):
        # Eski surumun biraktigi .1 + aktif dosya, tek bir log gibi okunur.
        legacy = str(state_path) + '.1'
        with open(legacy, 'w', encoding='utf-8', newline='\n') as f:
            for rid in (1, 2):
                f.write(json.dumps(_record(rid)) + '\n')
        b._append_transcript_state(_record(3))
        assert _loaded_ids() == [1, 2, 3]

    def test_legacy_backup_respects_newer_clear(self, state_path):
        legacy = str(state_path) + '.1'
        with open(legacy, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(_record(1)) + '\n')
        b._mark_transcript_state_cleared()
        b._append_transcript_state(_record(5))
        assert _loaded_ids() == [5]

    def test_compaction_absorbs_legacy_backup(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 1200)
        legacy = str(state_path) + '.1'
        with open(legacy, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(_record(1, 'eski yedek')) + '\n')
        for rid in range(2, 25):
            b._append_transcript_state(_record(rid, 'w' * 40))
        b._flush_data_writer()
        assert not os.path.exists(legacy)
        assert _loaded_ids() == list(range(1, 25))

    def test_restart_matches_memory(self, state_path, monkeypatch):
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 3000)
        before = {}
        for rid in range(1, 60):
            rec = _record(rid, 'kayit %d' % rid)
            b._append_transcript_state(rec)
            before[rid] = rec
            if rid % 7 == 0:
                rec = dict(rec, translation='ceviri', translation_status='done',
                           revision=1)
                b._append_transcript_state(rec)
                before[rid] = rec
        t = b.WhisperWebTranscriber()
        after = {r['id']: r for r in t.transcriptions}
        assert sorted(after) == sorted(before)
        for rid, rec in before.items():
            assert after[rid].get('translation') == rec.get('translation')
            assert after[rid]['revision'] == rec['revision']

    def test_text_log_rotation_unchanged(self, tmp_path, monkeypatch):
        # Insan-okunur transcriptions.txt log rotasyonu korunur.
        path = tmp_path / 'transcriptions.txt'
        monkeypatch.setattr(b, 'TRANSCRIPT_FILE', str(path))
        monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 100)
        b._append_transcript('a' * 80 + '\n')
        b._append_transcript('b' * 80 + '\n')
        b._flush_data_writer()
        assert os.path.exists(str(path) + '.1')
        assert path.read_text(encoding='utf-8') == 'b' * 80 + '\n'


# ─────────────────────────────────────────────────────────────────────────────
# B11 — kalici clear basarisizligi
# ─────────────────────────────────────────────────────────────────────────────
class _ClearState:
    """transcriber singleton'inin clear'in dokundugu alanlarini sakla/geri yukle."""

    def __init__(self):
        self.t = b.transcriber

    def __enter__(self):
        t = self.t
        with t._lifecycle_lock:
            self.saved = {
                'transcriptions': list(t.transcriptions),
                'turns': list(t.conversation_turns),
                'context': list(t.context_buffer),
                'next_id': t._next_transcription_id,
                'stats': dict(t.stats),
                'model': t.current_model,
                'is_running': t.is_running,
            }
            t.transcriptions.clear()
            t.conversation_turns.clear()
            t.context_buffer.clear()
        return self

    def __exit__(self, *exc):
        t = self.t
        with t._lifecycle_lock:
            t.transcriptions.clear()
            t.transcriptions.extend(self.saved['transcriptions'])
            t.conversation_turns.clear()
            t.conversation_turns.extend(self.saved['turns'])
            t.context_buffer.clear()
            t.context_buffer.extend(self.saved['context'])
            t._next_transcription_id = self.saved['next_id']
            t.stats.clear()
            t.stats.update(self.saved['stats'])
            t.current_model = self.saved['model']
            t.is_running = self.saved['is_running']


@pytest.fixture
def clear_env(state_path, tmp_path, monkeypatch):
    monkeypatch.setattr(b, 'TRANSCRIPT_FILE', str(tmp_path / 't.txt'))
    events = []
    monkeypatch.setattr(b.socketio, 'emit',
                        lambda name, data=None, **kw: events.append((name, data)))
    with _ClearState() as st:
        yield SimpleNamespace(t=st.t, path=state_path, events=events)


def _seed_history(t, count=2):
    with t._lifecycle_lock:
        for _ in range(count):
            t._next_transcription_id += 1
            rec = _record(t._next_transcription_id, 'ozel icerik %d' % t._next_transcription_id)
            t.transcriptions.append(rec)
            b._append_transcript_state(rec)
            t.conversation_turns.append({'role': 'other', 'text': rec['text']})
        t.stats['total_transcriptions'] = len(t.transcriptions)
    b._flush_data_writer()  # tohumlama diske insin (yazici arka planda)


class TestDurableClear:
    def test_successful_clear_survives_restart(self, clear_env):
        _seed_history(clear_env.t)
        r = _client().post('/api/clear')
        assert r.status_code == 200 and r.get_json()['success'] is True
        assert len(clear_env.t.transcriptions) == 0
        assert b._load_transcript_state() == []

    def test_permission_error_reported_and_state_consistent(self, clear_env, monkeypatch):
        t = clear_env.t
        _seed_history(t)
        gen_before = t._result_generation

        def denied(*args, **kwargs):
            raise PermissionError(13, 'erisim engellendi')

        monkeypatch.setattr(b, '_append_line_locked', denied)
        monkeypatch.setattr(b, '_append_state_line_locked', denied, raising=False)
        r = _client().post('/api/clear')
        data = r.get_json()
        assert r.status_code >= 500
        assert data['success'] is False
        assert data.get('retry') is True
        # Kullanici mesaji Turkce ve ozel icerik/yol sizdirmiyor.
        assert 'ozel icerik' not in data['error']
        assert str(clear_env.path) not in data['error']
        assert 'erisim engellendi' not in data['error']
        # Bellek diskle tutarli: hicbir sey temizlenmemis, nesil ilerlememis.
        assert len(t.transcriptions) == 2
        assert t._result_generation == gen_before
        assert not [n for n, _ in clear_env.events if n == 'transcriptions_cleared']
        monkeypatch.undo()

    def test_readonly_file_then_retry(self, clear_env):
        t = clear_env.t
        _seed_history(t)
        os.chmod(clear_env.path, stat.S_IREAD)
        try:
            r = _client().post('/api/clear')
            assert r.status_code >= 500
            assert r.get_json()['success'] is False
            assert len(t.transcriptions) == 2
            # Restart: eski kayitlar geri gelir, ama kullaniciya basari denmedi.
            assert len(b._load_transcript_state()) == 2
        finally:
            os.chmod(clear_env.path, stat.S_IREAD | stat.S_IWRITE)
        r = _client().post('/api/clear')
        assert r.status_code == 200 and r.get_json()['success'] is True
        assert len(t.transcriptions) == 0
        assert b._load_transcript_state() == []

    def test_disk_write_error(self, clear_env, monkeypatch):
        t = clear_env.t
        _seed_history(t, 1)
        real_open = open

        def full_disk_open(path, mode='r', *a, **kw):
            if str(path).startswith(str(clear_env.path)) and ('a' in mode or 'w' in mode):
                raise OSError(28, 'No space left on device')
            return real_open(path, mode, *a, **kw)

        monkeypatch.setattr('builtins.open', full_disk_open)
        r = _client().post('/api/clear')
        monkeypatch.setattr('builtins.open', real_open)
        assert r.status_code >= 500
        assert r.get_json()['success'] is False
        assert len(t.transcriptions) == 1
        assert [rec['id'] for rec in b._load_transcript_state()] == [
            t.transcriptions[0]['id']]


# ─────────────────────────────────────────────────────────────────────────────
# B15 — mikrofon kaydinin nesil sahipligi
# ─────────────────────────────────────────────────────────────────────────────
class _Seg:
    def __init__(self, text):
        self.text = text


class _FakeModel:
    def __init__(self, on_transcribe=None):
        self.calls = 0
        self.on_transcribe = on_transcribe

    def transcribe(self, *args, **kwargs):
        self.calls += 1
        if self.on_transcribe:
            self.on_transcribe()
        return ([_Seg('merhaba dunya nasilsin')],
                SimpleNamespace(language='tr', language_probability=0.99))


def _slot_value():
    return b._mic_job_slots._value


def _drain_mic_executor():
    b._mic_executor.submit(lambda: None).result(timeout=10)


@pytest.fixture
def mic_env(clear_env, monkeypatch):
    t = clear_env.t
    mr = b.mic_recorder
    audio = np.zeros(16000, dtype=np.int16)
    fake = SimpleNamespace(stop_calls=0, start_calls=0)

    def fake_start(device_index=None):
        fake.start_calls += 1
        mr.is_recording = True
        return True

    def fake_stop():
        # Gercek MicRecorder.stop gibi: kayit yoksa None.
        fake.stop_calls += 1
        if not mr.is_recording:
            return None
        mr.is_recording = False
        return audio

    translate_calls = []

    def fake_translate(text, force=False, request_snapshot=None):
        translate_calls.append(text)
        return 'hello there'

    monkeypatch.setattr(mr, 'start', fake_start)
    monkeypatch.setattr(mr, 'stop', fake_stop)
    monkeypatch.setattr(t.translator, 'translate', fake_translate)
    monkeypatch.setattr(t.translator, 'snapshot_request',
                        lambda **kw: {'provider': 'deepl'})
    with mr._command_lock:
        saved = (mr.recording_id, mr._job_slot_reserved,
                 mr._slot_reservation_timer, list(mr._cancelled_recordings))
        mr.recording_id = None
        mr._job_slot_reserved = False
        mr._slot_reservation_timer = None
        mr._recording_owner = None
    with t._lifecycle_lock:
        saved_test = t._audio_test_active
        t._audio_test_active = False
    t.current_model = _FakeModel()
    assert _slot_value() == 2, 'onceki testten mic slotu sizdi'
    yield SimpleNamespace(t=t, mr=mr, fake=fake, translate_calls=translate_calls,
                          events=clear_env.events)
    _drain_mic_executor()
    with mr._command_lock:
        if mr._slot_reservation_timer:
            mr._slot_reservation_timer.cancel()
        mr.is_recording = False
        (mr.recording_id, mr._job_slot_reserved,
         mr._slot_reservation_timer, cancelled) = saved
        mr._cancelled_recordings.clear()
        mr._cancelled_recordings.extend(cancelled)
        mr._recording_owner = None
    with t._lifecycle_lock:
        t._audio_test_active = saved_test


def _mic(client, active, rid):
    return client.post('/api/ptt_mic', json={
        'active': active, 'recording_id': rid, 'target_lang': 'en'})


class TestMicGenerationOwnership:
    def test_clear_during_recording_discards_audio(self, mic_env):
        c = _client()
        assert _mic(c, True, 'rid-old').get_json()['success'] is True
        assert c.post('/api/clear').status_code == 200
        r = _mic(c, False, 'rid-old')
        data = r.get_json()
        assert data['success'] is False
        assert data.get('discarded') is True
        assert mic_env.fake.stop_calls == 1, 'aygit kapatilmadi'
        _drain_mic_executor()
        assert len(mic_env.t.transcriptions) == 0
        assert mic_env.translate_calls == []
        assert b._load_transcript_state() == []
        # Slot ve zamanlayici tam bir kez birakildi.
        assert _slot_value() == 2
        assert mic_env.mr._slot_reservation_timer is None
        assert mic_env.mr._job_slot_reserved is False
        # Ayni id'nin tekrar stop'u slotu ikinci kez birakmaz.
        _mic(c, False, 'rid-old')
        assert _slot_value() == 2

    def test_new_recording_after_clear_works(self, mic_env):
        c = _client()
        _mic(c, True, 'rid-a')
        c.post('/api/clear')
        _mic(c, False, 'rid-a')
        assert _mic(c, True, 'rid-b').get_json()['success'] is True
        data = _mic(c, False, 'rid-b').get_json()
        assert data['success'] is True and data.get('processing') is True
        _drain_mic_executor()
        recs = list(mic_env.t.transcriptions)
        assert len(recs) == 1 and recs[0]['recording_id'] == 'rid-b'
        assert _slot_value() == 2
        results = [d for n, d in mic_env.events if n == 'ptt_mic_result']
        assert results[-1]['success'] is True

    def test_capture_stop_generation_bump_discards(self, mic_env):
        # Capture Stop da _result_generation'i artirir; ayni sozlesme.
        c = _client()
        _mic(c, True, 'rid-stop')
        with mic_env.t._lifecycle_lock:
            mic_env.t._result_generation += 1
        data = _mic(c, False, 'rid-stop').get_json()
        assert data['success'] is False and data.get('discarded') is True
        _drain_mic_executor()
        assert len(mic_env.t.transcriptions) == 0
        assert _slot_value() == 2

    def test_clear_during_asr_skips_provider(self, mic_env):
        t = mic_env.t

        def clear_mid_asr():
            with t._lifecycle_lock:
                t._result_generation += 1

        t.current_model = _FakeModel(on_transcribe=clear_mid_asr)
        c = _client()
        _mic(c, True, 'rid-asr')
        assert _mic(c, False, 'rid-asr').get_json()['processing'] is True
        _drain_mic_executor()
        assert mic_env.translate_calls == [], 'clear sonrasi saglayici cagrildi'
        assert len(t.transcriptions) == 0
        results = [d for n, d in mic_env.events if n == 'ptt_mic_result']
        assert results and results[-1]['success'] is False
        assert _slot_value() == 2

    def test_clear_during_provider_not_recorded(self, mic_env, monkeypatch):
        t = mic_env.t

        def translate_then_clear(text, force=False, request_snapshot=None):
            mic_env.translate_calls.append(text)
            with t._lifecycle_lock:
                t._result_generation += 1
            return 'hello'

        monkeypatch.setattr(t.translator, 'translate', translate_then_clear)
        c = _client()
        _mic(c, True, 'rid-prov')
        _mic(c, False, 'rid-prov')
        _drain_mic_executor()
        assert len(mic_env.translate_calls) == 1
        assert len(t.transcriptions) == 0
        assert _slot_value() == 2
