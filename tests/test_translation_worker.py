"""Çeviri işçisinin gerçek gövdelerini ağ/model yüklemeden sınar."""
import ast
import logging
from pathlib import Path
import threading
import time
from types import SimpleNamespace
import unittest


tree = ast.parse((Path(__file__).resolve().parents[1] / 'buyedektir.py').read_text(encoding='utf-8'))
klass = next(n for n in tree.body if isinstance(n, ast.ClassDef)
             and n.name == 'WhisperWebTranscriber')
methods = [n for n in klass.body if isinstance(n, ast.FunctionDef)
           and n.name in {'_translate_async', '_set_translation_status',
                          '_apply_translation_status_unlocked'}]


shared = [n for n in tree.body
          if (isinstance(n, ast.FunctionDef) and n.name == '_same_translation_language')
          or (isinstance(n, ast.Assign)
              and getattr(n.targets[0], 'id', '') == '_TERMINAL_TRANSLATION_STATUSES')]


class TranslationWorkerTests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.metrics = []
        self.lines = []
        self.states = []
        self.namespace = dict(
            time=time, logger=logging.getLogger('translation-test'),
            socketio=SimpleNamespace(emit=lambda *args: self.events.append(args)),
            _append_transcript=self.lines.append,
            _append_transcript_state=lambda record: self.states.append(dict(record)),
            _record_health_error=lambda code: None)
        exec(compile(ast.Module(body=shared + methods, type_ignores=[]),
                     'buyedektir.py', 'exec'), self.namespace)
        owner_type = type('Worker', (), {n.name: self.namespace[n.name] for n in methods})
        self.worker = owner_type()
        self.worker.__dict__.update(
            _session_id=1, _result_generation=1, _lifecycle_lock=threading.Lock(),
            _latest_translate_sequence=1, _latest_translate_submit_id=1,
            TRANSLATE_MAX_LAG=5, transcriptions=[{'id': 1}],
            _record_latency=lambda *args: self.metrics.append(args),
            translator=SimpleNamespace(translate=lambda *a, **k: '  Merhaba  '))

    def run_translation(self):
        self.worker._translate_async(1, 'Hello', {'target_lang': 'TR'}, 1, 1, 1)

    def test_success(self):
        self.run_translation()
        self.assertEqual(self.worker.transcriptions[0]['translation'], 'Merhaba')
        self.assertEqual(self.worker.transcriptions[0]['translation_status'], 'done')
        self.assertEqual(len(self.metrics), 1)
        self.assertEqual(len(self.lines), 1)
        self.assertEqual(self.states[0]['translation_status'], 'done')
        self.assertEqual(self.states[0]['translation'], 'Merhaba')

    def test_stale_results_do_not_change_metrics(self):
        for field in ('_session_id', '_result_generation'):
            with self.subTest(field=field):
                self.setUp()
                def translate(*args, **kwargs):
                    setattr(self.worker, field, 2)
                    return 'Eski sonuç'
                self.worker.translator.translate = translate
                self.run_translation()
                self.assertEqual(self.metrics, [])
                self.assertNotIn('translation', self.worker.transcriptions[0])
                self.assertEqual(self.lines, [])

    def test_delivery_error_keeps_completed_result(self):
        def emit(event, data):
            if event == 'transcription_translation':
                raise RuntimeError('Sentetik bildirim hatası')
        self.namespace['socketio'].emit = emit
        with self.assertLogs('translation-test', level='ERROR'):
            self.run_translation()
        record = self.worker.transcriptions[0]
        self.assertEqual(record['translation_status'], 'done')
        self.assertEqual(record['translation'], 'Merhaba')
        self.assertTrue(self.worker._lifecycle_lock.acquire(blocking=False))
        self.worker._lifecycle_lock.release()

    def test_invalid_provider_results_fail(self):
        for result in ('   ', None, {'text': 'bozuk'}, 42):
            with self.subTest(result=result):
                self.setUp()
                self.worker.translator.translate = lambda *a, **k: result
                self.run_translation()
                self.assertEqual(self.worker.transcriptions[0]['translation_status'], 'failed')
                self.assertNotIn('translation', self.worker.transcriptions[0])
                self.assertEqual(self.lines, [])

    def test_terminal_or_already_active_jobs_do_not_call_provider(self):
        for status in ('skipped', 'done', 'failed', 'translating'):
            with self.subTest(status=status):
                self.setUp()
                record = self.worker.transcriptions[0]
                record.update(translation_status=status, translation='Preserved')
                calls = []
                self.worker.translator.translate = lambda *a, **k: calls.append(a) or 'Wrong replacement'
                self.run_translation()
                self.assertEqual(calls, [])
                self.assertEqual(record['translation_status'], status)
                self.assertEqual(record['translation'], 'Preserved')
                self.assertEqual(self.metrics, [])

    def test_rejected_claim_cannot_still_call_provider(self):
        original = self.worker._set_translation_status
        calls = []
        def invalidate(*args, **kwargs):
            self.worker._result_generation += 1
            return original(*args, **kwargs)
        self.worker._set_translation_status = invalidate
        self.worker.translator.translate = lambda *a, **k: calls.append(a) or 'Stale'
        self.run_translation()
        self.assertEqual(calls, [])
        self.assertNotIn('translation', self.worker.transcriptions[0])

    def test_backlog_skip_cannot_overwrite_completed_record(self):
        record = self.worker.transcriptions[0]
        record.update(translation_status='done', translation='Preserved')
        self.worker._latest_translate_sequence = 99
        self.run_translation()
        self.assertEqual(record['translation_status'], 'done')
        self.assertEqual(record['translation'], 'Preserved')

    def test_active_provider_can_finish_after_watchdog_skip(self):
        def translate(*args, **kwargs):
            self.worker.transcriptions[0]['translation_status'] = 'skipped'
            return 'Already in flight'
        self.worker.translator.translate = translate
        self.run_translation()
        self.assertEqual(self.worker.transcriptions[0]['translation_status'], 'done')
        self.assertEqual(self.worker.transcriptions[0]['translation'], 'Already in flight')

    def test_concurrent_duplicate_jobs_make_only_one_provider_call(self):
        entered, release = threading.Event(), threading.Event()
        calls = []
        def translate(*args, **kwargs):
            calls.append(args)
            entered.set()
            release.wait(3)
            return 'One result'
        self.worker.translator.translate = translate
        first = threading.Thread(target=self.run_translation)
        second = threading.Thread(target=self.run_translation)
        first.start()
        try:
            self.assertTrue(entered.wait(2))
            second.start()
            second.join(2)
            self.assertFalse(second.is_alive(), 'duplicate must skip without waiting for the provider')
        finally:
            release.set()
            first.join(3)
            if second.ident is not None:
                second.join(3)
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(self.lines), 1)
        self.assertEqual(self.worker.transcriptions[0]['translation'], 'One result')


if __name__ == '__main__':
    unittest.main()
