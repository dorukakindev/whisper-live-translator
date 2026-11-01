'use strict';
// Gercek kaynak fonksiyonlari; sentetik DOM, saat ve ag ile yaris senaryolari.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync(require('path').join(__dirname, 'templates/index.html'), 'utf8');
function between(start, end) {
    const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
    assert(a >= 0 && b > a, start);
    return html.slice(a, b);
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function searchFixture() {
    const timers = new Map(), alerts = []; let timer = 0;
    const elements = {};
    for (const id of ['transcriptSearchResults', 'transcriptionList', 'totalCount', 'contextCount']) {
        elements[id] = {innerHTML: 'old', style: {display: 'block'}, textContent: '1',
            querySelector: () => null, querySelectorAll: () => []};
    }
    let resolveSearch;
    const ctx = vm.createContext({console, URLSearchParams, AbortController, escapeHtml: String, confirm: () => true,
        setTimeout(fn) {timers.set(++timer, fn); return timer;}, clearTimeout(id) {timers.delete(id);},
        showAlert(...args) {alerts.push(args);}, resetSpeakerSummary() {}, resetTokenCounter() {}, invalidateReplyCockpit() {},
        invalidateAiChat() {}, updateStats() {},
        document: {getElementById: id => elements[id], querySelectorAll: () => []},
        window: {}, socket: {on(name, fn) {ctx[name] = fn;}},
        fetch(url) {
            if (url.startsWith('/api/transcriptions')) return new Promise(resolve => {resolveSearch = resolve;});
            return Promise.resolve({ok: true, json: async () => ({success: true})});
        }});
    vm.runInContext(`let _hydrationGeneration = 0, _hydrationInFlight = null;
        let transcriptionTexts = {}, prunedTranscriptionId = -1, contextBufferSize = 0;
        let _ownMicGeneration = null, _clearedThroughId = -1, _backendInstanceId = 'fixture';
        const seenTranscriptionIds = new Set(), ownMicPendingIds = new Set();
        const EMPTY_STATE_HTML = 'EMPTY';`, ctx);
    // Merkezi yardimci eklendiyse filtre bolumunun hemen onundedir.
    const helperStart = html.indexOf('        function invalidateTranscriptSearch(');
    if (helperStart >= 0) vm.runInContext(html.slice(helperStart,
        html.indexOf('        function filterVisibleTranscriptions(', helperStart)), ctx);
    vm.runInContext(between('        function filterVisibleTranscriptions(', '        // Durum güncelle'), ctx);
    vm.runInContext(between('        async function quickReset(', "        // Transcription'ları indir"), ctx);
    vm.runInContext(between("            socket.on('transcriptions_cleared'", "            socket.on('ptt_mic_result'"), ctx);
    return {ctx, elements, timers, alerts, resolve() {resolveSearch({ok: true, json: async () => ({
        transcriptions: [{id: 1, text: 'deleted synthetic text'}]})});}};
}

async function searchTests() {
    {
        const f=searchFixture(), item={dataset:{transcriptionId:'1'},style:{},querySelector:()=>null};
        f.ctx.document.querySelectorAll=()=>[item];
        vm.runInContext("transcriptionTexts={1:'İSTANBUL ve IŞIK'}",f.ctx);
        for(const query of ['istanbul','ışık','I\u0307STANBUL']) {
            f.ctx.filterVisibleTranscriptions(query); assert.equal(item.style.display,'');
        }
        f.ctx.filterVisibleTranscriptions('missing'); assert.equal(item.style.display,'none');
    }
    for (const reply of [{ok:false, status:403, json:async()=>({})},
        {ok:true,json:async()=>({})}, {ok:true,json:async()=>({transcriptions:[null]})}]) {
        const f=searchFixture(); f.ctx.fetch=async()=>reply;
        await f.ctx.searchFullTranscriptHistory('text');
        assert.equal(f.alerts.at(-1)?.[1], 'error', 'HTTP/schema failure must be visible');
        assert.equal(f.elements.transcriptSearchResults.style.display, 'none');
        assert.equal(f.timers.size,0);
    }
    {
        const f=searchFixture();
        f.ctx.fetch=(_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('timeout'))));
        const pending=f.ctx.searchFullTranscriptHistory('text');
        assert.equal(f.timers.size,1); [...f.timers.values()][0](); await pending;
        assert.equal(f.alerts.at(-1)[1],'error'); assert.equal(f.timers.size,0);
    }
    for (const action of ['quickReset', 'clearTranscriptions', 'transcriptions_cleared', 'filterVisibleTranscriptions']) {
        const f = searchFixture();
        const pending = f.ctx.searchFullTranscriptHistory('synthetic');
        if (action === 'transcriptions_cleared') f.ctx[action]({cleared_through: 1, instance_id: 'fixture'});
        else await f.ctx[action](action === 'filterVisibleTranscriptions' ? 'new query' : undefined);
        assert.strictEqual(f.elements.transcriptSearchResults.style.display, 'none', action + ': eski sonuc gizlenmeli');
        assert.strictEqual(f.elements.transcriptSearchResults.innerHTML, '', action + ': eski metin temizlenmeli');
        f.resolve();
        await pending;
        assert.strictEqual(f.elements.transcriptSearchResults.style.display, 'none', action + ': geciken yanit gorunmemeli');
    }
    const f = searchFixture();
    const first = f.ctx.searchFullTranscriptHistory('first');
    const oldResolve = f.resolve.bind(f);
    oldResolve();
    await first;
    assert.strictEqual(f.elements.transcriptSearchResults.style.display, 'block');
    await f.ctx.quickReset();
    assert.strictEqual(f.elements.transcriptSearchResults.innerHTML, '');
    console.log('PASS: arama clear/socket/sorgu gecikme ve tamamlanmis sonuc temizligi');
}

function pttFixture(stallBody = false) {
    const timers = new Map(), requests = [];
    let nextTimer = 0;
    const ctx = vm.createContext({console: {error() {}}, AbortController,
        setTimeout(fn, ms) {const id = ++nextTimer; timers.set(id, {fn, ms}); return id;},
        clearTimeout(id) {timers.delete(id);},
        document: {getElementById: () => null},
        fetch(url, options) {
            requests.push({url, body: JSON.parse(options.body), signal: options.signal});
            if (requests.length === 1) return stallBody
                ? Promise.resolve({ok: true, json: () => new Promise(() => {})}) : new Promise(() => {});
            return Promise.resolve({ok: true, json: async () => ({success: true})});
        }});
    if (html.includes('        async function requestPttCommand(')) {
        vm.runInContext(between('        async function requestPttCommand(', '        let pttHeld = false;'), ctx);
    }
    vm.runInContext(`let pttCommandSequence = 0, pttCommandChain = Promise.resolve();
        const pttClientId = 'synthetic'; let altPttRecordingId = 'record-A';
        let altPttCommandChain = Promise.resolve();`, ctx);
    vm.runInContext(between('        function setPtt(', '        function cancelPendingPtt('), ctx);
    vm.runInContext(between('        async function setAltPtt(', '        function startOwnReplyMic('), ctx);
    vm.runInContext(between('        function queueAltPtt(', '        function finishAltPtt('), ctx);
    return {ctx, timers, requests};
}

async function pttTests() {
    for (const method of ['setPtt', 'queueAltPtt']) {
        for (const stallBody of [false, true]) {
            const f = pttFixture(stallBody);
            const start = f.ctx[method](true).catch(() => null);
            const stop = f.ctx[method](false);
            await settle();
            assert.strictEqual(f.requests.length, 1);
            assert.strictEqual(f.timers.size, 1, method + ': start icin sure siniri gerekli');
            const timer = [...f.timers.values()][0];
            assert(timer.ms > 0 && timer.ms <= 10000);
            f.timers.clear(); timer.fn();
            await settle();
            assert.strictEqual(f.requests.length, 2, method + ': stop takili start arkasinda kalmamali');
            assert.strictEqual(f.requests[1].body.active, false);
            assert.strictEqual(f.requests[0].signal.aborted, true);
            await Promise.all([start, stop]);
            assert.strictEqual(f.timers.size, 0, 'terminal istegin zamanlayicisi temizlenmeli');
            if (method === 'setPtt') assert(f.requests[1].body.sequence > f.requests[0].body.sequence);
            else assert.strictEqual(f.requests[1].body.recording_id, 'record-A');
        }
    }
    console.log('PASS: Ctrl/Alt PTT bekleyen HTTP ve JSON yanitinda STOP, kimlik ve zamanlayici temizligi');

    const f = pttFixture();
    const handlers = {};
    f.ctx.document.addEventListener = (event, fn) => {handlers[event] = fn;};
    f.ctx.window = {addEventListener() {}};
    f.ctx.isCapturing = true;
    f.ctx.showAlert = () => {};
    vm.runInContext('let pttHeld = false, pttPendingTimer = null;', f.ctx);
    vm.runInContext(between('        function cancelPendingPtt(',
        '        // Push-to-talk: Alt'), f.ctx);
    handlers.keydown({key: 'Control'});
    const holdTimer = [...f.timers.values()][0];
    f.timers.clear(); holdTimer.fn();
    await settle();
    const requestTimer = [...f.timers.values()][0];
    f.timers.clear(); requestTimer.fn();
    await settle();
    assert.strictEqual(f.requests.length, 2, 'Yaniti kaybolan Ctrl start, keyup gelmese de telafi STOP gondermeli');
    assert.strictEqual(f.requests[1].body.active, false);
    assert.strictEqual(vm.runInContext('pttHeld', f.ctx), false);
    console.log('PASS: Ctrl baslangic hatasinda keyup olmadan telafi STOP');
}

(async () => {
    for (const result of await Promise.allSettled([searchTests(), pttTests()])) {
        if (result.status === 'rejected') {console.error(result.reason); process.exitCode = 1;}
    }
})().catch(error => {console.error(error); process.exitCode = 1;});
