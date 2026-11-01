"""Gerçek sınırlı scheduler ve gerçek route ile kabul/temizleme sözleşmesi."""
from collections import deque
import threading
from unittest.mock import Mock
import pytest
import buyedektir as b
from translation_scheduler import BoundedTranslationExecutor


@pytest.fixture
def blocked(monkeypatch):
    t = b.transcriber
    pool = BoundedTranslationExecutor()
    release = threading.Event()
    barrier = threading.Barrier(3)
    def block():
        barrier.wait(3)
        release.wait(10)
    pool.submit(block)
    pool.submit(block)
    barrier.wait(3)
    monkeypatch.setattr(t, 'translate_executor', pool)
    monkeypatch.setattr(t, 'transcriptions', deque())
    monkeypatch.setattr(t, 'context_buffer', deque())
    monkeypatch.setattr(t, 'conversation_turns', deque())
    monkeypatch.setattr(t, '_translate_async', Mock())
    monkeypatch.setattr(t, '_result_generation', t._result_generation)
    monkeypatch.setattr(t, '_utterance_seq', t._utterance_seq)
    monkeypatch.setattr(b, '_append_transcript_state', Mock())
    monkeypatch.setattr(b, '_mark_transcript_state_cleared', Mock())
    monkeypatch.setattr(b.socketio, 'emit', Mock())
    try:
        yield t, pool
    finally:
        release.set()
        pool.shutdown(wait=True, cancel_futures=True)


def test_live_eviction_marks_only_old_pending_record(blocked):
    t, pool = blocked
    with t._lifecycle_lock:
        for rid in range(1, 10):
            t.transcriptions.append(dict(id=rid, revision=0, text='synthetic', translation_status='pending'))
            t._submit_translation_unlocked(rid, 'synthetic', {}, t._session_id, t._result_generation, rid)
    assert pool.snapshot()['pending'] == 8
    assert t.transcriptions[0]['translation_status'] == 'skipped'
    assert t.transcriptions[-1]['translation_status'] == 'pending'
    b.socketio.emit.assert_any_call('transcription_translation_status', dict(id=1, revision=0, status='skipped'))


def test_full_correction_queue_keeps_text_revision_and_context(blocked, monkeypatch):
    t, pool = blocked
    for _ in range(8):
        pool.submit(lambda: None)
    record = dict(id=1, text='Original', revision=0, translation='Preserved', source='system')
    t.transcriptions.append(record)
    monkeypatch.setattr(t.translator, 'snapshot_request', lambda **kwargs: dict(target_lang='TR'))
    monkeypatch.setattr(t, 'get_glossary_prompt', lambda *args: '')
    response = b.app.test_client().post('/api/transcriptions/1/correct',
        headers={'X-Whisper-Token': b.APP_TOKEN},
        json=dict(instance_id=b.INSTANCE_ID, revision=0, text='Changed'))
    assert response.status_code == 503
    assert record == dict(id=1, text='Original', revision=0, translation='Preserved', source='system')
    assert pool.snapshot()['pending'] == 8
    b._append_transcript_state.assert_not_called()
    b.socketio.emit.assert_not_called()


def test_full_protected_queue_skips_new_live_work(blocked):
    t, pool = blocked
    for _ in range(8):
        pool.submit(lambda: None)
    record = dict(id=1, revision=0, translation_status='pending')
    t.transcriptions.append(record)
    with t._lifecycle_lock:
        assert t._submit_translation_unlocked(1, 'synthetic', {}, t._session_id, t._result_generation) is None
    assert record['translation_status'] == 'skipped'
    assert pool.snapshot()['pending'] == 8


def test_clear_removes_all_pending_work(blocked, monkeypatch):
    t, pool = blocked
    pool.submit_bounded(lambda: None)
    pool.submit(lambda: None)
    monkeypatch.setattr(t, 'openai_responder', None)
    response = b.app.test_client().post('/api/clear', headers={'X-Whisper-Token': b.APP_TOKEN})
    assert response.status_code == 200
    assert pool.snapshot() == dict(active=2, pending=0, capacity=8, workers=2)


def test_stop_preserves_only_queued_corrections(blocked, monkeypatch):
    t, pool = blocked
    live, _ = pool.submit_bounded(lambda: None)
    user = pool.submit(lambda: None)
    for name, value in (('is_running', True), ('_stop_in_progress', False),
                        ('capture_thread', None), ('transcribe_thread', None)):
        monkeypatch.setattr(t, name, value)
    assert t.stop_capture()
    assert live.cancelled()
    assert not user.cancelled()
    assert pool.snapshot()['pending'] == 1


def test_correction_evicts_live_job_before_commit(blocked, monkeypatch):
    t, pool = blocked
    with t._lifecycle_lock:
        for rid in range(1, 9):
            t.transcriptions.append(dict(id=rid, revision=0, text='Live', translation_status='pending'))
            t._submit_translation_unlocked(rid, 'Live', {}, t._session_id, t._result_generation)
    record = dict(id=10, text='Original', revision=0, source='system')
    t.transcriptions.append(record)
    monkeypatch.setattr(t.translator, 'snapshot_request', lambda **kwargs: dict(target_lang='TR'))
    monkeypatch.setattr(t, 'get_glossary_prompt', lambda *args: '')
    monkeypatch.setattr(b, '_append_transcript', Mock())
    response = b.app.test_client().post('/api/transcriptions/10/correct',
        headers={'X-Whisper-Token': b.APP_TOKEN},
        json=dict(instance_id=b.INSTANCE_ID, revision=0, text='Changed'))
    assert response.status_code == 200
    assert record['text'] == 'Changed' and record['revision'] == 1
    assert t.transcriptions[0]['translation_status'] == 'skipped'
    assert pool.snapshot()['pending'] == 8
