"""Genel inceleme regresyonlari; profil, model veya saglayici yuklemez."""
import ast
from collections import deque
from concurrent.futures import Future
import hmac
import json
import logging
from pathlib import Path
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
import tempfile

from flask import Flask, jsonify, request


SOURCE = ast.parse((Path(__file__).resolve().parents[1] / 'buyedektir.py').read_text(encoding='utf-8'))


def load_function(name, namespace):
    """Uretim fonksiyonunu izole bagimliliklarla aynen calistir."""
    node = next(n for n in ast.walk(SOURCE) if isinstance(n, ast.FunctionDef) and n.name == name)
    node = ast.FunctionDef(**{**node.__dict__, 'decorator_list': []})
    exec(compile(ast.fix_missing_locations(ast.Module(body=[node], type_ignores=[])),
                 'buyedektir.py', 'exec'), namespace)
    return namespace[name]


class TranscriptDurabilityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / 'state.jsonl'
        self.ns = dict(os=__import__('os'), json=json, logger=logging.getLogger(__name__),
                       TRANSCRIPT_STATE_FILE=str(self.path), TRANSCRIPT_MAX_BYTES=1024 * 1024,
                       INSTANCE_ID='synthetic-durability-instance',
                       _transcript_file_lock=threading.Lock(),
                       _state_compacted_bytes=0, _STATE_SNAPSHOT_MARKER='{"snapshot": true}\n',
                       _STATE_MAX_RECORDS=1000,
                       _TERMINAL_TRANSLATION_STATUSES=('done', 'failed', 'skipped', 'not_needed'),
                       _fold_said_events=lambda lines: [],
                       time=__import__('time'), _record_io_sample=lambda *a: None,
                       _data_writes_allowed=lambda: True,
                       # Izole birim testi: yazici kuyrugu yerine ayni is parcaciginda calistir.
                       _data_writer=SimpleNamespace(submit=lambda fn, wait=False, timeout=15.0: fn()),
                       _flush_data_writer=lambda *a, **k: True,
                       _state_batch_tls=threading.local())
        for name in ('_append_line_locked', '_append_transcript_state', '_load_transcript_state',
                     '_append_state_line_locked', '_compact_transcript_state_locked',
                     '_read_state_lines', '_legacy_state_lines', '_fold_transcript_state_lines'):
            load_function(name, self.ns)

    def test_partial_utf8_line_does_not_hide_healthy_history(self):
        self.path.write_bytes(b'{"id":1,"text":"healthy"}\n{"id":2,"text":"\xc3\n'
                              b'{"id":3,"text":"later"}\n')
        self.assertEqual([r['id'] for r in self.ns['_load_transcript_state']()], [1, 3])

    def test_append_preserves_exact_utf8_bytes_on_windows(self):
        self.ns['_append_line_locked'](str(self.path), 'Türkçe\n')
        self.assertEqual(self.path.read_bytes(), 'Türkçe\n'.encode('utf-8'))

    def test_clear_marker_survives_corrupt_utf8_line(self):
        self.path.write_bytes(b'{"id":1,"text":"old"}\n\xff\n{"clear": true}\n'
                              b'{"id":3,"text":"new"}\n')
        self.assertEqual([r['id'] for r in self.ns['_load_transcript_state']()], [3])

    def test_late_speaker_is_durable_and_stale_result_is_ignored(self):
        record = {'id': 1, 'text': 'synthetic', 'speaker_id': None}
        self.ns['_append_transcript_state'](record)
        future = Future()
        future.set_result(('7', 'Old name'))
        slot = threading.BoundedSemaphore(1)
        transcriber = SimpleNamespace(_lifecycle_lock=threading.Lock(), _session_id=4,
                                      _result_generation=2, transcriptions=deque([record]),
                                      _diarize_slot=slot, diarizer=SimpleNamespace(
                                          _profile_lock=threading.Lock(), speaker_names={'7': 'Current name'}))
        self.ns['socketio'] = SimpleNamespace(emit=Mock())
        finish = load_function('_finish_diarization', self.ns)
        slot.acquire()
        finish(transcriber, future, 1, 4, 2)
        restored = self.ns['_load_transcript_state']()[0]
        self.assertEqual(restored['speaker_name'], 'Current name')
        self.assertEqual(restored['speaker_id'], '7')
        self.assertEqual(restored['speaker_version'], 1)
        self.assertEqual(self.ns['socketio'].emit.call_args.args[1]['instance_id'],
                         self.ns['INSTANCE_ID'])
        before = self.path.read_bytes()
        slot.acquire()
        finish(transcriber, future, 1, 3, 2)
        self.assertEqual(self.path.read_bytes(), before)
        self.assertEqual(self.ns['socketio'].emit.call_count, 1)


class ApiInputTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.testing = True
        self.ns = dict(app=self.app, request=request, jsonify=jsonify, hmac=hmac,
                       time=__import__('time'),
                       _BOOL_FIELD_MISSING=object(),
                       _request_host_allowed=lambda host: True,  # Host denetimi bu testin konusu degil
                       APP_TOKEN='synthetic-ascii-token', transcriber=SimpleNamespace(
                           _LANG_INITIAL_PROMPTS={'ja': ''}))
        load_function('_app_token_matches', self.ns)
        load_function('_bool_field', self.ns)
        self.app.before_request(load_function('require_local_app_token', self.ns))
        self.app.add_url_rule('/api/generate_ai_response', view_func=load_function(
            'generate_ai_response', self.ns), methods=['POST'])
        self.client = self.app.test_client()

    def test_invalid_ai_enum_types_return_400(self):
        for key in ('mode', 'tone'):
            for value in ([], {}, True, None):
                with self.subTest(key=key, value=value):
                    response = self.client.post('/api/generate_ai_response',
                                                json={'text': 'synthetic', key: value},
                                                headers={'X-Whisper-Token': self.ns['APP_TOKEN']})
                    self.assertEqual(response.status_code, 400)

    def test_non_ascii_http_token_is_rejected_without_crash(self):
        response = self.client.post('/api/generate_ai_response', json={},
                                    headers={'X-Whisper-Token': 'gecersiz-ş'})
        self.assertEqual(response.status_code, 403)

    def test_non_ascii_socket_token_is_rejected_without_crash(self):
        authenticate = load_function('authenticate_socket', self.ns)
        for token in ('gecersiz-ş', 'gecersiz-\ud800', [], {}, True):
            with self.subTest(token=repr(token)):
                self.assertIs(authenticate({'token': token}), False)
        self.assertIsNone(authenticate({'token': self.ns['APP_TOKEN']}))


if __name__ == '__main__':
    unittest.main()
