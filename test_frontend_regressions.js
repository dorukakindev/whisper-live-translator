'use strict';
// Gercek HTML'deki fonksiyonlari DOM/cihaz/ag yerine kucuk sahtelerle calistir.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'templates/index.html'), 'utf8');
const overlay = fs.readFileSync(path.join(__dirname, 'templates/overlay.html'), 'utf8');
const htmlUtils = fs.readFileSync(path.join(__dirname, 'static/html-utils.js'), 'utf8');
assert(html.includes('/static/html-utils.js'));
assert(overlay.includes('/static/html-utils.js'));
assert(!html.includes('function escapeHtml('));
assert(!overlay.includes('function escapeHtml('));
const htmlUtilsContext = vm.createContext({});
vm.runInContext(htmlUtils, htmlUtilsContext);
assert.strictEqual(htmlUtilsContext.escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
assert(overlay.includes("event.key === 'theme'"));
assert(html.includes('const pttClientId ='));
assert((html.match(/client:\s*pttClientId/g) || []).length >= 2,
    'PTT istemci kimligi normal ve unload komutlarinda gonderilmeli');
function between(from, to) {
    const start = html.indexOf(from);
    const end = html.indexOf(to, start + from.length);
    assert(start >= 0 && end > start, `${from}: kaynak siniri bulunamadi`);
    return html.slice(start, end);
}
for (const file of ['index.html', 'overlay.html']) {
    const source = fs.readFileSync(path.join(__dirname, 'templates', file), 'utf8');
    const blocks = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
    assert(blocks.length > 0);
    for (const block of blocks) {
        const code = block[1].replace(/\{\{\s*app_token\s*\|\s*tojson\s*\}\}/g, '"test-token"');
        assert.doesNotThrow(() => new vm.Script(code, {filename: file}), undefined, file);
    }
}
const textContext = vm.createContext({ escapeHtml: String, escapeJsString: String });
vm.runInContext(between('        function buildTranslationResultHtml(', '        async function '), textContext);
const rendered = textContext.buildTranslationResultHtml('Note: bring water\nTürkçe: Su getir', 'English', 'en');
assert(rendered.includes('Note: bring water'));
const labelled = textContext.buildTranslationResultHtml('Hedef: Note: bring water\nTürkçe: Su getir', 'English', 'en');
assert(labelled.includes('Note: bring water'));
assert(!labelled.includes('Hedef: Note:'));

const pruneContext = vm.createContext({ MAX_DOM_ITEMS: 2 });
vm.runInContext('let transcriptionTexts = {1:"a",2:"b",3:"c"}; const seenTranscriptionIds = new Set(["1","2","3"]); let prunedTranscriptionId = -1;', pruneContext);
vm.runInContext(between('        function pruneTranscriptionList(', '        function insertTranscriptionById('), pruneContext);
const list = { children: [] };
list.children = [3, 2, 1].map(id => ({ dataset: {transcriptionId: String(id)}, classList: {contains: () => false}, remove() {list.children.pop();} }));
Object.defineProperty(list, 'lastChild', {get: () => list.children.at(-1)});
pruneContext.pruneTranscriptionList(list);
assert.strictEqual(vm.runInContext('seenTranscriptionIds.size', pruneContext), 2);
assert.strictEqual(vm.runInContext('prunedTranscriptionId', pruneContext), 1);

// Yeniden yuklenen sistem/mikrofon/PTT satirlari sayaci arttirmamali.
const count = {textContent: '50'};
const renderedItems = [];
const hydrationList = {querySelector: () => null};
// Hidratasyon artik satirin konusmaci araclarini da kurar; cocuklari gercek gibi tut.
function hydrationElement() {
    return {style: {}, dataset: {}, children: [], classList: {add() {}}, setAttribute() {},
        append(...nodes) {this.children.push(...nodes);},
        replaceChildren(...nodes) {this.children = [...nodes];},
        querySelector(selector) {return this.children.find(node => selector === '.' + node.className) || null;},
        insertAdjacentHTML(_pos, html) {this.innerHTML = (this.innerHTML || '') + html;}};
}
const hydration = vm.createContext({
    prunedTranscriptionId: -1, _clearedThroughId: -1, _backendInstanceId: 'hydration-fixture',
    seenTranscriptionIds: new Set(), transcriptionTexts: {},
    escapeHtml: String, escapeJsString: String, speakerDiarizationEnabled: false,
    showAlert() {}, clearPartialPreview() {}, filterVisibleTranscriptions() {},
    updateStats() {throw new Error('Gecmis yuklenirken sayac degismemeli');},
    insertTranscriptionById(_list, item) {renderedItems.push(item);}, pruneTranscriptionList() {},
    document: {querySelector: () => null,
        getElementById(id) {return id === 'totalCount' ? count : id === 'transcriptionList' ? hydrationList : null;},
        createElement: hydrationElement}
});
vm.runInContext(between('        function renderPttTranscription(', '        // Hızlı sıfırla'), hydration);
for (const [id, source] of [[1, 'system'], [2, 'mic'], [3, 'ptt']]) {
    hydration.addTranscription({id, source, success: true, text: 'Merhaba', original: 'Merhaba', translation: 'Hello', target_lang: 'EN'}, true);
}
assert.strictEqual(count.textContent, '50');
assert.strictEqual(renderedItems.length, 3);
assert.strictEqual(renderedItems[0].querySelector('.speaker-correction-tools').children[0].textContent, 'Konuşmacıyı düzelt');
assert.strictEqual(renderedItems[2].dataset.transcriptionId, '3');
hydration.addTranscription({id: 3, source: 'ptt', success: true}, true);
assert.strictEqual(renderedItems.length, 3, 'PTT gecmisi iki kez eklenmemeli');

async function pttTest() {
    const events = {}, windowEvents = {}, timers = new Map(), requests = [];
    let nextTimer = 0;
    const ctx = vm.createContext({
        console, crypto: require('crypto'), AbortController, showAlert() {}, cancelPendingPtt() {}, pttHeld: false,
        _replyGeneration: 0, _ownMicGeneration: null, updateOwnMicButton() {}, setCockpitValue() {},
        setTimeout(fn) {timers.set(++nextTimer, fn); return nextTimer;},
        clearTimeout(id) {timers.delete(id);},
        document: {activeElement: null, addEventListener(type, fn) {events[type] = fn;},
            getElementById(id) {return {value: id === 'aiTargetLang' ? 'ja' : ''};}},
        window: {addEventListener(type, fn) {windowEvents[type] = fn;}},
        async fetch(url, opts) {requests.push({url, ...opts}); return {ok:true, json: async () => ({success:true})};}
    });
    vm.runInContext(between('        async function requestPttCommand(', '        let pttHeld = false;'), ctx);
    vm.runInContext(between('        let altPttHeld = false;', '        function getRomanizedLabel('), ctx);
    const event = (key, extra = {}) => ({key, preventDefault() {}, ...extra});
    events.keydown(event('Alt'));
    events.keydown(event('Tab', {altKey:true}));
    assert.strictEqual(timers.size, 0, 'Alt+Tab kayit baslatmamali');
    assert.strictEqual(requests.length, 0);
    events.keydown(event('Alt'));
    const fire = [...timers.values()][0]; timers.clear(); fire();
    await vm.runInContext('altPttCommandChain', ctx);
    assert.strictEqual(JSON.parse(requests[0].body).target_lang, 'ja');
    events.keyup(event('Alt'));
    await vm.runInContext('altPttCommandChain', ctx);
    assert.strictEqual(JSON.parse(requests[1].body).active, false);
    assert.strictEqual(requests[1].keepalive, true);
    events.keydown(event('Alt'));
    windowEvents.blur();
    assert.strictEqual(timers.size, 0, 'blur bekleyen kaydi iptal etmeli');
    events.keydown(event('Alt'));
    const fireUnload = [...timers.values()][0]; timers.clear(); fireUnload();
    await vm.runInContext('altPttCommandChain', ctx);
    const activeId = JSON.parse(requests.at(-1).body).recording_id;
    const beforeUnloadCount = requests.length;
    windowEvents.beforeunload();
    assert.strictEqual(requests.length, beforeUnloadCount + 1, 'Unload iptali Promise zincirini beklememeli');
    const unload = JSON.parse(requests.at(-1).body);
    assert.strictEqual(unload.recording_id, activeId);
    assert.strictEqual(unload.discard, true);
    await vm.runInContext('altPttCommandChain', ctx);
}
pttTest().then(() => console.log('Frontend rapor regresyonlari gecti')).catch(error => {console.error(error); process.exitCode = 1;});

// W2: ayni mesaj+tur kisa aralikla sel yaparsa showAlert coalesce etmeli
{
    const alerts = {children: [],
        appendChild(c) {this.children.push(c);},
        get firstChild() {return this.children[0];}};
    const fakeDoc = {createElement() {const el = {dataset: {},
        remove() {const i = alerts.children.indexOf(el); if (i >= 0) alerts.children.splice(i, 1);}};
        return el;},
        getElementById(id) {return id === 'alerts' ? alerts : null;}};
    const scheduled = [];
    let nowMs = 1_000_000;
    const alertCtx = vm.createContext({document: fakeDoc,
        escapeHtml: htmlUtilsContext.escapeHtml,
        setTimeout: (fn, ms) => {const h = {fn, ms}; scheduled.push(h); return h;},
        clearTimeout(h) {const i = scheduled.indexOf(h); if (i >= 0) scheduled.splice(i, 1);},
        Date: {now: () => nowMs}});
    vm.runInContext(between('        function showAlert(', '    </script>'), alertCtx);
    const MSG = 'Ses cihazından veri okunamadı; yeniden deneniyor.';
    for (let i = 0; i < 25; i++) alertCtx.showAlert(MSG, 'error');
    assert.strictEqual(alerts.children.length, 1,
        `25 ayni hata 2s icinde tek alert'e coalesce edilmeli, simdi: ${alerts.children.length}`);
    nowMs += 2100;
    alertCtx.showAlert(MSG, 'error');
    assert.strictEqual(alerts.children.length, 2,
        '2s penceresi disinda gelen ayni mesaj yeni alert acmali');
    alertCtx.showAlert('Baska bir uyari', 'warning');
    assert.strictEqual(alerts.children.length, 3,
        'farkli mesaj/tur ayni pencerede bile ayri alert kalmali');
    nowMs += 2100;
    for (let i = 0; i < 5; i++) alertCtx.showAlert('Sel mesaji', 'info');
    assert.strictEqual(alerts.children.length, 3,
        'yeni sel eski alertleri cap altinda tutmali');
}

// W9) sozluk editoru \| escape roundtrip'i: render->parse veri korur,
// bos editor [] dondurur, parcali backslash kaybolmaz.
{
    const editor = {value: ''};
    const gloss = vm.createContext({
        whisperStorage: {getItem: () => null},
        document: {getElementById: id => id === 'glossaryEditor' ? editor : null}
    });
    vm.runInContext(between('        function parseGlossaryEditor(', '        function renderGlossaryEditor('), gloss);
    vm.runInContext(between('        function renderGlossaryEditor(', '        async function saveGlossary('), gloss);
    const originals = [
        {source: 'a|b', target: 'x', pronunciation: 'y', lang: 'en'},
        {source: 'a\\b', target: '', pronunciation: '', lang: 'auto'},
        {source: 'a\\|b', target: 't', pronunciation: 'p', lang: 'ja'},
        {source: 'son\\', target: '', pronunciation: '', lang: 'auto'}
    ];
    gloss.renderGlossaryEditor(originals);
    const reparsed = gloss.parseGlossaryEditor();
    // vm realm nesneleri farkli prototipte — icerik karsilastirmasi yap
    assert.strictEqual(JSON.stringify(reparsed), JSON.stringify(originals),
        'escape roundtrip veri bozdu: ' + JSON.stringify(reparsed));
    editor.value = '';
    assert.strictEqual(gloss.parseGlossaryEditor().length, 0, 'bos editor [] olmali');
    // parcali tek backslash kaybolmaz
    editor.value = 'son\\';
    assert.strictEqual(gloss.parseGlossaryEditor()[0].source, 'son\\');
    console.log('W9 glossary roundtrip regresyonlari gecti');
}

// R1) inceleme turu sozlesme kilitleri
{
    // cleared_through: /api/clear sonrasi gec gelen kayitlar dirilmemeli —
    // socket handler'i var, her iki ekleme yolu da esigi kontrol eder,
    // backend restart'inda esik sifirlanir.
    assert(html.includes("socket.on('transcriptions_cleared'"),
        'transcriptions_cleared socket handler eksik');
    assert(html.includes('cleared_through'),
        'cleared_through alani islenmiyor');
    assert((html.match(/Number\(data\.id\) <= _clearedThroughId/g) || []).length >= 2,
        'canli ve hydrate ekleme yollarinin ikisi de cleared_through denetlemeli');
    assert(html.includes('_clearedThroughId = -1'),
        'backend restart esik sifirlamasi eksik');

    // overlay: ceviri kapali/bilinmiyorken sonsuz 'bekleniyor' etiketi basilmasin
    const oStart = overlay.indexOf('const translationHtml = data.translation');
    // B21: durum etiketi render'da degil, translation_status'a bagli ayri adimda kurulur.
    const oEnd = overlay.indexOf('const TRANSLATION_STATUS_LABELS', oStart);
    assert(oStart >= 0 && oEnd > oStart, 'overlay translationHtml siniri yok');
    const pendingSnippet = overlay.slice(oStart, oEnd);
    assert(pendingSnippet.includes('data.translation_status'),
        'overlay bekleme etiketi translation_status kosuluna bagli degil');

    // showOwnMicResult: reconnect nesil degisiminde hydrate geri yuklemesi
    // yeni nesli sahiplenir (restore=true); canli emit bayat nesli reddeder.
    const cockpitSrc = fs.readFileSync(
        path.join(__dirname, 'static/cockpit.js'), 'utf8');
    const fnStart = cockpitSrc.indexOf('function showOwnMicResult');
    const fnEnd = cockpitSrc.indexOf('\nfunction ', fnStart + 10);
    assert(fnStart >= 0 && fnEnd > fnStart, 'showOwnMicResult siniri yok');
    const fnCode = cockpitSrc.slice(fnStart, fnEnd);
    const calls = [];
    const mkCtx = (over) => vm.createContext(Object.assign({
        altPttRecordingId: 'rid-1',
        _ownMicGeneration: 3,
        _replyGeneration: 7,   // reconnect invalidateReplyCockpit'i simule eder
        _replyTargetId: null,
        setCockpitValue: (k, v) => calls.push(['status', k, v]),
        selectReplyTarget: (...a) => calls.push(['target', ...a]),
        renderReplyCockpit: (...a) => calls.push(['cockpit', ...a]),
        getSelectedTargetLanguageLabel: () => 'Japonca',
        document: {getElementById: id => ({value: 'ja', open: true})}
    }, over));
    const data = {recording_id: 'rid-1', success: true, id: 55,
                  original: 'merhaba', translation: 'konnichiwa',
                  romanized: 'kon-ni-çi-va', target_lang: 'ja'};

    // restore=false + nesil uyusmazligi -> hic cagri yok (bayat emit reddi korunur)
    calls.length = 0;
    const ctxLive = mkCtx({});
    vm.runInContext(fnCode, ctxLive);
    vm.runInContext('showOwnMicResult(' + JSON.stringify(data) + ', false)', ctxLive);
    assert.strictEqual(calls.filter(c => c[0] === 'cockpit').length, 0,
        'bayat nesil canli emit cockpit\'i ezdi');

    // restore=true + ayni uyusmazlik -> nesil sahiplenir, panel kurulur
    calls.length = 0;
    const ctxRestore = mkCtx({});
    vm.runInContext(fnCode, ctxRestore);
    vm.runInContext('showOwnMicResult(' + JSON.stringify(data) + ', true)', ctxRestore);
    assert.strictEqual(calls.filter(c => c[0] === 'cockpit').length, 1,
        'hydrate geri yuklemesi reply panelini kuramadi');
    assert.strictEqual(ctxRestore._ownMicGeneration, null,
        'sahiplenilen nesil kapatilmadi');
    assert.strictEqual(calls.filter(c => c[0] === 'target').length, 1,
        'reply hedefi secilemedi');

    // restore=true ama kullanici kopma sirasinda BASKA bir hedef secti:
    // mic sonucu kullanicinin secimini ezemez (PR #37 bulgusu).
    calls.length = 0;
    const ctxBusy = mkCtx({_replyTargetId: '9'});
    vm.runInContext(fnCode, ctxBusy);
    vm.runInContext('showOwnMicResult(' + JSON.stringify(data) + ', true)', ctxBusy);
    assert.strictEqual(calls.filter(c => c[0] === 'target').length, 0,
        'mic restore kullanicinin sectigi hedefi ezdi');
    assert.strictEqual(ctxBusy._ownMicGeneration, 3,
        'reddedilen restore nesli sahiplenmis gorunuyor');

    // restore=true + hedef zaten bu mic sonucuysa -> idempotent, kurulum calisir
    calls.length = 0;
    const ctxSame = mkCtx({_replyTargetId: 'mic-55'});
    vm.runInContext(fnCode, ctxSame);
    vm.runInContext('showOwnMicResult(' + JSON.stringify(data) + ', true)', ctxSame);
    assert.strictEqual(calls.filter(c => c[0] === 'target').length, 1,
        'ayni mic hedefinin restore\'u engellendi');
    console.log('R1 frontend sozlesme kilitleri gecti');
}

// PR #37 bulgusu: baska istemcinin clear'i bu sayfadaki gorunur satirlari da
// siler — esik yalniz yeni eklemeleri degil render edilmis gecmisi de budar.
{
    const clearedHandlers = {};
    const children = ['1', '2', '5'].map(id => ({
        dataset: {transcriptionId: id},
        remove() {const i = children.indexOf(this); if (i >= 0) children.splice(i, 1);}
    }));
    const list = {
        innerHTML: '',
        querySelectorAll: sel => sel === '[data-transcription-id]' ? children.slice() : [],
        querySelector: () => children[0] || null
    };
    const totalEl = {textContent: '3'};
    const sideFx = {stats: 0, speaker: 0, cockpit: [], dropped: []};
    const clearedCtx = vm.createContext({
        socket: {on: (n, f) => { clearedHandlers[n] = f; }},
        _clearedThroughId: -1,
        _backendInstanceId: 'inst-1',
        _replyTargetId: '5',
        EMPTY_STATE_HTML: '<div class="empty-state"></div>',
        seenTranscriptionIds: new Set(['1', '2', '5']),
        transcriptionTexts: {1: 'a', 2: 'b', 5: 'e'},
        window: {_transcriptRevisions: {1: 0, 2: 0, 5: 0}},
        dropTranscriptOwnership: (id) => { sideFx.dropped.push(String(id)); },
        updateStats: () => { sideFx.stats++; totalEl.textContent = '250'; },
        resetSpeakerSummary: () => { sideFx.speaker++; },
        invalidateReplyCockpit: (m) => { sideFx.cockpit.push(m); },
        invalidateTranscriptSearch() {},
        document: {getElementById: id =>
            id === 'transcriptionList' ? list : id === 'totalCount' ? totalEl : null},
    });
    vm.runInContext(
        between("socket.on('transcriptions_cleared'", "socket.on('ptt_mic_result'"),
        clearedCtx);
    const handler = clearedHandlers['transcriptions_cleared'];
    assert.strictEqual(typeof handler, 'function',
        'transcriptions_cleared handler tanimlanamadi');

    handler({instance_id: 'inst-1', cleared_through: 3});
    assert.deepStrictEqual(children.map(c => c.dataset.transcriptionId), ['5'],
        'esik altindaki satirlar DOM\'dan silinmedi');
    assert.deepStrictEqual([...clearedCtx.seenTranscriptionIds], ['5'],
        'silinen satirlar seenTranscriptionIds\'de kaldi');
    assert.strictEqual(clearedCtx.transcriptionTexts[1], undefined,
        'silinen satirin metni transcriptionTexts\'de kaldi');
    // Sayac render edilen satir sayisina degil backend toplamina baglidir
    // (DOM MAX_DOM_ITEMS ile sinirli kalabilir — PR #37 bulgusu).
    assert.strictEqual(sideFx.stats, 1, 'updateStats cagrilmadi');
    assert.strictEqual(totalEl.textContent, '250',
        'sayac backend toplamiyla esitlenmedi');
    assert.strictEqual(sideFx.speaker, 1, 'konusmaci ozeti sifirlanmadi');
    assert.deepStrictEqual(sideFx.dropped.sort(), ['1', '2'],
        'silinen satirlarin istek sahipligi kayitlari dusurulmedi');
    assert.strictEqual(sideFx.cockpit.length, 0,
        'kalan satir hedefi dururken cockpit bosaltildi');
    assert.strictEqual(list.innerHTML, '',
        'liste bos degilken placeholder yazilmadi');

    // Esik daha yuksek bir ikinci clear kalanlari da siler + placeholder geri gelir
    // ve cevap hedefi silinen satira bagliysa cockpit de temizlenir.
    handler({instance_id: 'inst-1', cleared_through: 9});
    assert.strictEqual(children.length, 0, 'kalan satirlar silinmedi');
    assert.strictEqual(list.innerHTML, clearedCtx.EMPTY_STATE_HTML,
        'bosalan listeye placeholder geri konmadi');
    assert.strictEqual(sideFx.cockpit.length, 1,
        'silinen cevap hedefi cockpit\'i temizlemedi');

    // Baska backend instance'inin clear'i bu sayfayi etkilemez
    children.push({dataset: {transcriptionId: '10'}, remove() {}});
    handler({instance_id: 'inst-2', cleared_through: 20});
    assert.strictEqual(children.length, 1,
        'yabanci instance\'in clear\'i yerel satirlari sildi');
    console.log('PR37 transcriptions_cleared budama regresyonlari gecti');
}
