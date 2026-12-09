"""Tek yazici kuyrugu ve /api/delete_all_data."""
import json
import os
import threading
import time

import buyedektir as b


def _paths(monkeypatch, tmp_path):
    monkeypatch.setattr(b, 'TRANSCRIPT_FILE', str(tmp_path / 'tr.txt'))
    monkeypatch.setattr(b, 'TRANSCRIPT_STATE_FILE', str(tmp_path / 'st.jsonl'))
    monkeypatch.setattr(b, 'SAID_PHRASES_FILE', str(tmp_path / 'said.json'))


def _client():
    c = b.app.test_client()
    c.environ_base['HTTP_X_WHISPER_TOKEN'] = b.APP_TOKEN
    return c


def test_writes_are_ordered_and_flush_makes_them_visible(tmp_path, monkeypatch):
    _paths(monkeypatch, tmp_path)
    for i in range(50):
        b._append_transcript(f'satir {i}\n')
    b._append_transcript_state({'id': 1, 'text': 'a'})
    b._mark_transcript_state_cleared()          # ayni kuyruktan sirayla gecer
    b._append_transcript_state({'id': 2, 'text': 'b'})
    assert b._flush_data_writer()
    lines = (tmp_path / 'tr.txt').read_text(encoding='utf-8').splitlines()
    assert lines == [f'satir {i}' for i in range(50)]
    # clear'dan once yazilan id=1 geri gelmez, sonrasi gelir
    assert [r['id'] for r in b._load_transcript_state()] == [2]


def test_callers_do_not_wait_for_slow_disk(tmp_path, monkeypatch):
    _paths(monkeypatch, tmp_path)
    gate = threading.Event()
    b._data_writer.submit(lambda: gate.wait(5))     # yaziciyi mesgul et
    started = time.monotonic()
    b._append_transcript('x\n')
    assert time.monotonic() - started < 0.5
    gate.set()
    assert b._flush_data_writer()
    assert (tmp_path / 'tr.txt').read_text(encoding='utf-8') == 'x\n'


def test_writer_thread_restarts_after_death():
    w = b._DataWriter()
    out = []
    w.submit(lambda: out.append(1), wait=True)
    first = w._thread
    w._q.put(None)              # gecersiz is: is parcacigini oldurur
    first.join(2)
    assert not first.is_alive()
    w.submit(lambda: out.append(2), wait=True)   # yeniden baslatilir, is kaybolmaz
    assert out == [1, 2] and w._thread is not first and w._thread.is_alive()


def test_delete_all_data_validation_and_deletion(tmp_path, monkeypatch):
    _paths(monkeypatch, tmp_path)
    monkeypatch.setattr(b.transcriber.diarizer, 'profile_file', str(tmp_path / 'sp.json'))
    c = _client()
    for body in ({}, {'confirm': 'delete'}, {'confirm': 'DELETE', 'x': 1}, [1]):
        assert c.post('/api/delete_all_data', json=body).status_code == 400
    b._append_transcript('gizli\n')
    b._append_transcript_state({'id': 1, 'text': 'a'})
    (tmp_path / 'tr.txt.1').write_text('eski')
    (tmp_path / 'said.json').write_text(json.dumps({'version': 1, 'phrases': {}}))
    (tmp_path / 'said.json.corrupt-1').write_text('x')
    (tmp_path / 'sp.json').write_text(json.dumps({'names': {'a': 'Ali'}}))
    (tmp_path / 'ayar.env').write_text('KALIR')
    b.transcriber.diarizer.speaker_names = {'a': 'Ali'}
    b.transcriber.context_buffer.append('x')
    monkeypatch.setattr(b.transcriber, 'is_running', True)
    assert c.post('/api/delete_all_data', json={'confirm': 'DELETE'}).status_code == 409
    monkeypatch.setattr(b.transcriber, 'is_running', False)
    monkeypatch.setattr(b, '_data_writes_enabled', False)
    assert c.post('/api/delete_all_data', json={'confirm': 'DELETE'}).status_code == 409
    monkeypatch.setattr(b, '_data_writes_enabled', True)
    r = c.post('/api/delete_all_data', json={'confirm': 'DELETE'})
    assert r.status_code == 200 and r.get_json()['success']
    deleted = set(r.get_json()['deleted'])
    assert {'tr.txt', 'tr.txt.1', 'st.jsonl', 'said.json', 'said.json.corrupt-1',
            'sp.json'} <= deleted
    assert all(os.sep not in n and '/' not in n for n in deleted)
    assert sorted(os.listdir(tmp_path)) == ['ayar.env']
    assert not b.transcriber.diarizer.speaker_names
    assert not b.transcriber.context_buffer
    # silmeden sonra yeni yazim dosyayi normal sekilde yeniden olusturur
    b._append_transcript('yeni\n'); b._flush_data_writer()
    assert (tmp_path / 'tr.txt').read_text(encoding='utf-8') == 'yeni\n'
