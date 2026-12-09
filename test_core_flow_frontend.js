'use strict';
// Cekirdek akis (cihaz/model/durdur/PTT) duzeltmeleri: gercek inline
// fonksiyonlari ayiklayip vm icinde kucuk sahtelerle calistirir.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, 'templates/index.html'), 'utf8');
function part(from, to) {
    const a = html.indexOf(from), b = html.indexOf(to, a + from.length);
    assert(a >= 0 && b > a, `${from}: kaynak siniri bulunamadi`);
    return html.slice(a, b);
}
const flush = () => new Promise(r => setImmediate(r));

// 1) Ceviri olayi kimligi secici icine kacissiz gommez.
assert(!html.includes('data-transcription-id="${data.id}"'),
    'transcription_translation id\'yi querySelector icine gommemeli');

// 2) Yenile, kullanicinin sectigi cihazi korur; kaybolan cihazda varsayilana doner.
function deviceWorld(deviceLists) {
    function selectEl() {
        const el = {options: [], selectedIndex: -1, disabled: false,
            appendChild(o) { this.options.push(o); if (this.selectedIndex < 0) this.selectedIndex = 0; },
            set innerHTML(v) { this.options = []; this.selectedIndex = -1; if (v) this.appendChild({value: '', textContent: v, dataset: {}}); },
            get value() { return this.options[this.selectedIndex]?.value || ''; },
            set value(v) { this.selectedIndex = this.options.findIndex(o => o.value === String(v)); }};
        return el;
    }
    const els = {deviceSelect: selectEl(), pttMicSelect: selectEl(), captureModeSelect: {value: 'system'}};
    let call = 0;
    const ctx = vm.createContext({
        console: {error() {}}, setTimeout: fn => fn(),
        whisperStorage: {getItem: () => null},
        fetch: async () => {
            const next = deviceLists[Math.min(call++, deviceLists.length - 1)];
            if (next instanceof Error) throw next;
            return {ok: true, json: async () => next};
        },
        document: {getElementById: id => els[id], createElement: () => { let v = ''; return {dataset: {}, get value() { return v; }, set value(x) { v = String(x); }}; }},
    });
    vm.runInContext(part('        async function loadDevices(', '        // Yakalama modu degisince'), ctx);
    return {ctx, els};
}
(async () => {
    const devA = [{id: 0, name: 'Mic A', type: 'microphone'}, {id: 1, name: 'Loopback', type: 'system'},
        {id: 2, name: 'Loopback 2', type: 'system'}];
    let w = deviceWorld([devA, devA]);
    await w.ctx.loadDevices();
    assert.strictEqual(w.els.deviceSelect.value, '1', 'ilk yukleme varsayilan sistem cihazi');
    w.els.deviceSelect.value = '2';
    await w.ctx.loadDevices();
    assert.strictEqual(w.els.deviceSelect.value, '2', 'Yenile secimi korumali');

    // Ayni indeks farkli cihaza donmusse eski secim zorlanmaz.
    w = deviceWorld([devA, [{id: 2, name: 'Baska', type: 'microphone'}, {id: 1, name: 'Loopback', type: 'system'}]]);
    await w.ctx.loadDevices();
    w.els.deviceSelect.value = '2';
    await w.ctx.loadDevices();
    assert.strictEqual(w.els.deviceSelect.value, '1', 'yeniden numaralanan cihaz varsayilana donmeli');

    // Gecici hata + retry: "Yeniden deneniyor" secenegi onceki secimi silmez.
    w = deviceWorld([devA, new Error('x'), devA]);
    await w.ctx.loadDevices();
    w.els.deviceSelect.value = '2';
    await w.ctx.loadDevices();
    assert.strictEqual(w.els.deviceSelect.value, '2', 'retry sonrasi secim korunmali');

    // 3) Yakalama surerken model yuklemesi Baslat'i acmaz, durum metnini ezmez.
    const els = {modelLoadBtn: {disabled: false}, startBtn: {disabled: true}, statusText: {textContent: 'Dinleniyor'},
        statusDot: {className: 'status-dot active'}, useCpuToggle: {checked: false},
        downloadProgress: {classList: {add() {}, remove() {}}}};
    const model = {dataset: {model: 'tiny'}, classList: {contains: () => false, add() {}, remove() {}}};
    const mctx = vm.createContext({
        isCapturing: true, selectedModel: 'tiny', _modelLoadInFlight: false, _modelCheckSerial: 0,
        showAlert() {}, updateSetupChecklist() {}, console: {error() {}},
        fetch: async () => ({ok: true, json: async () => ({success: true, device: 'cpu'})}),
        document: {getElementById: id => els[id], querySelector: () => model, querySelectorAll: () => [model]},
    });
    vm.runInContext(part('        function selectModel(', '        let _warmingModel = null;'), mctx);
    await mctx.loadSelectedModel();
    assert.strictEqual(els.startBtn.disabled, true, 'yakalama surerken Baslat acilmamali');
    assert.strictEqual(els.statusText.textContent, 'Dinleniyor');
    vm.runInContext('isCapturing = false', mctx);
    await mctx.loadSelectedModel();
    assert.strictEqual(els.startBtn.disabled, false, 'bosta model yuklenince Baslat acilmali');

    // 4) Cift Durdur tek flush/drain/stop zinciri calistirir.
    const calls = [];
    let releaseFlush;
    const sctx = vm.createContext({
        _captureLifecycleGeneration: 0, isCapturing: true, Date, Number, console: {error() {}},
        setTimeout: fn => setImmediate(fn), cancelCaptureStartRetries() {}, showAlert() {},
        endCaptureSession() { vm.runInContext('isCapturing = false', sctx); },
        document: {getElementById: id => (id === 'stopBtn' ? sctx.stopBtn : {disabled: false})},
        stopBtn: {disabled: false},
        fetch: (url) => {
            calls.push(url);
            if (url === '/api/flush') return new Promise(r => { releaseFlush = () => r({json: async () => ({})}); });
            if (url === '/api/stats') return Promise.resolve({json: async () => ({pipeline: {asr_active: false}, performance: {audio_queue_size: 0}})});
            return Promise.resolve({json: async () => ({success: true})});
        },
    });
    vm.runInContext(part('        let _stopCaptureInFlight', '        // Şimdi Gönder'), sctx);
    const first = sctx.stopCapture();
    assert.strictEqual(sctx.stopBtn.disabled, true, 'Durdur bosaltma boyunca kapali olmali');
    await sctx.stopCapture();
    releaseFlush();
    await first;
    assert.strictEqual(calls.filter(u => u === '/api/stop').length, 1, 'ikinci tiklama ikinci stop gondermemeli');
    assert.strictEqual(calls.filter(u => u === '/api/flush').length, 1);

    // 5) Kacirilan keyup: sonraki fare olayi degistirici basili degilse PTT kapanir.
    const docListeners = {}, ptt = [];
    const pctx = vm.createContext({
        isCapturing: true, _replyGeneration: 1, _ownMicGeneration: null, console: {error() {}},
        AbortController, Promise, JSON, Math, Date, String, Error,
        setTimeout, clearTimeout, showAlert() {}, updateOwnMicButton() {}, setCockpitValue() {},
        crypto: {randomUUID: () => 'rec-1'},
        document: {activeElement: {tagName: 'BODY'}, getElementById: () => null,
            addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); }},
        window: {addEventListener() {}},
        fetch: async (url, init) => { ptt.push([url, JSON.parse(init.body).active]); return {ok: true, status: 200, json: async () => ({success: true})}; },
    });
    vm.runInContext(part('        async function requestPttCommand(', '        function getRomanizedLabel('), pctx);
    const fire = (type, e) => (docListeners[type] || []).forEach(fn => fn({preventDefault() {}, ...e}));
    fire('keydown', {key: 'Control', ctrlKey: true});
    await new Promise(r => setTimeout(r, 200));
    assert.strictEqual(vm.runInContext('pttHeld', pctx), true);
    fire('pointermove', {ctrlKey: true});
    assert.strictEqual(vm.runInContext('pttHeld', pctx), true, 'Ctrl basiliyken fare hareketi PTT kapatmamali');
    fire('pointermove', {ctrlKey: false});
    assert.strictEqual(vm.runInContext('pttHeld', pctx), false, 'keyup kacarsa fare olayi PTT kapatmali');
    fire('keydown', {key: 'Alt', altKey: true});
    await new Promise(r => setTimeout(r, 200));
    assert.strictEqual(vm.runInContext('altPttHeld', pctx), true);
    fire('keydown', {key: 'a', altKey: false});
    assert.strictEqual(vm.runInContext('altPttHeld', pctx), false, 'Alt birakilmis tus olayi kaydi kapatmali');
    await flush(); await new Promise(r => setTimeout(r, 20));
    assert.deepStrictEqual(ptt.map(([u, a]) => `${u}:${a}`),
        ['/api/ptt:true', '/api/ptt:false', '/api/ptt_mic:true', '/api/ptt_mic:false']);
    // 6) Durum esitleme: 500/ag hatasi oturumu kapatmaz, sinirli yeniden dener;
    //    soket kopmasi zinciri iptal eder.
    const rtimers = [], ralerts = [];
    let ended = 0, statusCalls = 0;
    const rctx = vm.createContext({
        _resyncRequestGeneration: 0, _captureLifecycleGeneration: 0, _socketConnected: true,
        console: {error() {}}, Math, Error,
        setTimeout: (fn, ms) => { rtimers.push({fn, ms}); return rtimers.length; }, clearTimeout() {},
        showAlert: (m, t) => ralerts.push(t), endCaptureSession() { ended++; },
        fetch: async () => { statusCalls++; return {ok: false, status: 500, json: async () => ({error: 'x'})}; },
    });
    vm.runInContext(part('        const RESYNC_MAX_RETRIES', '        function restoreRuntimeSettings('), rctx);
    await rctx.resyncAfterReconnect();
    assert.strictEqual(ended, 0, '500 yaniti endCaptureSession cagirmamali');
    assert.strictEqual(rtimers.length, 1, 'hata yeniden deneme planlamali');
    for (let i = 0; i < 10 && rtimers.length; i++) { const t = rtimers.shift(); t.fn(); await flush(); }
    assert.strictEqual(statusCalls, 6, 'ilk deneme + en fazla 5 yeniden deneme');
    assert.deepStrictEqual(ralerts, ['error'], 'denemeler bitince tek uyari');
    assert.strictEqual(ended, 0);
    statusCalls = 0;
    await rctx.resyncAfterReconnect();
    vm.runInContext('_socketConnected = false; _resyncRequestGeneration++', rctx);  // disconnect
    rtimers.shift().fn(); await flush();
    assert.strictEqual(statusCalls, 1, 'kopan soket bekleyen yeniden denemeyi iptal etmeli');

    // 7) Secili dil radyosu yoksa Baslat 'auto' ile istek gonderir, takilmaz.
    let startBody = null;
    const startEls = {deviceSelect: {value: '1', disabled: false}, captureModeSelect: {value: 'system'},
        startBtn: {disabled: false}, stopBtn: {disabled: true}, pauseBtn: {disabled: true}, flushBtn: {disabled: true}};
    const cctx = vm.createContext({
        _captureLifecycleGeneration: 0, _captureStartGeneration: 0, _captureRetryTimer: null,
        _lastEndedSession: null, _backendInstanceId: 'i', isCapturing: false, isPaused: false, _captureSessionId: null,
        settings: {}, speakerDiarizationEnabled: false, JSON, String, parseInt, console: {error() {}},
        showAlert() {}, updateStatus() {}, renderPauseButton() {}, clearTimeout() {}, setTimeout() {},
        cancelCaptureStartRetries() { vm.runInContext('_captureStartGeneration++', cctx); },
        document: {querySelector: () => null, getElementById: id => startEls[id]},
        fetch: async (url, init) => { startBody = JSON.parse(init.body); return {json: async () => ({success: true, session_id: 1})}; },
    });
    vm.runInContext(part('        async function startCapture(', '        // Bosaltma (flush+drain)'), cctx);
    await cctx.startCapture();
    assert.strictEqual(startBody.whisper_language, 'auto');
    assert.strictEqual(startEls.stopBtn.disabled, false);
    console.log('test_core_flow_frontend: OK');
})().catch(err => { console.error(err); process.exit(1); });
