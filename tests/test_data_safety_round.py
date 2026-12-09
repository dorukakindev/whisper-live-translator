"""Tur 11: surecler arasi veri kilidi, 3 kusak transkript rotasyonu,
konusmaci profili gecici okuma hatasinda yeniden deneme."""
import json
import os
import subprocess
import sys
import textwrap
import time

import buyedektir as b


def test_instance_lock_second_process_denied(tmp_path):
    handle, ok = b._acquire_instance_lock(str(tmp_path))
    assert ok and handle is not None
    try:
        code = textwrap.dedent("""
            import sys, os
            os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
            import buyedektir as b
            h, ok = b._acquire_instance_lock(sys.argv[1])
            print('OK' if ok else 'DENIED')
        """)
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        out = subprocess.run([sys.executable, '-c', code, str(tmp_path)],
                             cwd=root, capture_output=True, text=True, timeout=300)
        assert out.stdout.strip().endswith('DENIED'), out.stdout + out.stderr
    finally:
        handle.close()
    # kilit birakilinca yeniden alinabilir
    h2, ok2 = b._acquire_instance_lock(str(tmp_path))
    assert ok2
    h2.close()


def test_writes_blocked_when_not_owner(tmp_path, monkeypatch):
    monkeypatch.setattr(b, '_data_writes_enabled', False)
    monkeypatch.setattr(b, '_data_lock_notified', True)
    target = tmp_path / 't.txt'
    try:
        b._append_line_locked(str(target), 'x\n')
        raised = False
    except OSError:
        raised = True
    assert raised and not target.exists()
    assert b._data_lock_snapshot() == {'writes_enabled': False}


def test_rotation_keeps_three_generations(tmp_path):
    p = str(tmp_path / 'tr.txt')
    for gen in ('A', 'B', 'C', 'D'):
        with open(p, 'w') as f:
            f.write(gen)
        b._rotate_transcript_generations(p)
    read = lambda s: open(p + s).read()
    assert (read('.1'), read('.2'), read('.3')) == ('D', 'C', 'B')
    assert not os.path.exists(p) and not os.path.exists(p + '.4')


def test_profile_transient_read_error_retries_then_recovers(tmp_path, monkeypatch):
    path = tmp_path / 'sp.json'
    path.write_text(json.dumps({'names': {'S1': 'Ali'}}), encoding='utf-8')
    monkeypatch.setenv('WHISPER_SPEAKER_PROFILE_FILE', str(path))
    monkeypatch.setattr(b.SpeakerDiarizer, '_PROFILE_RETRY_DELAYS', (0.05, 0.05))
    real_open = open
    calls = {'n': 0}

    def flaky_open(file, *a, **kw):
        if str(file) == str(path) and calls['n'] < 1:
            calls['n'] += 1
            raise PermissionError('kilitli')
        return real_open(file, *a, **kw)

    monkeypatch.setattr('builtins.open', flaky_open)
    d = b.SpeakerDiarizer()
    assert d._profile_load_failed is True
    for _ in range(60):
        if not d._profile_load_failed:
            break
        time.sleep(0.05)
    assert d._profile_load_failed is False
    assert d.speaker_names == {'S1': 'Ali'}


def test_profile_corrupt_json_not_retried_not_overwritten(tmp_path, monkeypatch):
    path = tmp_path / 'sp.json'
    path.write_text('{bozuk', encoding='utf-8')
    monkeypatch.setenv('WHISPER_SPEAKER_PROFILE_FILE', str(path))
    monkeypatch.setattr(b.SpeakerDiarizer, '_PROFILE_RETRY_DELAYS', (0.05,))
    d = b.SpeakerDiarizer()
    time.sleep(0.2)
    assert d._profile_load_failed is True
    assert d.save_profiles() is False
    assert path.read_text(encoding='utf-8') == '{bozuk'
