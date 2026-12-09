"""transcriptions.state.jsonl dayanikli kopya sozlesmesi.

Backend crash/yeniden baslatmada bellek-ici transcriptions deque'i sifirlanirdi;
gorunur kayit listesi transcriptions.txt'te dururken arayuz bosalirdi ve id
sayaci sifirdan baslayip eski kayitlarla carpisirdi. Bu dosya yan-dosya
(JSONL) ile geri yukleme + clear isareti + gecici-durum filtrelesini kilitler.
"""
import json
import os

import pytest

import buyedektir


@pytest.fixture
def state_path(tmp_path, monkeypatch):
    path = tmp_path / 'transcriptions.state.jsonl'
    monkeypatch.setattr(buyedektir, 'TRANSCRIPT_STATE_FILE', str(path))
    return path


def _record(rid, text='merhaba', source='system', **extra):
    rec = {
        'id': rid, 'revision': 0, 'text': text, 'source': source,
        'timestamp': '12:00:0{}'.format(rid), 'date': '2026-09-29',
        'model_language': 'EN', 'instance_id': 'eski-instance',
    }
    rec.update(extra)
    return rec


class TestStateFileRestore:
    def test_no_file_empty(self, state_path):
        t = buyedektir.WhisperWebTranscriber()
        assert len(t.transcriptions) == 0
        assert t._next_transcription_id == 0

    def test_records_restored_after_restart(self, state_path):
        buyedektir._append_transcript_state(_record(1, 'bir'))
        buyedektir._append_transcript_state(_record(2, 'iki'))
        t = buyedektir.WhisperWebTranscriber()
        assert [r['text'] for r in t.transcriptions] == ['bir', 'iki']

    def test_id_counter_continues_without_collision(self, state_path):
        for rid in (1, 2, 3):
            buyedektir._append_transcript_state(_record(rid))
        t = buyedektir.WhisperWebTranscriber()
        # Yeni kayit eski id'lerle carpmasin: async ceviri id bazli eslestirir.
        assert t._next_transcription_id == 3

    def test_stats_and_turns_restored(self, state_path):
        buyedektir._append_transcript_state(_record(1, 'karsi taraf', source='system'))
        buyedektir._append_transcript_state(_record(2, 'benim diktem', source='mic'))
        t = buyedektir.WhisperWebTranscriber()
        assert t.stats['total_transcriptions'] == 2
        roles = [turn['role'] for turn in t.conversation_turns]
        assert roles == ['other', 'me']
        assert list(t.context_buffer) == ['karsi taraf']

    def test_instance_id_rewritten_to_current(self, state_path):
        buyedektir._append_transcript_state(_record(1))
        t = buyedektir.WhisperWebTranscriber()
        assert t.transcriptions[0]['instance_id'] == buyedektir.INSTANCE_ID

    def test_last_write_wins_for_mutations(self, state_path):
        rec = _record(7)
        buyedektir._append_transcript_state(rec)
        rec['translation'] = 'hello'
        rec['translation_status'] = 'done'
        buyedektir._append_transcript_state(rec)
        t = buyedektir.WhisperWebTranscriber()
        assert len(t.transcriptions) == 1
        assert t.transcriptions[0]['translation'] == 'hello'
        assert t.transcriptions[0]['translation_status'] == 'done'

    def test_transient_status_not_persisted(self, state_path):
        rec = _record(1, translation_status='pending')
        buyedektir._append_transcript_state(rec)
        t = buyedektir.WhisperWebTranscriber()
        # Restart'ta bekleyen ceviri olmez; kayit takili 'pending' gorunemez.
        assert 'translation_status' not in t.transcriptions[0]

    def test_clear_marker_drops_older_records(self, state_path):
        buyedektir._append_transcript_state(_record(1, 'eski'))
        buyedektir._mark_transcript_state_cleared()
        buyedektir._append_transcript_state(_record(5, 'yeni'))
        t = buyedektir.WhisperWebTranscriber()
        assert [r['text'] for r in t.transcriptions] == ['yeni']
        assert t._next_transcription_id == 5

    def test_corrupt_lines_skipped(self, state_path):
        state_path.write_text(
            '{bozuk json\n'
            '{"id": 2, "text": "saglam", "source": "system"}\n'
            'düz metin satırı\n',
            encoding='utf-8')
        t = buyedektir.WhisperWebTranscriber()
        assert len(t.transcriptions) == 1
        assert t.transcriptions[0]['text'] == 'saglam'

    def test_tail_cap_1000(self, state_path):
        for rid in range(1, 1100):
            buyedektir._append_transcript_state(_record(rid))
        t = buyedektir.WhisperWebTranscriber()
        assert len(t.transcriptions) == 1000
        assert t.transcriptions[0]['id'] == 100
        assert t._next_transcription_id == 1099

    def test_ptt_draft_not_restored_as_said_turn(self, state_path):
        # B02/B25: Alt-PTT kaydi bir taslaktir; soylendigi 'Söyledim' ile
        # onaylanir. Restart'ta soylenmis 'me' turuna donusmemeli.
        buyedektir._append_transcript_state(_record(
            1, 'merhaba orjinal', source='ptt', translation='hello translated'))
        t = buyedektir.WhisperWebTranscriber()
        assert len(t.conversation_turns) == 0


class TestWritePathWiring:
    def test_final_append_persists_state(self, state_path, monkeypatch):
        """Ana pipeline append'i durum dosyasina da yazmali."""
        monkeypatch.setenv('WHISPER_SKIP_DOTENV', '1')
        t = buyedektir.WhisperWebTranscriber()
        record = _record(9)
        buyedektir._append_transcript_state(record)
        buyedektir._flush_data_writer()
        assert json.loads(state_path.read_text(encoding='utf-8').strip())['id'] == 9

    def test_clear_endpoint_marks_state(self, state_path):
        from buyedektir import app, transcriber
        buyedektir._append_transcript_state(_record(1))
        transcriber.transcriptions.append(_record(1))
        client = app.test_client()
        client.post('/api/clear', headers={'X-Whisper-Token': buyedektir.APP_TOKEN})
        buyedektir._flush_data_writer()
        lines = state_path.read_text(encoding='utf-8').strip().splitlines()
        assert lines[-1] == '{"clear": true}'
        assert len(transcriber.transcriptions) == 0
