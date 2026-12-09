"""Pyannote siniri ve oturum kimligi; model/anahtar/profil kullanmaz."""
import ast
from collections import deque
from concurrent.futures import Future
import inspect
import json
import logging
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np
from flask import Flask, jsonify, request


SOURCE = ast.parse((Path(__file__).resolve().parents[1] / 'buyedektir.py').read_text(encoding='utf-8'))


class Annotation:
    def __init__(self, turns):
        self.turns = turns

    def labels(self):
        return sorted({label for _, _, label in self.turns})

    def itertracks(self, yield_label=False):
        for start, end, label in self.turns:
            yield SimpleNamespace(start=start, end=end, duration=end-start), None, label


def output(labels=('SPEAKER_00',), vectors=((1., 0., 0.),)):
    return SimpleNamespace(speaker_diarization=Annotation([
        (i * 2., (i + 1) * 2., label) for i, label in enumerate(labels)]),
        speaker_embeddings=np.asarray(vectors))


class Pipeline4:
    def __init__(self, results):
        self.results = iter(results)

    def __call__(self, payload):
        return next(self.results)


class Result:
    def __init__(self, speaker_id=None, generation=0, turns=None):
        self.speaker_id = speaker_id
        self.generation = generation
        self.turns = turns or []

    def __iter__(self):
        return iter((self.speaker_id, 'Synthetic'))


class DiscordDiarizationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(patch.stopall)
        patch.dict(os.environ, {'WHISPER_SPEAKER_PROFILE_FILE': str(Path(self.tmp.name) / 'names.json')}).start()
        self.ns = dict(os=os, re=re, time=time, threading=threading, json=json,
                       jsonify=jsonify, request=request, INSTANCE_ID='synthetic-instance',
                       np=np, inspect=inspect, logger=logging.getLogger(__name__),
                       _record_health_error=Mock(), socketio=SimpleNamespace(emit=Mock()),
                       _append_transcript_state=Mock(),
                       _batched_state_writes=__import__('contextlib').nullcontext)
        # Uygulama modulu import edilmez; yalniz ilgili gercek uretim sinifi.
        import importlib.util
        if importlib.util.find_spec('speaker_identity'):
            import speaker_identity
            self.ns.update({name: getattr(speaker_identity, name) for name in
                            ('SessionSpeakerTracker', 'SpeakerIdentification', 'align_words')})
        cls = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef) and n.name == 'SpeakerDiarizer')
        exec(compile(ast.Module(body=[cls], type_ignores=[]), 'buyedektir.py', 'exec'), self.ns)
        self.d = self.ns['SpeakerDiarizer']()
        self.d.enabled = self.d.is_ready = True
        self.audio = np.full(64000, 2000, dtype=np.int16)

    def identify(self, *results):
        self.d.pipeline = Pipeline4(results)
        return [tuple(self.d.identify_speaker(self.audio)) for _ in results]

    def test_same_local_label_different_voices_get_distinct_stable_ids(self):
        a, b, again = self.identify(output(), output(vectors=((0., 1., 0.),)), output())
        self.assertIsNotNone(a[0])
        self.assertNotEqual(a[0], b[0], 'Yerel SPEAKER_00 farkli sesleri birlestirmemeli')
        self.assertEqual(a[0], again[0])

    def test_returning_voice_survives_local_label_reordering_and_rename(self):
        a = self.identify(output())[0]
        self.d.update_speaker_name(a[0], 'Sentetik kişi')
        b = self.identify(output(('SPEAKER_09',), ((1., .01, 0.),)))[0]
        self.assertEqual(b, (a[0], 'Sentetik kişi'))

    def test_pyannote3_requests_embeddings_explicitly(self):
        seen = []
        class Pipeline3:
            def apply(self, payload, return_embeddings=False):
                seen.append(return_embeddings)
                value = output()
                return value.speaker_diarization, value.speaker_embeddings
            __call__ = apply
        self.d.pipeline = Pipeline3()
        self.assertIsNotNone(tuple(self.d.identify_speaker(self.audio))[0])
        self.assertEqual(seen, [True])

    def test_setup_supports_pyannote3_auth_keyword_and_enables_embeddings(self):
        pipeline = SimpleNamespace(legacy=True, embedding_exclude_overlap=False, to=Mock())
        seen = []
        def from_pretrained(model, use_auth_token=None):
            seen.append((model, use_auth_token))
            return pipeline
        module = SimpleNamespace(Pipeline=SimpleNamespace(from_pretrained=from_pretrained))
        with patch.dict(sys.modules, {'pyannote.audio': module}):
            self.assertTrue(self.d.setup_pyannote('synthetic-access'))
        self.assertEqual(seen[0][1], 'synthetic-access')
        self.assertFalse(pipeline.legacy)
        self.assertTrue(pipeline.embedding_exclude_overlap)

    def test_missing_embeddings_never_reuses_clip_label_as_identity(self):
        self.d.pipeline = lambda payload: output().speaker_diarization
        self.assertEqual(tuple(self.d.identify_speaker(self.audio)), (None, None))
        self.assertEqual(self.d.speaker_names, {})

    def test_multiple_speakers_keep_turns_instead_of_false_whole_clip_owner(self):
        self.d.pipeline = Pipeline4([output(('SPEAKER_00', 'SPEAKER_01'), ((1.,0.,0.), (0.,1.,0.)))])
        result = self.d.identify_speaker(self.audio)
        self.assertEqual(tuple(result), (None, None))
        self.assertEqual(len({t['speaker_id'] for t in result.turns}), 2)

    def test_overlap_does_not_enroll_contaminated_voice(self):
        result = output(('SPEAKER_00', 'SPEAKER_01'), ((1.,0.,0.), (0.,1.,0.)))
        result.speaker_diarization = Annotation([(0., 2., 'SPEAKER_00'), (0., 2., 'SPEAKER_01')])
        self.identify(result)
        self.assertEqual(self.d.speaker_names, {})

    def test_invalid_turn_times_do_not_enroll_a_voice(self):
        result = output()
        result.speaker_diarization = Annotation([(float('nan'), float('nan'), 'SPEAKER_00')])
        self.identify(result)
        self.assertEqual(self.d.speaker_names, {})

    def finisher(self, result, record, **kwargs):
        cls = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef) and n.name == 'WhisperWebTranscriber')
        func = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == '_finish_diarization')
        exec(compile(ast.Module(body=[func], type_ignores=[]), 'buyedektir.py', 'exec'), self.ns)
        t = SimpleNamespace(_lifecycle_lock=threading.RLock(), _session_id=1,
                            _result_generation=0, _diarize_slot=threading.BoundedSemaphore(1),
                            diarizer=self.d, transcriptions=deque([record]))
        t._diarize_slot.acquire()
        future = Future(); future.set_result(result)
        self.ns['_finish_diarization'](t, future, record['id'], 1, 0, **kwargs)

    def test_reset_after_inference_before_callback_drops_old_identity(self):
        self.d.speaker_names = {'old': 'Old'}
        result = Result('old', self.d._profile_generation)
        self.d.reset()
        record = {'id': 1, 'text': 'synthetic'}
        self.finisher(result, record)
        self.assertNotIn('speaker_id', record)
        self.ns['socketio'].emit.assert_not_called()

    def test_mixed_callback_aligns_and_persists_both_speakers(self):
        self.d.speaker_names = {'a': 'First', 'b': 'Second'}
        result = Result(turns=[{'start': 0., 'end': 1., 'speaker_id': 'a'},
                               {'start': 1., 'end': 2., 'speaker_id': 'b'}])
        words = [{'start': 0., 'end': .9, 'text': 'First'},
                 {'start': 1.1, 'end': 2., 'text': ' second'}]
        record = {'id': 1, 'text': 'First second'}
        self.finisher(result, record, words=words)
        self.assertEqual([t['speaker_id'] for t in record['speaker_turns']], ['a', 'b'])
        self.assertEqual([t['speaker_name'] for t in record['speaker_turns']], ['First', 'Second'])
        self.ns['_append_transcript_state'].assert_called_once_with(record)

    def test_corrected_text_ignores_old_word_alignment(self):
        record = {'id': 1, 'text': 'edited', 'revision': 1}
        self.finisher(Result('a'), record, transcript_revision=0)
        self.assertNotIn('speaker_id', record)

    def route_client(self, name, transcriber):
        node = next(n for n in SOURCE.body if isinstance(n, ast.FunctionDef) and n.name == name)
        node = ast.FunctionDef(**{**node.__dict__, 'decorator_list': []})
        self.ns.update(transcriber=transcriber, _append_transcript=Mock())
        exec(compile(ast.fix_missing_locations(ast.Module(body=[node], type_ignores=[])),
                     'buyedektir.py', 'exec'), self.ns)
        app = Flask(__name__)
        app.testing = True
        app.add_url_rule('/probe', view_func=self.ns[name], methods=['POST'],
                         defaults={'transcript_id': 1} if name == 'correct_transcription' else None)
        return app.test_client()

    def test_rename_updates_mixed_historical_turn_and_persists(self):
        self.d.speaker_names = {'a': 'First'}
        record = {'id': 1, 'speaker_id': None, 'speaker_turns': [
            {'speaker_id': 'a', 'speaker_name': 'First', 'text': 'synthetic'}]}
        t = SimpleNamespace(diarizer=self.d, transcriptions=[record], _lifecycle_lock=threading.RLock())
        response = self.route_client('update_speaker_name', t).post('/probe', json={'speaker_id': 'a', 'name': 'Renamed'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(record['speaker_turns'][0]['speaker_name'], 'Renamed')
        self.ns['_append_transcript_state'].assert_called_once_with(record)

    def test_correction_removes_saved_word_alignment(self):
        # Güncel kabul yolu: gerçek _submit_translation_unlocked + gerçek sınırlı kuyruk.
        from translation_scheduler import BoundedTranslationExecutor, TranslationQueueFull
        cls = next(n for n in SOURCE.body if isinstance(n, ast.ClassDef) and n.name == 'WhisperWebTranscriber')
        func = next(n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name == '_submit_translation_unlocked')
        self.ns['TranslationQueueFull'] = TranslationQueueFull
        exec(compile(ast.Module(body=[func], type_ignores=[]), 'buyedektir.py', 'exec'), self.ns)
        executor = BoundedTranslationExecutor(max_workers=1, max_pending=2)
        self.addCleanup(executor.shutdown, wait=True, cancel_futures=True)
        submitted = []
        real_submit = executor.submit_bounded

        def spy_submit(fn, *args, **kwargs):
            future, dropped = real_submit(fn, *args, **kwargs)
            submitted.append((future, args, kwargs))
            return future, dropped
        executor.submit_bounded = spy_submit
        record = {'id': 1, 'revision': 0, 'text': 'old', 'source': 'system',
                  'speaker_turns': [{'text': 'old', 'speaker_id': 'a'}],
                  'speaker_undo': {'speaker_id': 'a'}}
        t = SimpleNamespace(transcriptions=[record], _lifecycle_lock=threading.RLock(),
                            translator=SimpleNamespace(snapshot_request=lambda **kw: dict(target_lang='TR')),
                            _translation_context_unlocked=lambda tid: [], get_glossary_prompt=lambda *a: '',
                            conversation_turns=[], context_buffer=deque(), _session_id=1, _result_generation=0,
                            translate_executor=executor, _translate_async=Mock())
        t._submit_translation_unlocked = self.ns['_submit_translation_unlocked'].__get__(t)
        response = self.route_client('correct_transcription', t).post('/probe', json={
            'instance_id': 'synthetic-instance', 'text': 'edited', 'revision': 0})
        self.assertEqual(response.status_code, 200)
        body = response.get_json()['record']
        self.assertNotIn('speaker_turns', body)
        self.assertNotIn('speaker_undo', body)
        # Bayat kelime hizalaması yalnız yanıtta değil, saklı kayıtta da silinmeli.
        self.assertNotIn('speaker_turns', record)
        self.assertNotIn('speaker_undo', record)
        self.assertEqual((record['text'], record['revision']), ('edited', 1))
        self.ns['_append_transcript_state'].assert_called_once_with(record)
        # Düzeltme işi korumalı olarak yeni revision ile kuyruğa alınmış olmalı.
        self.assertEqual(len(submitted), 1)
        future, args, kwargs = submitted[0]
        self.assertTrue(kwargs.get('user_initiated'))
        self.assertEqual((args[0], args[1], args[6], args[7]), (1, 'edited', 1, True))
        future.result(timeout=5)
        t._translate_async.assert_called_once_with(*args)

if __name__ == '__main__':
    unittest.main()
