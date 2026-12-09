"""Kisa cumlede erken kesim: gercek _capture_audio govdesi, sahte VAD/kismi metin.

Model/PyAudio/SciPy yuklemeden calisir. Her senaryo 30 ms'lik chunk'lardan
olusan bir akis verir; chunk degeri >= 100 ise sahte VAD 'konusma' der.
"""
import ast
import logging
import queue
import re
import threading
import time
from collections import deque
from pathlib import Path
from types import SimpleNamespace

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
TREE = ast.parse((ROOT / 'buyedektir.py').read_text(encoding='utf-8'))
KLASS = next(n for n in TREE.body if isinstance(n, ast.ClassDef)
             and n.name == 'WhisperWebTranscriber')
METHODS = {'_capture_audio', '_early_cut_ready', '_partial_snapshot', '_flush_deferred_segments'}
NS = dict(np=np, deque=deque, time=time, re=re,
          # 16 kHz cihazda resample yapilmaz; yalniz reset() cagrilir.
          StreamResampler=lambda *a: SimpleNamespace(reset=lambda: None),
          analyze_pcm16=lambda audio: {},
          adaptive_silence_seconds=lambda base, *a, **k: base,
          logger=logging.getLogger('early-cut-test'))
exec(compile(ast.Module(body=[n for n in KLASS.body
                              if isinstance(n, ast.FunctionDef) and n.name in METHODS],
                        type_ignores=[]), 'buyedektir.py', 'exec'), NS)

CHUNK = 480  # 30 ms @ 16 kHz


def run(chunks, early=True, partial=True, text='Merhaba nasılsın?',
        result_age=0.0, wrong_seq=False):
    """chunks: chunk degerleri listesi. Donus: (gonderilen segment chunk
    sayilari, erken kesim sayaci)."""
    values = iter(chunks)
    sent = []
    owner = SimpleNamespace(
        CHUNK_DURATION_MS=30, RATE=16000, _lifecycle_lock=threading.Lock(),
        _session_id=1, _result_generation=0, is_running=True, is_paused=False,
        ptt_active=False, flush_now=False, partial_enabled=partial, vad=None,
        capture_mode='system', _utterance_seq=0, MAX_UTTERANCE_S=25, MAX_PTT_S=25,
        last_emit_time=0, EMIT_INTERVAL=0.1, _capture_handshake=None,
        _signal_snapshot=None, _capture_phase='idle', audio_queue=queue.Queue(),
        _close_active_audio_stream=lambda *a, **k: True,
        _resolve_capture_device=lambda p, d: (0, {'maxInputChannels': 1,
                                                  'defaultSampleRate': 16000, 'name': 'Test'}),
        _enqueue_audio=lambda data, *args, **_kw: sent.append(len(data) // CHUNK),
        get_capture_profile=lambda: {'silence': 1.2, 'adaptive': False, 'max_utterance': 25},
        # Kismi onizleme alanlari
        _partial_inflight=False, _last_partial_time=0.0, _partial_interval_current=1.2,
        PARTIAL_SNAPSHOT_S=7.0, PARTIAL_SNAPSHOT_MIN_S=3.5, _partial_snapshot_s_current=7.0,
        _partial_under_pressure=lambda: False,
        # Erken kesim alanlari (production varsayilanlariyla ayni)
        early_cut_enabled=early, EARLY_CUT_SILENCE_S=0.5, EARLY_CUT_MIN_SPEECH_S=1.0,
        EARLY_CUT_MAX_AGE_S=1.5, EARLY_CUT_MAX_UNCOVERED_S=0.3,
        _early_cut_count=0, _last_partial_result=None,
    )
    for name in ('_early_cut_ready', '_partial_snapshot', '_flush_deferred_segments'):
        setattr(owner, name, NS[name].__get__(owner))

    def fake_partial(snap, session_id, seq, generation):
        # Gercek worker gibi: kendi cumlesinin metnini zaman damgasiyla yazar.
        owner._last_partial_result = (session_id, generation, seq - 1 if wrong_seq else seq,
                                      text, time.monotonic() - result_age)
        owner._partial_inflight = False

    owner._transcribe_partial = fake_partial
    owner._partial_executor = SimpleNamespace(submit=lambda fn, *a: fn(*a))

    def read(count, **kwargs):
        try:
            value = next(values)
        except StopIteration:
            owner.is_running = False
            value = 0
        return np.full(count, value, dtype=np.int16).tobytes()

    NS.update(
        pyaudio=SimpleNamespace(paInt16=8, PyAudio=lambda: SimpleNamespace(
            open=lambda **kw: SimpleNamespace(read=read))),
        socketio=SimpleNamespace(emit=lambda *a, **k: None),
        _vad_is_speech=lambda vad, data, rate: data[0] >= 100,
        _record_health_error=lambda code: None)
    NS['_capture_audio'](owner, 0, 1)
    return sent, owner._early_cut_count


PRE = 6          # pre_speech tamponu (180 ms)
FULL = 40        # 1.2 sn normal sessizlik esigi
EARLY = 17       # 0.51 sn: EARLY_CUT_SILENCE_S'i gecen ilk chunk
SPEECH = [200] * 50            # 1.5 sn konusma
TAIL = [0] * 80                # 2.4 sn sessizlik
STREAM = [0] * 10 + SPEECH + TAIL
NORMAL = ([PRE + 50 + FULL], 0)


def test_disabled_keeps_old_behavior():
    # Kapaliyken birebir eski davranis: tam 1.2 sn sessizlik beklenir.
    assert run(STREAM, early=False) == NORMAL


def test_punctuated_stable_partial_cuts_early():
    assert run(STREAM) == ([PRE + 50 + EARLY], 1)


def test_spaceless_script_cuts_early():
    # Japonca (bosluksuz) yeterli uzunlukta -> kesilir.
    assert run(STREAM, text='今日は暑いですね。')[1] == 1


def test_unfinished_or_single_word_text_waits():
    # Noktalama yok / uc nokta / tek kelime -> beklenir.
    for bad in ('Merhaba nasılsın', 'Şey ben...', 'Bence…', 'Tamam.'):
        assert run(STREAM, text=bad) == NORMAL, bad


def test_partial_disabled_waits():
    assert run(STREAM, partial=False) == NORMAL


def test_short_speech_waits():
    # Kisa konusma (0.6 sn) -> kesilmez.
    assert run([0] * 10 + [200] * 20 + TAIL) == ([PRE + 20 + FULL], 0)


def test_stale_or_foreign_partial_waits():
    # 1.5 sn'den eski ya da baska cumleye ait kismi metin -> kesilmez.
    assert run(STREAM, result_age=2.0) == NORMAL
    assert run(STREAM, wrong_seq=True) == NORMAL


def test_resumed_speech_is_never_cut():
    # 0.3 sn'lik duraklamadan sonra konusma suruyorsa tek segment kalir.
    resumed = [0] * 10 + SPEECH + [0] * 10 + [200] * 30 + TAIL
    assert run(resumed) == ([PRE + 50 + 10 + 30 + EARLY], 1)


def test_toggle_route_contract():
    """/api/early_cut_toggle: bool dogrulama, settings_updated, /api/stats alanlari."""
    import os
    import sys
    from unittest.mock import patch
    os.environ.setdefault('WHISPER_SKIP_API_VERIFY', '1')
    sys.path.insert(0, str(ROOT))
    import buyedektir as b

    client = b.app.test_client()
    headers = {'X-Whisper-Token': b.APP_TOKEN}
    original = b.transcriber.early_cut_enabled
    emitted = []
    try:
        with patch.object(b.socketio, 'emit',
                          side_effect=lambda name, *a, **k: emitted.append((name, a))):
            for bad in ({'enabled': 'evet'}, {'enabled': 1}, {}, None):
                response = client.post('/api/early_cut_toggle', json=bad, headers=headers)
                assert response.status_code == 400, bad
                assert response.get_json()['success'] is False
            assert emitted == [], 'gecersiz istek ayar yaymamali'
            assert client.post('/api/early_cut_toggle',
                               json={'enabled': True}).status_code == 403
            for value in (True, False):
                body = client.post('/api/early_cut_toggle', json={'enabled': value},
                                   headers=headers).get_json()
                assert body['success'] is True and body['enabled'] is value
                assert body['partial_enabled'] == b.transcriber.partial_enabled
                name, args = emitted[-1]
                assert name == 'settings_updated'
                assert args[0]['early_cut_enabled'] is value
                stats = client.get('/api/stats', headers=headers).get_json()['performance']
                assert stats['early_cut_enabled'] is value
                assert isinstance(stats['early_cuts'], int)
    finally:
        b.transcriber.early_cut_enabled = original


if __name__ == '__main__':
    # test_smoke.py bu dosyayi dogrudan calistirir; pytest olmadan da kossun.
    for _name, _fn in sorted(globals().items()):
        if _name.startswith('test_') and callable(_fn):
            _fn()
    print('Erken kesim testleri gecti')

