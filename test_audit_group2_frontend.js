'use strict';
// Denetim grubu 2 istemci regresyonlari (B01, B02/B03, B14).
// Gercek cockpit.js / index.html fonksiyonlari Node VM'de, kucuk DOM sahteleriyle calisir.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const cockpit = fs.readFileSync(path.join(__dirname, 'static/cockpit.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, 'templates/index.html'), 'utf8');
const utils = fs.readFileSync(path.join(__dirname, 'static/html-utils.js'), 'utf8');

function fnSource(src, name) {
    const start = src.indexOf('function ' + name + '(');
    assert(start >= 0, name + ' bulunamadi');
    // Sonraki ust-duzey fonksiyon (index.html'de girintili olabilir).
    const re = /\n\s*(async\s+)?function\s+\w+\s*\(/g;
    re.lastIndex = start + 10;
    const m = re.exec(src);
    return src.slice(start, m ? m.index : src.length);
}

let passed = 0;
function step(name, ok, detail) {
    assert(ok, name + (detail ? ' :: ' + JSON.stringify(detail) : ''));
    passed++;
    console.log('PASS ' + name);
}

// ── B14: renderReplyCockpit eksik okunusu yerli yaziyla doldurmaz ───────────
function renderCtx() {
    const host = {innerHTML: '', dataset: {}, scrollTop: 0, querySelector: () => null};
    const values = {};
    const ctx = vm.createContext({
        _replyTargetId: 'x',
        CSS: {escape: s => s},
        document: {
            activeElement: null,
            getElementById: id => (id === 'replyCockpitOptions' ? host : null),
        },
        setCockpitValue: (k, v) => { values[k] = v; },
        mergeUniqueAnswerOptions: (a, b) => a.concat(b),
    });
    vm.runInContext(utils, ctx);
    vm.runInContext(fnSource(html, 'escapeJsString'), ctx);
    vm.runInContext(fnSource(cockpit, 'answerStableKey'), ctx);
    vm.runInContext(fnSource(cockpit, 'renderReplyCockpit'), ctx);
    return {ctx, host, values};
}

for (const [lang, native] of [['ja', 'こんにちは'], ['ar', 'مرحبا'], ['zh', '你好'], ['ko', '안녕하세요']]) {
    for (const romanized of ['', '   ', undefined]) {
        const {ctx, host} = renderCtx();
        ctx.renderReplyCockpit('x', [{translation: native, turkish: 'Merhaba', romanized}], lang, lang, false);
        const pron = (host.innerHTML.match(/<div class="reply-option-pronunciation[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '';
        step(`B14 ${lang} romanized=${JSON.stringify(romanized)} yerli yazi okunus degil`,
            !pron.includes(native) && host.innerHTML.includes('data-pronunciation-state="missing"')
            && /data-reply-action="copy" disabled/.test(host.innerHTML)
            && /data-reply-action="read" disabled/.test(host.innerHTML), pron);
    }
    const {ctx, host} = renderCtx();
    ctx.renderReplyCockpit('x', [{translation: native, turkish: 'Merhaba', romanized: 'konniçiva'}], lang, lang, false);
    step(`B14 ${lang} gecerli okunus gosterilir`,
        host.innerHTML.includes('>konniçiva</div>') && host.innerHTML.includes('data-pronunciation-state="ready"'));
}
{
    const {ctx, host} = renderCtx();
    ctx.renderReplyCockpit('x', [{translation: 'Merhaba', turkish: 'Merhaba', romanized: ''}], 'tr', 'Türkçe', false);
    step('B14 Turkce hedefte bos okunus kasitli: metin okunur',
        host.innerHTML.includes('Türkçe metin') && host.innerHTML.includes('data-pronunciation-state="ready"')
        && host.innerHTML.includes('>Merhaba</div>'));
}
{
    const {ctx, host} = renderCtx();
    ctx.renderReplyCockpit('x', [{translation: 'こんにちは', turkish: 'Merhaba', romanized: 'konniçiva'}], 'ja', 'ja', false);
    step('B02 cockpit kartinda Söyledim onayi var', host.innerHTML.includes('data-reply-action="said"')
        && host.innerHTML.includes('markAsSaid('));
}

// ── B01: showOwnMicResult durum mesaji gercek ciktiya gore ──────────────────
function micCtx() {
    const calls = [];
    const composer = {value: ''};
    const ctx = vm.createContext({
        SAY_THIS_MAX_CHARS: 500, altPttRecordingId: 'rid', _ownMicGeneration: 1, _replyGeneration: 1, _replyTargetId: null,
        setCockpitValue: (k, v, st) => calls.push(['status', k, v, st]),
        selectReplyTarget: (...a) => calls.push(['target', ...a]),
        renderReplyCockpit: (...a) => calls.push(['cockpit', ...a]),
        getSelectedTargetLanguageLabel: () => 'Japonca',
        document: {getElementById: id => (id === 'sayThisText' ? composer : {value: 'ja', open: true})},
    });
    vm.runInContext(fnSource(cockpit, 'showOwnMicResult'), ctx);
    return {ctx, calls, composer};
}
const lastStatus = calls => calls.filter(c => c[0] === 'status').map(c => c[2]).pop() || '';
{
    const {ctx, calls, composer} = micCtx();
    ctx.showOwnMicResult({recording_id: 'rid', success: true, id: 1, original: 'Merhaba',
        translation: '', romanized: '', translation_status: 'failed', target_lang: 'JA'});
    step('B01 bos ceviride "cevrildi" denmez, metin korunur',
        !/çevrildi/.test(lastStatus(calls)) && /çeviri alınamadı/.test(lastStatus(calls))
        && composer.value === 'Merhaba' && !calls.some(c => c[0] === 'cockpit'), calls);
}
{
    const {ctx, calls} = micCtx();
    ctx.showOwnMicResult({recording_id: 'rid', success: true, id: 2, original: 'Merhaba',
        translation: 'こんにちは', romanized: '', translation_status: 'done',
        romanization_status: 'missing', target_lang: 'JA'});
    step('B01 ceviri var/okunus eksik ayri bildirilir', /okunuş alınamadı/.test(lastStatus(calls))
        && calls.some(c => c[0] === 'cockpit'), calls);
}
{
    const {ctx, calls} = micCtx();
    ctx.showOwnMicResult({recording_id: 'rid', success: true, id: 3, original: 'Merhaba',
        translation: 'こんにちは', romanized: 'konniçiva', translation_status: 'done',
        romanization_status: 'done', target_lang: 'JA'});
    step('B01 tam basari taslak olarak gosterilir', /Taslak hazır/.test(lastStatus(calls))
        && calls.some(c => c[0] === 'cockpit'), calls);
}

// ── B03/B04: markAsSaid tiklama aninda kilitler, kimlik/nesil gonderir ──────
{
    const bodies = [];
    let resolveFetch;
    const ctx = vm.createContext({
        _backendInstanceId: 'inst-1', _conversationGeneration: 4,
        crypto: {randomUUID: () => 'uuid-1'},
        showAlert: () => {}, console,
        fetch: (url, opts) => { bodies.push(JSON.parse(opts.body));
            return new Promise(r => { resolveFetch = r; }); },
    });
    ctx.window = ctx;
    vm.runInContext(fnSource(html, 'markAsSaid'), ctx);
    const btn = {dataset: {}, disabled: false, textContent: 'Söyledim'};
    ctx.markAsSaid('Genki desu', 'İyiyim', btn);
    ctx.markAsSaid('Genki desu', 'İyiyim', btn);   // cift tiklama
    step('B03 cift tiklamada tek istek, dugme kilitli', bodies.length === 1 && btn.disabled === true);
    step('B04 istek onay kimligi + instance + nesil tasir',
        bodies[0].confirmation_id === 'uuid-1' && bodies[0].instance_id === 'inst-1'
        && bodies[0].conversation_generation === 4, bodies[0]);
    resolveFetch({json: () => ({success: false, error: 'x'})});
    setTimeout(() => {
        step('B03 hata sonrasi dugme yeniden acilir', btn.disabled === false && btn.dataset.saidState === '');
        ctx.markAsSaid('Genki desu', 'İyiyim', btn);
        step('B03 yeniden deneme ayni kimligi kullanir', bodies.length === 2 && bodies[1].confirmation_id === 'uuid-1');
        console.log(`TUM GRUP 2 ISTEMCI TESTLERI GECTI (${passed})`);
    }, 20);
}
