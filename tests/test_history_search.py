"""Geçmiş aramasını gerçek route ile, yalnız sentetik kayıtlarla doğrula."""
import ast
from pathlib import Path
import types
import unittest
import unicodedata
from flask import Flask, jsonify, request


class HistorySearchTests(unittest.TestCase):
    def setUp(self):
        self.records = [
            dict(id=1, text='İSTANBUL ve IŞIK', date='2026-11-01', speaker_name='Ada'),
            dict(id=2, text='Mixed conversation', date='2026-11-01', speaker_name=None,
                 speaker_turns=[dict(speaker_name='Çağrı'), dict(speaker_name='İpek')]),
            dict(id=3, text='Last record', date='2026-11-02', translation='STRAẞE'),
        ]
        app = Flask(__name__)
        source = Path(__file__).resolve().parents[1] / 'buyedektir.py'
        tree = ast.parse(source.read_text(encoding='utf-8'))
        route = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'get_transcriptions')
        ns = dict(app=app, jsonify=jsonify, request=request, unicodedata=unicodedata,
                  INSTANCE_ID='synthetic', transcriber=types.SimpleNamespace(get_transcriptions_snapshot=lambda: list(self.records)))
        exec(compile(ast.Module(body=[route], type_ignores=[]), str(source), 'exec'), ns)
        self.client = app.test_client()

    def ids(self, **query):
        return [r['id'] for r in self.client.get('/api/transcriptions', query_string=query).json['transcriptions']]

    def test_turkish_i_and_unicode_canonical_forms(self):
        for query in ('istanbul', 'ışık', 'ışık'.upper(), 'I\u0307STANBUL'):
            with self.subTest(query=query):
                self.assertEqual(self.ids(q=query), [1])
        self.assertEqual(self.ids(q='strasse'), [3])

    def test_search_and_speaker_filter_include_all_turn_names(self):
        self.assertEqual(self.ids(q='ipek'), [2])
        self.assertEqual(self.ids(speaker='İPEK'), [2])
        self.assertEqual(self.ids(speaker='Çağrı', date='2026-11-01'), [2])
        self.assertEqual(self.ids(q='Mixed', speaker='Ada'), [])

    def test_limits_date_and_original_payload_preserved(self):
        self.assertEqual(self.ids(date='2026-11-01', limit=1), [2])
        response = self.client.get('/api/transcriptions').json
        self.assertEqual(response['transcriptions'], self.records)
        self.assertEqual(response['count'], 3)


if __name__ == '__main__':
    unittest.main()
