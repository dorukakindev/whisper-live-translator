"""R1 inceleme turu regresyon sozlesmeleri.

Devin Review bulgularindan dogrulanan kusurlarin kilitleri:
- watchdog stall supurmesi tek bir emit hatasina takilamaz
- kullanici-duzeltmesi cevirisi (correction) stall supurmesinden muaf
- terminal durum ('skipped'/'done'/'failed') 'translating'e gerileyemez
- _ptt_active_sources kaynak kumesi sinirli kapasitede kalir (FIFO evict)
- /api/clear 'cleared_through' id esigi yayar
"""
import os
import sys
import threading
import time
import unittest
from collections import deque

os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import buyedektir as b

PROBE_IDS = (910001, 910002, 910003)


def _drop_probe_records(t):
    t.transcriptions = deque(
        (r for r in t.transcriptions if r.get('id') not in PROBE_IDS),
        maxlen=t.transcriptions.maxlen)


class TestTerminalStatusGuard(unittest.TestCase):
    """skipped/done/failed sonrasi siraya gelen eski worker 'translating'e
    geri yazamaz; 'pending' -> 'translating' hala calisir."""

    def setUp(self):
        self.t = b.transcriber

    def tearDown(self):
        with self.t._lifecycle_lock:
            _drop_probe_records(self.t)

    def _status(self, rid):
        rec = next((r for r in self.t.transcriptions if r.get('id') == rid), None)
        return rec and rec.get('translation_status')

    def test_skipped_cannot_regress(self):
        t = self.t
        with t._lifecycle_lock:
            t.transcriptions.append(
                {'id': PROBE_IDS[0], 'revision': 0, 'translation_status': 'skipped'})
        t._set_translation_status(
            PROBE_IDS[0], 'translating', t._session_id, t._result_generation, 0)
        self.assertEqual(self._status(PROBE_IDS[0]), 'skipped',
                         'skipped kayit translating\'e geriledi')

    def test_pending_still_transitions(self):
        t = self.t
        with t._lifecycle_lock:
            t.transcriptions.append(
                {'id': PROBE_IDS[1], 'revision': 0, 'translation_status': 'pending'})
        t._set_translation_status(
            PROBE_IDS[1], 'translating', t._session_id, t._result_generation, 0)
        self.assertEqual(self._status(PROBE_IDS[1]), 'translating',
                         'pending -> translating normal gecis bozuldu')


class TestWatchdogSweep(unittest.TestCase):
    """Stall supurmesi: emit hatasi capture_stopped yayinini engellememeli;
    correction_translating kayitlari yakalama arizasina kurban edilmez."""

    def test_sweep_resilient_and_skips_corrections(self):
        t = b.transcriber
        saved = (t._session_id, t.is_running, t._capture_stalled,
                 t._last_capture_read)
        emits = []
        orig_emit = b.socketio.emit

        def flaky_emit(event, data=None, **kw):
            emits.append(event)
            if event == 'transcription_translation_status':
                raise RuntimeError('probe emit hatasi')

        try:
            with t._lifecycle_lock:
                t._session_id += 1
                t.is_running = True
                t._capture_stalled = False
                t._last_capture_read = time.monotonic() - t.CAPTURE_STALL_S - 10
                t._capture_read_started = t._last_capture_read  # suren okuma takildi
                t.transcriptions.append(
                    {'id': PROBE_IDS[0], 'revision': 0, 'translation_status': 'pending'})
                t.transcriptions.append(
                    {'id': PROBE_IDS[1], 'revision': 0,
                     'translation_status': 'pending',
                     'correction_translating': True})
            session = t._session_id
            b.socketio.emit = flaky_emit
            th = threading.Thread(
                target=t._capture_watchdog, args=(session, 'probe'), daemon=True)
            th.start()
            th.join(timeout=20)
            self.assertFalse(th.is_alive(), 'watchdog takili kaldi')
            self.assertIn('capture_stopped', emits,
                          'emit hatasi capture_stopped yayinini yuttu')
            by_id = {r.get('id'): r for r in t.transcriptions}
            self.assertEqual(by_id[PROBE_IDS[0]].get('translation_status'), 'skipped',
                             'normal pending kayit skipped yapilmadi')
            self.assertEqual(by_id[PROBE_IDS[1]].get('translation_status'), 'pending',
                             'correction kaydi yanlislikla skipped oldu')
        finally:
            b.socketio.emit = orig_emit
            with t._lifecycle_lock:
                (t._session_id, t.is_running,
                 t._capture_stalled, t._last_capture_read) = saved
                t._capture_read_started = None
                _drop_probe_records(t)


class TestPttSourceCap(unittest.TestCase):
    """Keyfi kaynak dizileri _ptt_active_sources'i sinirsiz buyutemez:
    PTT_MAX_SOURCES asilinca en eski kaynak FIFO ile dusurulur."""

    def test_sources_bounded(self):
        t = b.transcriber
        saved_running = t.is_running
        saved_sources = dict(t._ptt_active_sources)
        c = b.app.test_client()
        try:
            with t._lifecycle_lock:
                t.is_running = True
                t._ptt_active_sources.clear()
            for i in range(t.PTT_MAX_SOURCES + 4):
                r = c.post('/api/ptt', json={
                    'active': True, 'source': f'probe-src-{i}',
                    'client': 'probe', 'sequence': i},
                    headers={'X-Whisper-Token': b.APP_TOKEN})
                self.assertEqual(r.status_code, 200, r.get_json())
            self.assertLessEqual(len(t._ptt_active_sources), t.PTT_MAX_SOURCES,
                                 'kaynak kumesi kapasiteyi asti')
            self.assertNotIn('probe-src-0', t._ptt_active_sources,
                             'en eski kaynak evict edilmedi')
        finally:
            with t._lifecycle_lock:
                t.is_running = saved_running
                t._ptt_active_sources.clear()
                t._ptt_active_sources.update(saved_sources)


class TestStopSweepCorrectionDelivery(unittest.TestCase):
    """Stop supurmesi correction kaydini 'skipped' yapmaz VE in-flight
    duzeltme cevirisi sonucunu nesil darbesine ragmen kayda teslim eder
    (kayit+revision+correction_translating kimligi; id'ler tekil)."""

    def test_correction_survives_stop(self):
        t = b.transcriber
        saved = (t._result_generation, t.is_running, t._stop_in_progress)
        emits = []
        orig_emit = b.socketio.emit
        orig_translate = t.translator.translate
        release = threading.Event()
        try:
            with t._lifecycle_lock:
                t.transcriptions.append({
                    'id': PROBE_IDS[0], 'revision': 1,
                    'text': 'duzeltilmis', 'translation_status': 'pending',
                    'correction_translating': True})
            session, generation = t._session_id, t._result_generation
            snapshot = {'user_initiated': True, 'target_lang': 'TR'}
            started = threading.Event()

            def slow_translate(text, request_snapshot=None, force=False):
                started.set()
                release.wait(10)
                return 'TESLIM-CEVIRI'

            t.translator.translate = slow_translate
            b.socketio.emit = lambda e, d=None, **k: emits.append((e, d))
            fut = t.translate_executor.submit(
                t._translate_async, PROBE_IDS[0], 'duzeltilmis', snapshot,
                session, generation, None, 1, True)
            self.assertTrue(started.wait(10), 'duzeltme worker\'i baslamadi')
            # Stop: nesil darbesi + supurme — correction kaydi dokunulmamali.
            t.stop_capture()
            rec = next(r for r in t.transcriptions if r.get('id') == PROBE_IDS[0])
            self.assertIn(rec.get('translation_status'), ('pending', 'translating'),
                          'stop correction kaydini skipped yapti')
            self.assertTrue(rec.get('correction_translating'),
                            'isaret stop tarafindan silindi')
            release.set()
            fut.result(timeout=15)
            rec = next(r for r in t.transcriptions if r.get('id') == PROBE_IDS[0])
            self.assertEqual(rec.get('translation_status'), 'done',
                             'stop sonrasi duzeltme ceviri sonucu yazilamadi')
            self.assertEqual(rec.get('translation'), 'TESLIM-CEVIRI')
            self.assertFalse(rec.get('correction_translating'),
                             'terminal teslim isareti kapatmadi')
        finally:
            b.socketio.emit = orig_emit
            t.translator.translate = orig_translate
            release.set()
            with t._lifecycle_lock:
                (t._result_generation, t.is_running, t._stop_in_progress) = saved
                _drop_probe_records(t)


class TestClearThreshold(unittest.TestCase):
    """'/api/clear' sonrasi gece ulasan eski kayitlarin listeyi diriltmemesi
    icin 'cleared_through' = atanmis en yuksek id yayinlanir."""

    def test_cleared_through_emitted(self):
        t = b.transcriber
        c = b.app.test_client()
        emits = []
        orig_emit = b.socketio.emit
        saved_next = t._next_transcription_id
        try:
            with t._lifecycle_lock:
                t._next_transcription_id = max(t._next_transcription_id, 420042)
            b.socketio.emit = lambda event, data=None, **kw: emits.append((event, data))
            r = c.post('/api/clear', headers={'X-Whisper-Token': b.APP_TOKEN})
            self.assertEqual(r.status_code, 200)
        finally:
            b.socketio.emit = orig_emit
            with t._lifecycle_lock:
                t._next_transcription_id = saved_next
        clears = [d for e, d in emits if e == 'transcriptions_cleared']
        self.assertTrue(clears, 'transcriptions_cleared yayinlanmadi')
        self.assertEqual(clears[-1].get('cleared_through'), 420042,
                         'cleared_through esigi yanlis/eksik')


if __name__ == '__main__':
    unittest.main()
