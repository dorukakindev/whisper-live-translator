"""Sentetik soak/stres testi — gercek donanim/saglayici cagrisi yok.

SOAK_SECONDS ile ayarlanan sure boyunca gercek /api yuzeyi uzerinden:
  * hizli transkript akisi (queue-tabanli fake stream + stub model),
  * yavas ceviri (0.05sn/istek stub — translate_executor birikimi icin),
  * model kilidi cekismesi (final + partial ayni _model_lock'u paylasir),
  * kuyruk dolmasi (sentetik akis modelden hizli),
  * PTT bas-birak donguleri (/api/ptt),
  * periyodik start/stop donguleri (/api/start + /api/stop),
  * konusmaci diarization (tek-slot admission + gecikmeli etiketleme yolu)

her SAMPLE_EVERY saniyede metrik orneklenir: RSS (MB), thread sayisi,
audio_queue derinligi, emit sayilari, driver hatalari. Sonunda executor
birikimi, thread/RSS buyumesi ve hata sayaci dogrulanir.

SINIRLAR: model stub'dir — faster-whisper gercek bellek/gecikme davranisini
kanitlamaz; test kutusu kucuk bir VM'dir; gercek konusma performansi
kanitlanmamis. Yalniz kaynak sizintisi, bayat-oturum sizmasi ve kuyruk
sinirlarinin uzun vadede bozulmadigi dogrulanir.
"""
import gc
import os
import queue
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, _ROOT)
_TMP = tempfile.mkdtemp(prefix='wlt-soak-')
os.environ.setdefault('WHISPER_SKIP_DOTENV', '1')
os.environ['WHISPER_SKIP_API_VERIFY'] = '1'
os.environ['WHISPER_SPEAKER_PROFILE_FILE'] = os.path.join(
    _TMP, 'speaker_profiles.json')

import numpy as np  # noqa: E402
import buyedektir as b  # noqa: E402

SOAK_SECONDS = int(os.environ.get('SOAK_SECONDS', '180'))
SAMPLE_EVERY = 5.0
STOP_CYCLE_EVERY = 45
PTT_CYCLE_EVERY = 7
AI_CYCLE_EVERY = 11
# Stub yukte bellek buyumesi sinir (MiB); Windows olcumlu 180sn kosu ~+2 MiB verdi.
RSS_MAX_GROWTH_MB = float(os.environ.get('SOAK_RSS_MAX_GROWTH_MB', '128'))


def _windows_working_set_mb():
    """GetProcessMemoryInfo ile calisma kumesi (yeni bagimlilik yok)."""
    import ctypes
    from ctypes import wintypes

    class _Counters(ctypes.Structure):
        _fields_ = [('cb', wintypes.DWORD),
                    ('PageFaultCount', wintypes.DWORD),
                    ('PeakWorkingSetSize', ctypes.c_size_t),
                    ('WorkingSetSize', ctypes.c_size_t),
                    ('QuotaPeakPagedPoolUsage', ctypes.c_size_t),
                    ('QuotaPagedPoolUsage', ctypes.c_size_t),
                    ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t),
                    ('QuotaNonPagedPoolUsage', ctypes.c_size_t),
                    ('PagefileUsage', ctypes.c_size_t),
                    ('PeakPagefileUsage', ctypes.c_size_t)]

    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel32.GetCurrentProcess.restype = wintypes.HANDLE
    # 64-bit handle kesilmesin diye imzalar acikca verilir.
    query = kernel32.K32GetProcessMemoryInfo
    query.argtypes = [wintypes.HANDLE, ctypes.POINTER(_Counters), wintypes.DWORD]
    query.restype = wintypes.BOOL
    counters = _Counters()
    counters.cb = ctypes.sizeof(_Counters)
    if not query(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
        return None
    return counters.WorkingSetSize / (1024.0 * 1024.0)


def _rss_mb():
    """Yerlesik bellek (MiB); olculemiyorsa None — sahte -1 degeri uretilmez."""
    if sys.platform == 'win32':
        try:
            value = _windows_working_set_mb()
            if value:
                return value
        except (OSError, AttributeError, ValueError):
            pass
    try:
        with open('/proc/self/status') as f:
            for line in f:
                if line.startswith('VmRSS'):
                    return int(line.split()[1]) / 1024.0
    except (OSError, ValueError, IndexError):
        pass
    try:
        import psutil  # yalniz kuruluysa; zorunlu bagimlilik degil
        return psutil.Process().memory_info().rss / (1024.0 * 1024.0)
    except Exception:                              # noqa: BLE001
        return None


def _rss_supported():
    return sys.platform == 'win32' or os.path.exists('/proc/self/status')


def _round_mb(value):
    return None if value is None else round(value, 1)


class _FeederStream:
    """read() kuyruktan kare verir; bos kalinca 32ms sessizlik."""

    def __init__(self):
        self.feeder = queue.Queue()
        self.reads = 0
        self.closed = False

    def read(self, n, exception_on_overflow=False):
        self.reads += 1
        try:
            return self.feeder.get(timeout=0.2)
        except queue.Empty:
            return b'\x00' * (n * 2)

    def feed(self, noise=4, silence=24):
        # Gercek konusma deseni: kisa ses patlamasi + VAD'in segmenti
        # kesecegi kadar sessizlik (yoksa hic finalize olmaz).
        for _ in range(noise):
            self.feeder.put(b'\x11' * 1024)
        for _ in range(silence):
            self.feeder.put(b'\x00' * 1024)

    def stop_stream(self):
        pass

    def close(self):
        self.closed = True


class _FakeHost:
    def __init__(self, stream):
        self._stream = stream

    def get_device_info_by_index(self, idx):
        return {'index': idx, 'name': 'soak-loopback', 'maxInputChannels': 1,
                'defaultSampleRate': 16000}

    def get_default_output_device_info(self):
        return {'index': 0, 'name': 'soak-loopback', 'defaultSampleRate': 16000}

    def open(self, **kw):
        return self._stream

    def terminate(self):
        pass


class _FakeModel:
    """Kucuk gecikmeli stub model — _model_lock cekismesi uretir."""

    def __init__(self):
        self.calls = 0
        self.lock = threading.Lock()
        self.counter = 0

    def transcribe(self, audio, **kw):
        with self.lock:
            self.calls += 1
        time.sleep(0.02)
        with self.lock:
            self.counter += 1
            n = self.counter
        seg = type('S', (), {'text': f'segment-{n}'})()
        info = type('I', (), {'language': 'en', 'language_probability': 0.9})()
        return [seg], info


def _client():
    c = b.app.test_client()
    c.environ_base['HTTP_X_WHISPER_TOKEN'] = b.APP_TOKEN
    return c


def _slow_identify(audio_data, sample_rate=16000, ownership=None):
    """identify_speaker stub'i: pyannote'a cikmadan tek-slot cekismesi
    uretir; 60ms gecikme _diarize_busy_skips yolunu da gercekci doldurur.
    ownership: guncel cagri sahiplik ucunu da iletir (gercek imzayla ayni)."""
    time.sleep(0.06)
    return '00', 'Konuşmacı 1'


class _FakeResponder:
    """answer_question stub'i: gercek saglayici yok, JSON sozlesmesi korunur.
    80ms gecikme _ai_executor cekismesi + ai_options_partial yayilmasini
    gercekci bicimde uretir."""

    def __init__(self):
        self.calls = 0
        # start_capture gercek responder'in _token_lock'unu kullanir.
        self._token_lock = threading.Lock()

    def snapshot_response_request(self):
        # Gercek responder istek basinda tek ayar goruntusu alir (B23).
        return {'provider': 'stub', 'api_key': None, 'url': '', 'model': 'stub',
                'cheap_mode': False}

    def answer_question(self, _prompt, json_mode=False, max_tokens=0,
                        response_snapshot=None, on_stream_text=None, **kw):
        self.calls += 1
        time.sleep(0.08)
        return {'response': '{"options":[{"translation":"konnitiwa tesuto",'
                            '"turkish":"merhaba test","romanized":"kon niçi va tesuto"}],'
                            '"detected_lang":"ja"}'}


def run_soak(duration):
    t = b.transcriber
    client = _client()
    stream = _FeederStream()
    host = _FakeHost(stream)
    fake_model = _FakeModel()
    fake_responder = _FakeResponder()
    saved_model = t.current_model
    saved_name = t.current_model_name
    saved_responder = t.openai_responder
    t.current_model = fake_model
    t.current_model_name = 'soak-stub'
    t.openai_responder = fake_responder

    emitted = {'news': 0, 'partials': 0, 'lagging': 0, 'stopped': 0,
               'started': 0, 'errors': 0, 'ptt': 0, 'ai_partial': 0,
               'speaker_id': 0}

    def _emit(name, data=None, **kw):
        if name == 'new_transcription':
            emitted['news'] += 1
        elif name == 'partial_transcription':
            emitted['partials'] += 1
        elif name == 'transcription_lagging':
            emitted['lagging'] += 1
        elif name == 'capture_stopped':
            emitted['stopped'] += 1
        elif name == 'capture_started':
            emitted['started'] += 1
        elif name == 'ptt_mic_result':
            emitted['ptt'] += 1
        elif name == 'ai_options_partial':
            emitted['ai_partial'] += 1
        elif name == 'speaker_identified':
            emitted['speaker_id'] += 1
        elif name in ('error', 'transcription_error'):
            emitted['errors'] += 1

    def _slow_translate(text, **kw):
        time.sleep(0.05)
        return 'ceviri-' + str(len(text or ''))

    samples = []
    errors = []
    http_status = []
    stop_flag = threading.Event()
    t0 = time.monotonic()

    def _record_http(path, resp):
        try:
            http_status.append((path, resp.status_code))
        except Exception:
            pass

    def _load_driver():
        """Hizli transkript akisi + model-lock cekismesi (partial dogrudan)."""
        while not stop_flag.is_set():
            stream.feed()
            time.sleep(0.05)
            try:
                with t._lifecycle_lock:
                    sid, useq, gen = (t._session_id, t._utterance_seq,
                                      t._result_generation)
                if t.is_running and not t.is_paused:
                    t._transcribe_partial(
                        np.zeros(t.CHUNK_SIZE * 3, dtype=np.int16),
                        sid, useq, gen)
            except Exception as exc:               # noqa: BLE001
                errors.append(f'partial:{exc}')

    def _ptt_driver():
        seq = 0
        while not stop_flag.wait(PTT_CYCLE_EVERY):
            try:
                seq += 1
                r = client.post('/api/ptt', json={
                    'active': True, 'source': 'soak', 'client': 'soak-cli',
                    'sequence': seq})
                _record_http('ptt-start', r)
                stream.feed(noise=4, silence=0)
                time.sleep(0.15)
                seq += 1
                r = client.post('/api/ptt', json={
                    'active': False, 'source': 'soak', 'client': 'soak-cli',
                    'sequence': seq})
                _record_http('ptt-stop', r)
            except Exception as exc:               # noqa: BLE001
                errors.append(f'ptt:{exc}')

    def _cycle_driver():
        while not stop_flag.wait(STOP_CYCLE_EVERY):
            try:
                r = client.post('/api/stop')
                _record_http('stop', r)
                time.sleep(0.2)
                r = client.post('/api/start', json={'device_id': 0,
                                                    'whisper_language': 'tr',
                                                    'speaker_diarization': True})
                _record_http('start', r)
            except Exception as exc:               # noqa: BLE001
                errors.append(f'cycle:{exc}')

    def _ai_driver():
        """Cevap-onerisi yolu: paralel _ai_executor cagrilari + ai_options_
        partial yayilmasi + dedup, PTT/capture yuku altinda kilitlenmesin."""
        seq = 0
        while not stop_flag.wait(AI_CYCLE_EVERY):
            try:
                seq += 1
                r = client.post('/api/generate_ai_response', json={
                    'text': f'Bugun hava cok guzel, disari cikmak ister misin {seq}',
                    'mode': 'answer', 'target_lang': 'ja',
                    'request_id': f'soak-ai-{seq}',
                    'transcript_id': f'soak-t{seq}'})
                _record_http('ai', r)
            except Exception as exc:               # noqa: BLE001
                errors.append(f'ai:{exc}')

    def _sampler():
        while not stop_flag.is_set():
            samples.append({
                't': round(time.monotonic() - t0, 1),
                'rss': _round_mb(_rss_mb()),
                'threads': threading.active_count(),
                'queue': t.audio_queue.qsize(),
                'news': emitted['news'],
                'partials': emitted['partials'],
            })
            stop_flag.wait(SAMPLE_EVERY)

    baseline_threads = threading.active_count()
    baseline_rss = _rss_mb()
    try:
        with patch.object(b.socketio, 'emit', _emit), \
             patch.object(b.pyaudio, 'PyAudio', return_value=host), \
             patch.object(b, 'TRANSCRIPT_FILE',
                          os.path.join(_TMP, 'transcriptions.txt')), \
             patch.object(t.diarizer, 'ensure_ready', return_value=True), \
             patch.object(t.diarizer, 'identify_speaker', _slow_identify), \
             patch.object(t.translator, 'translate', _slow_translate):
            r = client.post('/api/start', json={'device_id': 0,
                                                'whisper_language': 'tr',
                                                'speaker_diarization': True})
            _record_http('start', r)
            for fn in (_load_driver, _ptt_driver, _cycle_driver,
                       _ai_driver, _sampler):
                threading.Thread(target=fn, daemon=True).start()
            stop_flag.wait(duration)
            stop_flag.set()
            try:
                r = client.post('/api/stop')
                _record_http('stop', r)
            except Exception as exc:               # noqa: BLE001
                errors.append(f'final-stop:{exc}')
    finally:
        t.current_model = saved_model
        t.current_model_name = saved_name
        t.openai_responder = saved_responder

    gc.collect()
    # Ceviri kuyrugu sinirli scheduler'in kendi sayacindan okunur.
    backlog = t.translate_executor.snapshot()['pending']
    diarize_backlog = getattr(t.diarize_executor, '_work_queue', None)
    # Tek-slot admission sozlesmesi: soak sonunda slot serbest olmali —
    # sizan bir acquire sonraki oturumlarda etiketlemeyi kalici susturur.
    diarize_slot_free = t._diarize_slot.acquire(blocking=False)
    if diarize_slot_free:
        t._diarize_slot.release()
    model_calls = fake_model.calls
    report = {
        'duration_s': round(time.monotonic() - t0, 1),
        'samples': samples,
        'emitted': dict(emitted),
        'errors': errors[:20],
        'http_status_tail': http_status[-10:],
        'http_non2xx': sum(1 for _p, s in http_status if s >= 400),
        'rss_start': _round_mb(baseline_rss), 'rss_end': _round_mb(_rss_mb()),
        'threads_start': baseline_threads,
        'threads_end': threading.active_count(),
        'model_calls': model_calls,
        'stream_reads': stream.reads,
        'translate_backlog': backlog,
        'diarize_backlog': (diarize_backlog.qsize()
                            if diarize_backlog is not None else -1),
        'diarize_busy_skips': t._diarize_busy_skips,
        'diarize_slot_free': diarize_slot_free,
        'transcript_bytes': os.path.getsize(
            os.path.join(_TMP, 'transcriptions.txt'))
            if os.path.exists(os.path.join(_TMP, 'transcriptions.txt')) else 0,
        'ai_responder_calls': fake_responder.calls,
    }
    q = [s['queue'] for s in samples] or [0]
    rss = [s['rss'] for s in samples if s['rss'] is not None]
    report['queue_max'] = max(q)
    # Desteklenmeyen olcum 'unsupported' kalir; -1 farki 0 buyume gibi gorunmez.
    report['rss_samples'] = len(rss)
    report['rss_supported'] = (baseline_rss is not None and report['rss_end'] is not None
                               and bool(rss))
    if report['rss_supported']:
        report['rss_max'] = max(rss)
        report['rss_delta'] = round(report['rss_end'] - baseline_rss, 1)
        report['rss_peak_delta'] = round(max(rss) - baseline_rss, 1)
    else:
        report['rss_max'] = report['rss_delta'] = report['rss_peak_delta'] = 'unsupported'
    report['threads_delta'] = report['threads_end'] - baseline_threads
    return report, t


class MemoryProbeTests(unittest.TestCase):
    """Hizli: soak kosmadan bellek olcumunun gercekten alindigini dogrular."""

    def test_rss_probe_measures_on_supported_platforms(self):
        value = _rss_mb()
        if not _rss_supported():
            self.skipTest('bu platformda bellek olcumu desteklenmiyor')
        self.assertIsNotNone(value, 'desteklenen platformda bellek olculemedi')
        self.assertGreater(value, 1.0, f'gercekci olmayan bellek degeri: {value}')
        self.assertLess(value, 1024.0 * 1024.0, f'gercekci olmayan bellek degeri: {value}')

    def test_rss_probe_tracks_allocation(self):
        if not _rss_supported():
            self.skipTest('bu platformda bellek olcumu desteklenmiyor')
        before = _rss_mb()
        block = np.ones(64 * 1024 * 1024, dtype=np.uint8)  # 64 MiB, sayfalari dokunulmus
        after = _rss_mb()
        del block
        self.assertGreater(after - before, 32.0,
                           f'olcum ayrilan bellegi gormedi: {before} -> {after}')


class SoakTests(unittest.TestCase):
    def test_soak_window(self):
        report, t = run_soak(SOAK_SECONDS)
        print('\n=== SOAK RAPORU ===')
        for k, v in report.items():
            if k == 'samples':
                print(f'samples: {len(v)} nokta; ilk={v[0]}; son={v[-1]}')
            else:
                print(f'{k}: {v}')
        print('=== /SOAK RAPORU ===\n')
        self.assertFalse(t.is_running, 'soak sonunda capture hala calisiyor')
        if _rss_supported():
            self.assertTrue(report['rss_supported'],
                            'bellek olcumu desteklenen platformda alinamadi')
            self.assertGreaterEqual(report['rss_samples'], 1, 'hic bellek ornegi yok')
            self.assertLessEqual(report['rss_delta'], RSS_MAX_GROWTH_MB,
                                 f'bellek buyumesi supheli: +{report["rss_delta"]} MiB')
            self.assertLessEqual(report['rss_peak_delta'], RSS_MAX_GROWTH_MB,
                                 f'tepe bellek buyumesi supheli: +{report["rss_peak_delta"]} MiB')
        self.assertFalse(report['errors'],
                         f'soak sirasinda hata: {report["errors"]}')
        self.assertLessEqual(report['threads_delta'], 25,
                             f'thread sizintisi suphesi: +{report["threads_delta"]}')
        self.assertLessEqual(report['translate_backlog'], 4,
                             'ceviri executor birikimi sinirsiz buyudu')
        self.assertTrue(report['diarize_slot_free'],
                        'diarize slot iadesi sizdi — sonraki etiketlemeler susar')
        self.assertLessEqual(report['diarize_backlog'], 2,
                             'diarize executor birikimi sinirsiz buyudu')
        self.assertGreaterEqual(report['emitted']['speaker_id'], 1,
                                'diarization yolu hic etiket uretmedi — soak '
                                'kapsami disinda kaldi')
        self.assertGreaterEqual(report['emitted']['news'], 3,
                                'hic transkript uretilmedi — soak veri uretmedi')
        ai_posts = sum(1 for p, _s in report['http_status_tail'] if p == 'ai')
        self.assertGreaterEqual(
            report['ai_responder_calls'], 1,
            'AI surucusu hic cagri uretmedi — yanit yolu soak kapsami disinda kaldi')


if __name__ == '__main__':
    unittest.main(verbosity=2)
