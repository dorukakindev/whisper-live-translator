import ast, threading, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from flask import Flask, request, jsonify

class SpeakerCorrectionTests(unittest.TestCase):
    def setUp(self):
        tree=ast.parse((Path(__file__).resolve().parents[1] / 'buyedektir.py').read_text(encoding='utf-8'))
        route=next((n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='correct_transcript_speaker'), None)
        self.assertIsNotNone(route, 'manual speaker route missing')
        self.record=dict(id=1,text='First second',source='system',revision=2,speaker_id='a',speaker_name='A',speaker_turns=[dict(start=0,end=1,text='First',speaker_id='a'),dict(start=1,end=2,text='second',speaker_id='b')])
        self.app=Flask(__name__)
        self.emit=Mock(); self.persist=Mock()
        self.ns=dict(app=self.app,request=request,jsonify=jsonify,INSTANCE_ID='fixture',socketio=SimpleNamespace(emit=self.emit),_append_transcript_state=self.persist,transcriber=SimpleNamespace(_lifecycle_lock=threading.RLock(),transcriptions=[self.record],diarizer=SimpleNamespace(_profile_lock=threading.RLock(),speaker_names={'a':'Current A','b':'Current B'})))
        exec(compile(ast.Module(body=[route],type_ignores=[]),'buyedektir.py','exec'),self.ns)
        self.client=self.app.test_client()
    def send(self,**extra):
        return self.client.post('/api/transcriptions/1/speaker',json=dict(instance_id='fixture',revision=2,speaker_version=self.record.get('speaker_version',0),**extra))
    def test_turn_and_undo_preserve_text_revision_and_late_guard(self):
        self.assertEqual(self.send(speaker_id=None,turn_index=1).status_code,200)
        self.assertIsNone(self.record['speaker_turns'][1]['speaker_id'])
        self.assertEqual(self.record['revision'],2)
        self.assertEqual(self.send(undo=True).status_code,200)
        self.assertEqual(self.record['speaker_turns'][1]['speaker_id'],'b')
        self.assertEqual(self.record['speaker_turns'][1]['speaker_name'],'Current B')
        self.assertTrue(self.record['speaker_manual']); self.assertEqual(self.record['speaker_version'],2)
        self.assertEqual(self.send(undo=True).status_code,409)
    def test_conflicts_and_invalid_target_never_change_record(self):
        for extra,status in [({'speaker_id':'invented'},400),({'speaker_id':'a','turn_index':5},400),({'speaker_id':'a','turn_index':True},400)]:
            self.assertEqual(self.send(**extra).status_code,status)
        response=self.client.post('/api/transcriptions/1/speaker',json=dict(instance_id='fixture',revision=1,speaker_version=0,speaker_id='a'))
        self.assertEqual(response.status_code,409); self.persist.assert_not_called()
    def test_whole_row_unknown_updates_all_turns(self):
        self.assertEqual(self.send(speaker_id=None).status_code,200)
        self.assertTrue(all(t['speaker_id'] is None for t in self.record['speaker_turns']))
        self.assertEqual(self.record['text'],'First second')
    def test_mic_rejected(self):
        self.record['source']='mic'; self.assertEqual(self.send(speaker_id='a').status_code,400)

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import test_discord_diarization as boundary

class ManualCallbackTests(boundary.DiscordDiarizationTests):
    def test_manual_and_undone_assignment_blocks_late_automatic_result(self):
        for version in (1, 2):
            record = dict(id=1, text='First', speaker_id=None, speaker_manual=True, speaker_version=version)
            self.finisher(boundary.Result('a'), record)
            self.assertIsNone(record['speaker_id'])
            self.assertEqual(record['speaker_version'], version)
        self.ns['socketio'].emit.assert_not_called()

    def test_automatic_assignment_increments_independent_version(self):
        record = dict(id=1, text='First', revision=0)
        self.finisher(boundary.Result('a'), record)
        self.assertEqual(record['speaker_version'], 1)
        self.assertEqual(record['revision'], 0)

if __name__=='__main__': unittest.main()

