"""Kod inceleme bulgulari icin regresyonlar. Ag, ses aygiti veya anahtar yok."""
import json
from types import SimpleNamespace
from unittest.mock import patch

import pytest

import test_audit_group1 as g1

b = g1.b
_client = g1._client
state_path = g1.state_path
clear_env = g1.clear_env


@pytest.fixture
def talk(clear_env):
    t = clear_env.t
    saved = list(t.said_turns)
    t.said_turns.clear()
    t._said_confirmations.clear()
    with patch.object(t.openai_responder, 'api_key', 'synthetic'), \
            patch.object(t.openai_responder, 'response_provider', 'openai_official'):
        yield clear_env
    t.said_turns.clear()
    t.said_turns.extend(saved)
    t._said_confirmations.clear()


def _add(t, text, source='system'):
    with t._lifecycle_lock:
        t._next_transcription_id += 1
        record = g1._record(t._next_transcription_id, text, source=source)
        t.transcriptions.append(record)
        b._append_transcript_state(record)


def _summary_prompt(t):
    with patch.object(t.openai_responder, 'answer_question',
                      return_value={'response': 'ozet'}) as answer:
        assert _client().post('/api/ai_chat', json={'action': 'summary'}).get_json()['success']
    return answer.call_args.args[0]


def _say(text, confirmation_id, turkish='anlam'):
    return _client().post('/api/mark_said', json={
        'text': text, 'turkish': turkish, 'confirmation_id': confirmation_id}).get_json()


# ── 1: ozet baglami ──────────────────────────────────────────────────────────
def test_summary_skips_unsaid_draft_and_keeps_confirmed_reply_in_order(talk):
    _add(talk.t, 'first question')
    _add(talk.t, 'unsaid draft', source='ptt')
    assert _say('confirmed reply', 'c1')['persisted'] is True
    _add(talk.t, 'second question')
    prompt = _summary_prompt(talk.t)
    assert 'unsaid draft' not in prompt
    assert (prompt.index('first question') < prompt.index('[Ben]: confirmed reply (anlam)')
            < prompt.index('second question'))


# ── 2: onay kaliciligi ───────────────────────────────────────────────────────
def test_confirmed_reply_survives_restart_exactly_once(talk):
    _add(talk.t, 'question')
    _say('confirmed reply', 'c1')
    assert _say('confirmed reply', 'c1')['duplicate'] is True
    _add(talk.t, 'follow up')
    restored = b.WhisperWebTranscriber()
    assert [x['text'] for x in restored.conversation_turns] == [
        'question', 'confirmed reply', 'follow up']
    assert [e['text'] for e in restored.said_turns] == ['confirmed reply']
    assert 'c1' in restored._said_confirmations


def test_confirmed_reply_survives_compaction_and_respects_clear(talk, monkeypatch):
    _add(talk.t, 'question')
    _say('keep me', 'c1')
    monkeypatch.setattr(b, 'TRANSCRIPT_MAX_BYTES', 600)
    for index in range(12):
        _add(talk.t, 'long line %d ' % index + 'x' * 60)
    b._flush_data_writer()
    assert '{"snapshot": true}' in talk.path.read_text(encoding='utf-8')
    assert [e['text'] for e in b._load_said_events()] == ['keep me']
    assert _client().post('/api/clear').get_json()['success']
    assert b._load_said_events() == []
    assert len(talk.t.said_turns) == 0


def test_unwritable_confirmation_is_reported(talk, monkeypatch):
    def denied(*_args, **_kwargs):
        raise PermissionError(13, 'denied')
    monkeypatch.setattr(b, '_append_state_line_locked', denied)
    result = _say('memory only', 'c9')
    assert result['success'] is True and result['persisted'] is False
    assert result['warning']


# ── 3: Turkce cevap dili ─────────────────────────────────────────────────────
class _Now:
    def submit(self, fn, *args, **kwargs):
        from concurrent.futures import Future
        future = Future()
        future.set_result(fn(*args, **kwargs))
        return future


def _answer(target, text, options, detected=''):
    payload = {'response': json.dumps({'options': options, 'detected_lang': detected})}
    with patch.object(b, '_ai_executor', _Now()), \
            patch.object(b.transcriber.openai_responder, 'answer_question',
                         return_value=payload) as answer:
        result = _client().post('/api/generate_ai_response', json={
            'text': text, 'mode': 'answer', 'target_lang': target}).get_json()
    return result, answer.call_args.args[0]


_OK = [{'translation': 'Tamam', 'turkish': 'Tamam', 'romanized': 'x'}]


def test_turkish_target_prompt_does_not_forbid_turkish(talk):
    result, prompt = _answer('tr', 'Nasilsin bugun', _OK)
    assert result['success']
    assert 'ASLA Turkce' not in prompt and 'Turkce DEGIL' not in prompt
    assert 'SADECE Türkçe' in prompt
    assert result['options'][0]['romanized'] == ''


def test_other_targets_still_forbid_turkish(talk):
    _, prompt = _answer('ja', '元気ですか', _OK)
    assert 'ASLA Turkce cevap uretme' in prompt and '(Turkce DEGIL)' in prompt
    _, auto_prompt = _answer('auto', 'How are you today', _OK)
    assert 'MESAJ Turkce DEGILSE ASLA Turkce cevap yazma' in auto_prompt
    assert '(Turkce DEGIL)' not in auto_prompt


# ── 4: eksik secenek ─────────────────────────────────────────────────────────
@pytest.mark.parametrize('bad', [
    {'translation': 'Hello'}, {'turkish': 'Merhaba'},
    {'translation': '  ', 'turkish': 'Merhaba'},
    {'translation': ['Hello'], 'turkish': 'Merhaba'},
    {'translation': 'Hello', 'turkish': 5},
])
def test_incomplete_answer_option_is_dropped(bad):
    entries, _ = b._extract_answer_options(json.dumps({'options': [bad]}), 'en')
    assert entries == []


def test_sentinel_and_missing_pronunciation_stay_valid():
    options = [{'translation': '', 'turkish': '[Yanitlanamadi: gurultu]', 'romanized': ''},
               {'translation': 'Hello', 'turkish': 'Merhaba'}]
    entries, _ = b._extract_answer_options(json.dumps({'options': options}), 'en')
    assert len(entries) == 2 and entries[1]['romanized'] == ''


# ── 5: tek toplam sure siniri ────────────────────────────────────────────────
def _provider_call(deadline_in, responses):
    responder = b.transcriber.openai_responder
    snapshot = dict(provider='openai_official', api_key='synthetic', url='http://invalid',
                    model='gpt-4.1-mini', cheap_mode=False)
    if deadline_in is not None:
        snapshot['deadline'] = b.time.monotonic() + deadline_in
    seen = []

    def post(_url, **kwargs):
        seen.append(kwargs['timeout'])
        outcome = responses[len(seen) - 1]
        if isinstance(outcome, Exception):
            raise outcome
        return SimpleNamespace(status_code=outcome, text='', json=lambda: {})

    with patch.object(b._http_session, 'post', side_effect=post), \
            patch.object(b.time, 'sleep'):
        assert responder.answer_question('x', response_snapshot=snapshot) is None
    return seen


def test_provider_timeouts_follow_remaining_budget():
    [timeout] = _provider_call(3.0, [503])  # butce yetmez: yeniden deneme yok
    assert timeout[0] <= 3.0 and timeout[1] <= 3.0


def test_provider_retries_only_with_budget_left():
    assert len(_provider_call(30.0, [503, 503])) == 2
    assert len(_provider_call(4.0, [b.requests.ConnectionError('down')])) == 1
    assert _provider_call(0.2, [200]) == []


def test_provider_without_deadline_keeps_previous_limits():
    assert _provider_call(None, [503, 503]) == [(5, 60), (5, 60)]


# ── 6/7: ceviri durumu ───────────────────────────────────────────────────────
def _pending(t, **extra):
    _add(t, 'pending line')
    t.transcriptions[-1].update(translation_status='pending', **extra)
    return t.transcriptions[-1]


def _restored_status(record_id):
    return {r['id']: r for r in b._load_transcript_state()}[record_id].get('translation_status')


def test_queue_eviction_skip_survives_restart(talk):
    t = talk.t
    record = _pending(t)
    old = (record['id'], 'pending line', {}, 0, 0, None, 0, False)
    with patch.object(t.translate_executor, 'submit_bounded', return_value=(None, [old])), \
            t._lifecycle_lock:
        t._submit_translation_unlocked(999, 'x', {}, 0, 0)
    assert _restored_status(record['id']) == 'skipped'


def test_stop_sweep_skip_survives_restart(talk):
    record = _pending(talk.t)
    talk.t.stop_capture()
    assert _restored_status(record['id']) == 'skipped'


def test_same_language_correction_is_not_a_failure(talk):
    t = talk.t
    record = _pending(t, correction_translating=True)
    snapshot = {'source_lang': 'EN', 'target_lang': 'en', 'user_initiated': True}
    with patch.object(t.translator, 'translate') as translate:
        t._translate_async(record['id'], 'x', snapshot, 0, 0, None, 0, True)
    translate.assert_not_called()
    assert record['translation_status'] == 'not_needed'
    assert 'correction_translating' not in record
    assert _restored_status(record['id']) == 'not_needed'


# ── 8/9: girdi dogrulama ─────────────────────────────────────────────────────
def test_auto_is_rejected_only_as_target_language():
    translator = b.transcriber.translator
    before = (translator.source_lang, translator.target_lang, translator.enabled,
              translator.provider)
    try:
        bad = _client().post('/api/translation_settings', json={
            'enabled': False, 'sourceLang': 'EN', 'targetLang': 'AUTO'})
        assert bad.status_code == 400
        assert (translator.source_lang, translator.target_lang) == before[:2]
        good = _client().post('/api/translation_settings', json={
            'enabled': False, 'sourceLang': 'AUTO', 'targetLang': 'TR'})
        assert good.status_code == 200
    finally:
        (translator.source_lang, translator.target_lang, translator.enabled,
         translator.provider) = before


@pytest.mark.parametrize('value', [1.9, -1, True, '1.9', 'abc', '-1', ' 3', '²', [], None])
def test_invalid_device_ids(value):
    assert b._parse_device_id(value) is None


def test_valid_device_ids_and_routes_reject_fraction():
    assert (b._parse_device_id(0), b._parse_device_id('12')) == (0, 12)
    with patch.object(b.transcriber, 'start_capture') as start:
        assert _client().post('/api/start', json={'device_id': 1.9}).status_code == 400
        assert _client().post('/api/audio_test', json={'device_id': 1.9}).status_code == 400
    start.assert_not_called()


# ── 10/11: anahtar denemesi ──────────────────────────────────────────────────
@pytest.mark.parametrize('status,expected', [
    (200, 'valid'), (401, 'invalid'), (403, 'model_access_denied'),
    (404, 'model_access_denied'), (400, 'request_invalid'), (429, 'unavailable'),
    (503, 'unavailable')])
def test_key_probe_uses_reply_model_and_classifies(status, expected):
    responder = b.transcriber.openai_responder
    with patch.object(responder, 'model', 'translation-model'), \
            patch.object(responder, 'response_model', 'reply-model'), \
            patch.object(b._http_session, 'post',
                         return_value=SimpleNamespace(status_code=status)) as post:
        assert responder._probe_api_key('openai_official', 'synthetic') == expected
    assert post.call_args.kwargs['json']['model'] == 'reply-model'


# ── 12/13: konusmaci profili ─────────────────────────────────────────────────
def test_unsaved_speaker_name_is_reported(talk, monkeypatch):
    diarizer = b.transcriber.diarizer
    monkeypatch.setattr(diarizer, 'speaker_names', {'s1': 'Eski'})
    monkeypatch.setattr(diarizer, 'save_profiles', lambda: False)
    result = _client().post('/api/update_speaker_name',
                            json={'speaker_id': 's1', 'name': 'Yeni'}).get_json()
    assert result['success'] is True and result['persisted'] is False and result['warning']
    unknown = _client().post('/api/update_speaker_name',
                             json={'speaker_id': 'yok', 'name': 'Yeni'})
    assert unknown.status_code == 404 and unknown.get_json()['success'] is False


def test_failed_token_cleanup_is_not_reported_as_cleaned(tmp_path, monkeypatch, caplog):
    path = tmp_path / 'profiles.json'
    path.write_text('{"names":{},"hf_token":"ornek-deger"}', encoding='utf-8')
    diarizer = b.transcriber.diarizer
    for name in ('speaker_names', 'hf_token', '_profile_load_failed'):
        monkeypatch.setattr(diarizer, name, getattr(diarizer, name))
    monkeypatch.setattr(diarizer, 'legacy_token_cleanup_failed', False, raising=False)
    monkeypatch.setattr(diarizer, 'profile_file', str(path))

    def denied(*_args):
        raise PermissionError(13, 'denied')
    monkeypatch.setattr(b.os, 'replace', denied)
    messages = []
    monkeypatch.setattr(b.logger, 'warning', lambda text, *a: messages.append(str(text)))
    monkeypatch.setattr(b.logger, 'error', lambda text, *a: messages.append(str(text)))
    diarizer.load_profiles()
    assert 'ornek-deger' in path.read_text(encoding='utf-8')
    assert not any('temizlendi' in m for m in messages)
    assert any('SILINEMEDI' in m for m in messages)
    assert not any('ornek-deger' in m for m in messages)
    assert diarizer.diagnostics_snapshot()['profile_warning'] == 'legacy_token_cleanup_failed'


# ── 17/18/19 ─────────────────────────────────────────────────────────────────
@pytest.mark.parametrize('cores,threads', [
    (None, 4), (1, 1), (2, 2), (3, 3), (4, 4), (6, 4), (8, 6), (12, 8), (32, 8)])
def test_cpu_threads_never_exceed_small_core_counts(cores, threads):
    assert b._cpu_thread_count(cores) == threads


def test_warmup_reports_ready_even_when_it_fails():
    events = []
    model = object()
    with patch.object(b.socketio, 'emit', lambda *args: events.append(args)), \
            patch.object(b.transcriber, 'current_model', model), \
            patch.object(b.transcriber, '_warmup_model', side_effect=RuntimeError), \
            pytest.raises(RuntimeError):
        b.transcriber._warmup_and_report(model, 'tiny')
    assert events == [('model_download_progress', {'model': 'tiny', 'stage': 'ready'})]


def test_stale_model_warmup_does_not_report_ready():
    # Arada yeni model yuklendiyse eski modelin isitmasi 'ready' yaymaz.
    events = []
    with patch.object(b.socketio, 'emit', lambda *args: events.append(args)), \
            patch.object(b.transcriber, 'current_model', object()):
        assert b.transcriber._warmup_model(object()) is False
        b.transcriber._warmup_and_report(object(), 'eski')
    assert events == []


def test_lock_wait_and_state_write_are_measured(talk):
    lock = b._TimedLock()
    lock.acquire()
    before = len(b._io_samples['lifecycle_wait'])
    waiter = b.threading.Timer(0.05, lock.release)
    waiter.start()
    with lock:
        pass
    waiter.join()
    assert len(b._io_samples['lifecycle_wait']) == before + 1
    _add(talk.t, 'measured')
    latency = talk.t.get_latency_stats()
    assert latency['state_write']['count'] and latency['lifecycle_wait']['count']


# ── 21/22: yerel baglanti ve icerik guvenligi ───────────────────────────────
@pytest.mark.parametrize('host,allowed', [
    ('127.0.0.1', True), ('localhost', True), ('::1', True), ('127.5.0.9', True),
    ('0.0.0.0', False), ('::', False), ('192.168.1.5', False), ('', False),
    ('127.0.0.1.example.com', False)])
def test_standalone_binds_only_to_loopback(host, allowed):
    assert b._bind_host_allowed(host, '') is allowed
    assert b._bind_host_allowed(host, 'electron-nonce') is True


@pytest.mark.parametrize('route', ['/', '/overlay'])
def test_pages_forbid_inline_handlers_and_nonce_their_scripts(route):
    import re
    first, second = _client().get(route), _client().get(route)
    policy = first.headers['Content-Security-Policy']
    script_policy = policy.split('script-src', 1)[1].split(';')[0]
    assert 'unsafe-inline' not in script_policy
    nonce = re.search(r"'nonce-([0-9a-f]{32})'", script_policy).group(1)
    assert nonce not in second.headers['Content-Security-Policy']
    html = first.get_data(as_text=True)
    inline = re.findall(r'<script(?![^>]*\bsrc=)([^>]*)>', html)
    assert inline and all(f'nonce="{nonce}"' in attrs for attrs in inline)
    assert not re.search(r'<[^>]*\son[a-z]+\s*=', re.sub(r'<script[\s\S]*?</script>', '', html))


def test_only_incomplete_options_do_not_report_success(talk):
    result, _ = _answer('en', 'How are you today', [{'translation': 'Hello'}])
    assert result['success'] is False
