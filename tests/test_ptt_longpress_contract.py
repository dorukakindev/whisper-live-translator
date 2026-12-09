"""Y13 — PTT uzun-basis sozlesmesi: ust sinir + kuyruk sinir kilitleri.

Uc bagimsiz eksen dogrulanir:
  1) Capture-modu PTT tamponu MAX_PTT_S'i asinca ZORLA BOLUNUR
     (tus-birakma olayi hic gelmezse ses sinirsiz birikmez);
  2) MicRecorder MAX_RECORDING_S orneklemeyi durdurur, kullaniciya
     'error' bildirimi cikar ve stop() toplanan sesi YINE de teslim eder;
  3) Yarim kalan slot rezervasyonu (_schedule_mic_slot_guard) stop
     hic gelmezse _mic_job_slots'u geri verir;
  4) audio_queue ust siniri dolunca en eski ses dusurulur + bir kez
     'transcription_lagging' emit edilir.
"""
import os
import sys
import types
import unittest
import queue as _queue
from unittest.mock import patch

os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import buyedektir as b
from test_capture_lifecycle import (
    _LifecycleState, _FeederStream, _fake_host, _collect_emits,
    _wait_for, _client, _FakeModel,
)


class PttCaptureForceSplitTests(unittest.TestCase):
    """ptt_buffer MAX_PTT_S ust sinirindaki zorla-bolme davranisi."""

    def setUp(self):
        self._life = _LifecycleState().__enter__()
        self.t = self._life.t
        self.client = _client()
        self.t.current_model = _FakeModel()
        self.t.capture_mode = 'system'
        # PTT sira defteri global transcriber'da yasar: onceki testler ayni
        # 'sayfaA' istemcisiyle daha yuksek sira gondermis olabilir; aksi halde
        # bu testin sequence=1 komutu 'stale' sayilip yok sayilir.
        self._saved_ptt = (dict(self.t._ptt_sequences),
                           dict(self.t._ptt_retired_clients))
        self.t._ptt_sequences.clear()
        self.t._ptt_retired_clients.clear()

    def tearDown(self):
        # PTT hic birakilmadi: kaynak sizmasin (sonraki testler ptt_active
        # kalmasin) — birak + durdur.
        self.client.post('/api/ptt', json={
            'active': False, 'client': 'sayfaA', 'sequence': 99})
        self.client.post('/api/stop', json={})
        self.t._ptt_sequences.clear()
        self.t._ptt_sequences.update(self._saved_ptt[0])
        self.t._ptt_retired_clients.clear()
        self.t._ptt_retired_clients.update(self._saved_ptt[1])
        self._life.__exit__(None, None, None)

    def test_ptt_buffer_force_splits_at_cap(self):
        feeder = _queue.Queue()
        stream = _FeederStream(feeder)
        host = _fake_host(stream=stream)
        events, emit_patch = _collect_emits()
        enqueued = []
        chunk = lambda: b'\x01' * (self.t.CHUNK_SIZE * 2)
        with emit_patch, patch.object(b.pyaudio, 'PyAudio', return_value=host), \
                patch.object(self.t, 'MAX_PTT_S', self.t.CHUNK_SIZE * 3 / self.t.RATE):
            orig = self.t._enqueue_audio

            # Guncel imza metadata (kaynak zaman damgasi) da tasir.
            def spy(audio, sid, cgen, metadata=None, **kw):
                enqueued.append(len(audio))
                return orig(audio, sid, cgen, metadata, **kw)

            with patch.object(self.t, '_enqueue_audio', side_effect=spy):
                r = self.client.post('/api/start', json={'device_id': 0})
                self.assertTrue(r.get_json()['success'])
                self.client.post('/api/ptt', json={
                    'active': True, 'client': 'sayfaA', 'sequence': 1})
                # 3-kare esik: 3. karede zorla bolme, tampon sifirlanip
                # birikmeye devam eder; birakma olayi hic gelmese bile
                # her esikte bir segment kuyruga girer.
                for _ in range(4):
                    feeder.put(chunk())
                self.assertTrue(_wait_for(lambda: len(enqueued) >= 1, timeout=5),
                                'ust sinirda zorla bolunen ses kuyruga girmedi')
                self.assertEqual(enqueued[0], self.t.CHUNK_SIZE * 3,
                                 'bolunen parca esik kadar ses tasimiyor')
                # Tus hala basili: ikinci esikte ikinci segment uretilmeli.
                for _ in range(3):
                    feeder.put(chunk())
                self.assertTrue(_wait_for(lambda: len(enqueued) >= 2, timeout=5),
                                f'ikinci ust sinir bolmesi uretilmedi: {enqueued}')
        self.assertEqual(len(enqueued), 2,
                         f'beklenmedik ek bolme/duplikasyon: {enqueued}')
        for n in enqueued:
            self.assertEqual(n, self.t.CHUNK_SIZE * 3)


class _FakeMicStream:
    """read(): beslenen kareleri sirayla dondurur; bosken bloklanir —
    ust sinirin ne zaman dolacagini test belirler."""

    def __init__(self):
        self.feeder = _queue.Queue()
        self.reads = 0
        self.closed = False

    def read(self, n, exception_on_overflow=False):
        self.reads += 1
        return self.feeder.get(timeout=5)

    def stop_stream(self):
        pass

    def close(self):
        self.closed = True


def _fake_pyaudio_module(stream):
    mod = types.ModuleType('pyaudiowpatch')
    mod.paInt16 = 8

    class _Host:
        def get_device_info_by_index(self, i):
            return {'index': i, 'maxInputChannels': 1,
                    'defaultSampleRate': 16000}

        def get_default_input_device_info(self):
            return self.get_device_info_by_index(0)

        def get_device_count(self):
            return 1

        def open(self, **_kw):
            return stream

        def terminate(self):
            pass

    mod.PyAudio = _Host
    return mod


class MicRecorderCapTests(unittest.TestCase):
    """/api/ptt mikrofon kaydinda MAX_RECORDING_S ust sinir sozlesmesi."""

    def setUp(self):
        self.rec = b.MicRecorder()

    def tearDown(self):
        self.rec.is_recording = False
        self.rec.stop()
        if self.rec.thread:
            self.rec.thread.join(timeout=3)

    def test_cap_stops_recording_and_stop_returns_audio(self):
        stream = _FakeMicStream()
        events = []

        def _emit(name, data=None, **kw):
            events.append((name, data))

        with patch.dict(sys.modules,
                        {'pyaudiowpatch': _fake_pyaudio_module(stream)}), \
                patch.object(b.socketio, 'emit', _emit), \
                patch.object(self.rec, 'MAX_RECORDING_S', 0.5):
            self.assertTrue(self.rec.start())
            # 0.5sn @16000 = 8000 ornek = 8 kare: besleyince ust sinir dolar.
            for _ in range(8):
                stream.feeder.put(b'\x00' * 2048)
            self.assertTrue(_wait_for(lambda: not self.rec.is_recording, 5),
                            'MAX_RECORDING_S ust sinirinda kayit durmadi')
            # Kullanici bilgilendirildi
            errs = [d for n, d in events if n == 'error']
            self.assertTrue(any('durduruldu' in (e or {}).get('message', '')
                                for e in errs),
                            f'ust sinir bildirimi emit edilmedi: {events}')
            audio = self.rec.stop()
            self.assertIsNotNone(audio, 'ust sinirda duran kaydin sesi kayboldu')
            self.assertAlmostEqual(len(audio) / self.rec.rate, 0.5, places=1)

    def test_abandoned_slot_reservation_is_reclaimed(self):
        # Start yolunun ayirdigi slotu taklit et: rezervasyon sahibi slotu
        # gercekten dusurmus say, sonra stop hic gelmeden kayit bitsin.
        acquired = b._mic_job_slots.acquire(blocking=False)
        self.assertTrue(acquired, 'test slotu ayiramadi (baska is suruyor?)')
        rec = b.mic_recorder
        rec._job_slot_reserved = True
        rec.recording_id = 'abandoned-rid'
        rec.is_recording = False
        try:
            b._schedule_mic_slot_guard('abandoned-rid')
            self.assertTrue(_wait_for(
                lambda: not rec._job_slot_reserved, timeout=4.5),
                'yarim rezervasyon guard tarafindan geri alinmadi')
            reacquired = b._mic_job_slots.acquire(blocking=False)
            self.assertTrue(reacquired, 'guard slotu serbest birakmadi')
            b._mic_job_slots.release()
        finally:
            rec._job_slot_reserved = False
            rec.recording_id = None


class AudioQueueBoundTests(unittest.TestCase):
    """audio_queue dolunca en-eski duser + tek sefer lagging emit'i."""

    def test_full_queue_drops_oldest_and_warns_once(self):
        t = b.WhisperWebTranscriber()
        events = []
        with patch.object(b.socketio, 'emit',
                          lambda n, d=None, **kw: events.append(n)):
            for i in range(7):
                t._enqueue_audio_unlocked(np.full(8, i, dtype=np.int16))
        self.assertLessEqual(t.audio_queue.qsize(), 5)
        kept = [t.audio_queue.get_nowait()[0] for _ in range(5)]
        self.assertEqual(kept, [2, 3, 4, 5, 6],
                         f'en eski iki ses dusurulmeliydi: {kept}')
        self.assertIn('transcription_lagging', events)


if __name__ == '__main__':
    unittest.main()
