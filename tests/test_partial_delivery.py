"""Model/cihaz/anahtar olmadan gerçek önizleme ve kontrol sınırlarını dene."""
import ast
import logging
from pathlib import Path
import queue
import threading
import time
import types
import unittest
from unittest.mock import Mock

from flask import Flask, jsonify, request
import numpy as np

SOURCE = Path(__file__).resolve().parents[1] / 'buyedektir.py'
TREE = ast.parse(SOURCE.read_text(encoding='utf-8'))
CLASS = next(n for n in TREE.body if isinstance(n, ast.ClassDef) and n.name == 'WhisperWebTranscriber')


class PartialDeliveryTests(unittest.TestCase):
    def subject(self, boundary=None):
        events = []
        ns = dict(np=np, time=time, logger=logging.getLogger(__name__),
                  socketio=types.SimpleNamespace(emit=lambda *args: events.append(args)),
                  _join_transcription_segments=lambda segments: ''.join(segments))
        method = next(n for n in CLASS.body if isinstance(n, ast.FunctionDef) and n.name == '_transcribe_partial')
        exec(compile(ast.Module(body=[method], type_ignores=[]), str(SOURCE), 'exec'), ns)
        t = types.SimpleNamespace(_session_id=1, _result_generation=1, _utterance_seq=1,
            is_running=True, is_paused=False, partial_enabled=True, whisper_language='en',
            _model_lock=threading.Lock(), _lifecycle_lock=threading.Lock(),
            _final_model_pending=threading.Event(), audio_queue=queue.Queue(),
            _partial_model_busy_skips=0, _partial_inflight=True,
            _partial_under_pressure=lambda: False, get_partial_prompt=lambda: None,
            _record_latency=Mock(), _adapt_partial_budget=Mock(return_value={'interval_s': 1}),
            _is_likely_hallucination=lambda text: False,
            _update_partial_parts=lambda text, seq: ('', text))
        def transcribe(*args, **kwargs):
            if boundary:
                boundary(t)
            return iter(['Synthetic preview']), None
        t.current_model = types.SimpleNamespace(transcribe=Mock(side_effect=transcribe))
        return t, events, ns['_transcribe_partial']

    def test_invalidated_inference_cannot_change_budget_or_publish(self):
        for field, value in (('_session_id', 2), ('_result_generation', 2),
                             ('_utterance_seq', 2), ('is_running', False),
                             ('is_paused', True), ('partial_enabled', False)):
            with self.subTest(field=field):
                t, events, run = self.subject(lambda t: setattr(t, field, value))
                run(t, np.zeros(16000, dtype=np.int16), 1, 1, 1)
                t.current_model.transcribe.assert_called_once()
                t._record_latency.assert_not_called()
                t._adapt_partial_budget.assert_not_called()
                self.assertEqual(events, [])
                self.assertTrue(t._model_lock.acquire(blocking=False))

    def test_disabled_or_paused_preview_does_not_start_model(self):
        for field in ('partial_enabled', 'is_paused'):
            t, events, run = self.subject()
            setattr(t, field, field == 'is_paused')
            run(t, np.zeros(16000, dtype=np.int16), 1, 1, 1)
            t.current_model.transcribe.assert_not_called()
            self.assertEqual(events, [])

    def test_current_preview_updates_budget_and_publishes(self):
        t, events, run = self.subject()
        run(t, np.zeros(16000, dtype=np.int16), 1, 1, 1)
        t._record_latency.assert_called_once()
        t._adapt_partial_budget.assert_called_once()
        self.assertEqual(events[0][0], 'partial_transcription')
        self.assertEqual(events[0][1]['text'], 'Synthetic preview')
        self.assertFalse(t._partial_inflight)

    def test_disable_serializes_with_final_delivery(self):
        t, events, run = self.subject()
        entered, release, attempted, done = (threading.Event() for _ in range(4))
        class ObservedLock:
            def __init__(self):
                self.lock = threading.Lock()
            def __enter__(self):
                if threading.current_thread().name == 'disable-preview':
                    attempted.set()
                self.lock.acquire()
            def __exit__(self, *args):
                self.lock.release()
        t._lifecycle_lock = ObservedLock()
        t._settings_lock = threading.RLock()
        t.get_settings_snapshot = lambda: {}
        def latency(*args):
            entered.set()
            release.wait(3)
        t._record_latency.side_effect = latency
        app = Flask(__name__)
        ns = dict(app=app, request=request, jsonify=jsonify, transcriber=t,
                  socketio=types.SimpleNamespace(emit=lambda *args: None))
        route = next(n for n in TREE.body if isinstance(n, ast.FunctionDef) and n.name == 'partial_toggle')
        exec(compile(ast.Module(body=[route], type_ignores=[]), str(SOURCE), 'exec'), ns)
        result = []
        def disable():
            result.append(app.test_client().post('/api/partial_toggle', json={'enabled': False}).status_code)
            done.set()
        worker = threading.Thread(target=run, args=(t, np.zeros(16000, dtype=np.int16), 1, 1, 1))
        controller = threading.Thread(target=disable, name='disable-preview')
        worker.start()
        try:
            self.assertTrue(entered.wait(2))
            controller.start()
            self.assertTrue(attempted.wait(1), 'disable must acquire the delivery lifecycle lock')
            self.assertFalse(done.is_set(), 'disable cannot finish before the in-progress delivery')
        finally:
            release.set()
            worker.join(3)
            if controller.ident is not None:
                controller.join(3)
        self.assertEqual(result, [200])
        self.assertFalse(t.partial_enabled)
        self.assertFalse(worker.is_alive())
        self.assertEqual(len(events), 1)


class ControlValidationTests(unittest.TestCase):
    def test_invalid_controls_never_mutate_state(self):
        app = Flask(__name__)
        t = types.SimpleNamespace(_lifecycle_lock=threading.Lock(),
            _settings_lock=threading.RLock(), is_running=True, is_paused=False,
            partial_enabled=False, flush_now=True, get_settings_snapshot=lambda: {})
        ns = dict(app=app, request=request, jsonify=jsonify, transcriber=t,
                  logger=logging.getLogger(__name__), socketio=types.SimpleNamespace(emit=Mock()))
        for name in ('pause_capture', 'partial_toggle'):
            route = next(n for n in TREE.body if isinstance(n, ast.FunctionDef) and n.name == name)
            exec(compile(ast.Module(body=[route], type_ignores=[]), str(SOURCE), 'exec'), ns)
        client = app.test_client()
        for path, key in (('/api/pause', 'paused'), ('/api/partial_toggle', 'enabled')):
            for data in ([], [1], 'bad', 4, {key: 'false'}, {key: 0}, {key: None}):
                with self.subTest(path=path, data=data):
                    self.assertEqual(client.post(path, json=data).status_code, 400)
                    self.assertFalse(t.is_paused)
                    self.assertFalse(t.partial_enabled)
                    self.assertTrue(t.flush_now)
        self.assertEqual(client.post('/api/pause', json={}).status_code, 200)
        self.assertTrue(t.is_paused)
        self.assertFalse(t.flush_now)
        self.assertEqual(client.post('/api/partial_toggle', json={'enabled': True}).status_code, 200)
        self.assertTrue(t.partial_enabled)


if __name__ == '__main__':
    unittest.main()
