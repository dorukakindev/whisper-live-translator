"""Denetim grubu 2: canli konusmanin dogrulugu (B01-B04, B20, B25).

B01 — Bos/basarisiz mikrofon cevirisi '[Çeviri başarısız]' metniyle basari
      gibi donuyordu. Artik ceviri/okunus durumu ayri alanlarla tasinir.
B02 — Alt-PTT taslagi soylenmeden konusma hafizasina 'me' turu olarak
      giriyordu. Artik yalniz 'Söyledim' onayi ekler.
B03 — Ayni onayin tekrari ikinci tur ekliyordu (onay kimligiyle idempotent).
B04 — Temizleme oncesi gecikmis onay temizlenmis konusmaya giriyordu
      (konusma nesli + instance denetimi, 409).
B20 — Elle yazilan metin akustik halusinasyon filtresine takiliyordu.
B25 — Geri yuklemede karsi taraf turu ozgun metin yerine ceviriyi aliyordu.

B14 (Cockpit okunus) icin istemci testi: test_audit_group2_frontend.js.
Gercek ses aygiti, ag veya API anahtari kullanilmaz.
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import test_audit_group1 as g1  # noqa: E402

b = g1.b
_client = g1._client
_drain_mic_executor = g1._drain_mic_executor
# Grup 1'in pytest fixture'lari yeniden kullanilir.
state_path = g1.state_path
clear_env = g1.clear_env
mic_env = g1.mic_env


@pytest.fixture(autouse=True)
def _fresh_confirmations():
    # Onay kimlikleri konusma nesli boyunca tutulur; testler birbirini etkilemesin.
    b.transcriber._said_confirmations.clear()
    yield
    b.transcriber._said_confirmations.clear()


# ── B01 / B02 ────────────────────────────────────────────────────────────────
def _mic_results(events):
    return [d for n, d in events if n == 'ptt_mic_result']


def _run_mic(env, rid, target='en'):
    c = _client()
    assert c.post('/api/ptt_mic', json={
        'active': True, 'recording_id': rid, 'target_lang': target}).status_code == 200
    r = c.post('/api/ptt_mic', json={
        'active': False, 'recording_id': rid, 'target_lang': target})
    assert r.status_code == 200, r.get_json()
    _drain_mic_executor()
    results = [d for d in _mic_results(env.events) if d.get('recording_id') == rid]
    assert len(results) == 1, f'tek kayit icin {len(results)} terminal olay'
    return results[0]


class TestMicResultContract:
    def test_failed_translation_is_not_success_text(self, mic_env, monkeypatch):
        monkeypatch.setattr(mic_env.t.translator, 'translate', lambda *a, **k: '')
        res = _run_mic(mic_env, 'b01-empty')
        assert res['success'] is True            # ASR basarili, metin korunur
        assert res['original']
        assert res['translation'] == ''
        assert res['translation_status'] == 'failed'
        assert res['romanization_status'] == 'failed'
        assert '[Çeviri başarısız]' not in repr(res)

    def test_provider_exception_single_terminal_event(self, mic_env, monkeypatch):
        def boom(*a, **k):
            raise RuntimeError('saglayici yok')
        monkeypatch.setattr(mic_env.t.translator, 'translate', boom)
        res = _run_mic(mic_env, 'b01-boom')
        assert res['success'] is False

    def test_translation_without_romanization_marked_missing(self, mic_env, monkeypatch):
        monkeypatch.setattr(mic_env.t.translator, 'translate',
                            lambda *a, **k: 'こんにちは')
        res = _run_mic(mic_env, 'b01-ja', target='ja')
        assert res['translation'] == 'こんにちは'
        assert res['translation_status'] == 'done'
        assert res['romanization_status'] == 'missing'

    def test_full_success(self, mic_env):
        res = _run_mic(mic_env, 'b01-ok')
        assert res['translation'] == 'hello there'
        assert res['translation_status'] == 'done'
        # en icin kural tabanli okunus 'approximate' isaretlenir (say_this ile ayni).
        assert res['romanization_status'] in ('done', 'approximate') and res['romanized']

    def test_mic_draft_not_added_as_said_turn(self, mic_env):
        before = list(mic_env.t.conversation_turns)
        _run_mic(mic_env, 'b02-draft')
        assert list(mic_env.t.conversation_turns) == before


# ── B03 / B04 ────────────────────────────────────────────────────────────────
def _said(c, conf, gen=None, instance=None, text='Genki desu'):
    body = {'text': text, 'turkish': 'İyiyim', 'confirmation_id': conf}
    body['conversation_generation'] = (
        b.transcriber._conversation_generation if gen is None else gen)
    body['instance_id'] = b.INSTANCE_ID if instance is None else instance
    return c.post('/api/mark_said', json=body)


def _me_turns(t):
    return [x for x in t.conversation_turns if x['role'] == 'me']


class TestMarkSaid:
    def test_same_confirmation_id_adds_one_turn(self, clear_env):
        c = _client()
        r1, r2 = _said(c, 'onay-1'), _said(c, 'onay-1')
        assert r1.get_json()['success'] and r2.get_json()['success']
        assert r2.get_json().get('duplicate') is True
        assert len(_me_turns(clear_env.t)) == 1

    def test_new_confirmation_id_repeats_turn(self, clear_env):
        c = _client()
        _said(c, 'onay-1')
        _said(c, 'onay-2')
        assert len(_me_turns(clear_env.t)) == 2

    def test_stale_generation_after_clear_rejected(self, clear_env):
        c = _client()
        old_gen = b.transcriber._conversation_generation
        assert c.post('/api/clear').status_code == 200
        r = _said(c, 'gec-onay', gen=old_gen)
        assert r.status_code == 409 and r.get_json()['stale'] is True
        assert len(clear_env.t.conversation_turns) == 0

    def test_current_generation_after_clear_accepted(self, clear_env):
        c = _client()
        c.post('/api/clear')
        assert _said(c, 'yeni-onay').status_code == 200
        assert len(_me_turns(clear_env.t)) == 1

    def test_confirmation_id_reusable_after_clear_only_in_new_generation(self, clear_env):
        c = _client()
        _said(c, 'onay-x')
        c.post('/api/clear')
        assert _said(c, 'onay-x').get_json().get('duplicate') is None
        assert len(_me_turns(clear_env.t)) == 1

    def test_other_instance_rejected(self, clear_env):
        r = _said(_client(), 'baska', instance='eski-backend')
        assert r.status_code == 409
        assert len(clear_env.t.conversation_turns) == 0

    def test_stop_capture_does_not_invalidate_confirmation(self, clear_env):
        gen = b.transcriber._conversation_generation
        with clear_env.t._lifecycle_lock:
            clear_env.t._result_generation += 1   # Durdur'un etkisi
        assert _said(_client(), 'durdur-sonrasi', gen=gen).status_code == 200

    def test_invalid_fields_400(self, clear_env):
        c = _client()
        assert c.post('/api/mark_said', json={
            'text': 'x', 'conversation_generation': '0'}).status_code == 400
        assert c.post('/api/mark_said', json={
            'text': 'x', 'confirmation_id': ['a']}).status_code == 400

    def test_status_and_clear_expose_generation(self, clear_env):
        c = _client()
        g0 = c.get('/api/status').get_json()['conversation_generation']
        c.post('/api/clear')
        cleared = [d for n, d in clear_env.events if n == 'transcriptions_cleared']
        assert cleared[-1]['conversation_generation'] == g0 + 1
        assert c.get('/api/status').get_json()['conversation_generation'] == g0 + 1


# ── B20 ──────────────────────────────────────────────────────────────────────
@pytest.fixture
def provider_gate(monkeypatch):
    calls = []

    def fake_begin(mode, text, request_id, transcript_id):
        calls.append((mode, text))
        return None, (b.jsonify({'success': True, 'stub': True}), 200)
    monkeypatch.setattr(b, '_begin_ai_request', fake_begin)
    return calls


class TestManualTextNotFiltered:
    @pytest.mark.parametrize('mode,text', [
        ('translate', 'Thank you.'),
        ('translate_dual', 'Video için teşekkür ederim.'),
        ('translate', 'Music'),
    ])
    def test_manual_translation_reaches_provider(self, provider_gate, mode, text):
        r = _client().post('/api/generate_ai_response', json={
            'text': text, 'mode': mode, 'target_lang': 'tr'})
        assert r.get_json().get('stub') is True
        assert provider_gate == [(mode, text)]

    def test_answer_mode_noise_is_not_reported_as_success(self, provider_gate):
        # "Thank you." yumusak listededir; cevap isteginde filtrelenmez (G1).
        r = _client().post('/api/generate_ai_response', json={
            'text': 'Thanks for watching!', 'mode': 'answer', 'target_lang': 'ja'})
        data = r.get_json()
        assert data['success'] is False and data['filtered'] is True
        assert provider_gate == []

    def test_acoustic_filter_still_active(self):
        assert b.transcriber._is_likely_hallucination('Thank you.')


# ── B25 ──────────────────────────────────────────────────────────────────────
class TestRestoreTurnMapping:
    def test_other_party_keeps_original_text(self):
        turn = b._conversation_turn_for_record({
            'id': 1, 'source': 'system', 'text': 'Hello.', 'translation': 'Merhaba.'})
        assert turn == {'transcript_id': 1, 'role': 'other', 'text': 'Hello.',
                        'turkish': None}

    def test_mic_capture_is_me(self):
        assert b._conversation_turn_for_record(
            {'id': 2, 'source': 'mic', 'text': 'Ohayo'})['role'] == 'me'

    def test_ptt_draft_is_not_a_turn(self):
        assert b._conversation_turn_for_record({
            'id': 3, 'source': 'ptt', 'text': 'Merhaba',
            'translation': 'Hello'}) is None

    def test_restart_matches_live_mapping(self, state_path):
        recs = [
            {'id': 1, 'revision': 0, 'source': 'system', 'text': 'Hello.',
             'translation': 'Merhaba.', 'timestamp': '12:00:00', 'date': '2026-11-18'},
            {'id': 2, 'revision': 0, 'source': 'ptt', 'text': 'Nasılsın',
             'translation': 'How are you', 'timestamp': '12:00:01', 'date': '2026-11-18'},
        ]
        for rec in recs:
            b._append_transcript_state(rec)
        t = b.WhisperWebTranscriber()
        try:
            assert [(x['role'], x['text']) for x in t.conversation_turns] == [
                ('other', 'Hello.')]
        finally:
            for ex in ('translate_executor', 'diarize_executor'):
                ex_obj = getattr(t, ex, None)
                if ex_obj is not None and hasattr(ex_obj, 'shutdown'):
                    try:
                        ex_obj.shutdown(wait=False)
                    except TypeError:
                        ex_obj.shutdown()
