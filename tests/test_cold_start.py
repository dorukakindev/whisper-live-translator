"""Y16 — soguk baslangic suresi regresyon kilidi.

Acilisin agir kismini faster_whisper/ctranslate2/transformers (~10sn) ve
torch/pyannote olusturur; hepsi TEMBEL: load_model /api/load_model'dan,
pyannote ensure_ready'den, torch is icinde import edilir. Modul
seviyesine eklenen tek eager import bu kazancin tamamini siler; subprocess
testi temiz bir yorumlayicida import sonrasi durumu kilitler.

Frontend tarafi: Electron pencere 'ready'de acilir, backend spawn'i
createWindow icinde, sayfa yuklemesi (loadURL) ancak backend hazir
olunca — bu siralama statik olarak kilitlenir.
"""
import json
import os
import subprocess
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class ColdStartImportTests(unittest.TestCase):

    def test_import_leaves_heavy_modules_and_workers_cold(self):
        script = r'''
import json, sys, threading
import buyedektir as b
heavy = [m for m in ('faster_whisper', 'ctranslate2', 'torch',
                     'pyannote', 'transformers') if m in sys.modules]
t = b.transcriber
print('STATE=' + json.dumps({
    'heavy': heavy,
    'model_loaded': t.current_model is not None,
    'pipeline': t.diarizer.pipeline is not None,
    'mic_stream': b.mic_recorder.stream is not None,
    'capture_alive': bool(t.capture_thread and t.capture_thread.is_alive()),
    'extra_threads': [th.name for th in threading.enumerate()
                      if th is not threading.main_thread()],
}))
'''
        env = dict(os.environ,
                   WHISPER_SKIP_DOTENV='1',
                   WHISPER_SKIP_API_VERIFY='1')
        r = subprocess.run([sys.executable, '-c', script],
                           capture_output=True, text=True,
                           timeout=180, env=env, cwd=ROOT)
        self.assertEqual(r.returncode, 0, r.stderr[-2000:])
        state_line = [l for l in r.stdout.splitlines()
                      if l.startswith('STATE=')]
        self.assertTrue(state_line, f'state satiri yok: {r.stdout[-500:]}')
        state = json.loads(state_line[-1][len('STATE='):])
        self.assertEqual(state['heavy'], [],
                         f'import aninda agir modul yuklendi: {state["heavy"]}')
        self.assertFalse(state['model_loaded'],
                         'import aninda whisper modeli yuklendi')
        self.assertFalse(state['pipeline'],
                         'import aninda pyannote pipeline kuruldu')
        self.assertFalse(state['mic_stream'],
                         'import aninda mikrofon akisi acildi')
        self.assertFalse(state['capture_alive'])
        self.assertEqual(state['extra_threads'], [],
                         f'import aninda artik thread kaldi: {state["extra_threads"]}')

    def test_window_opens_before_backend_ready(self):
        src = open(os.path.join(ROOT, 'main.js'), encoding='utf-8').read()
        ready_idx = src.index("app.on('ready'")
        # Sabit karakter yerine ready isleyicisinin tamami (kapanisi '});').
        ready_end = src.index('});', ready_idx)
        ready_block = src[ready_idx:ready_end]
        self.assertIn('createWindow()', ready_block,
                      "ready'de pencere acilmiyor — acilis backend'i bekler")
        self.assertNotIn('loadURL', ready_block,
                         'sayfa backend hazir olmadan yukleniyor')
        win_idx = src.index('function createWindow()')
        # Sabit karakter penceresi yerine fonksiyon govdesinin tamami.
        next_fn = src.find('\nfunction ', win_idx + 10)
        win_block = src[win_idx:next_fn if next_fn > 0 else len(src)]
        self.assertIn('startPythonServer()', win_block,
                      'backend spawn createWindow icinde degil')


if __name__ == '__main__':
    unittest.main()
