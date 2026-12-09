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
        stopBtn: {disabled: false}, _captureSessionId: 4, _backendInstanceId: 'i',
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
        showAlert() {}, updateStatus() {}, renderPauseButton() {}, clearTimeout() {}, setTimeout() {}, resetSaidLogForSession() {},
        cancelCaptureStartRetries() { vm.runInContext('_captureStartGeneration++', cctx); },
        document: {querySelector: () => null, getElementById: id => startEls[id]},
        fetch: async (url, init) => { startBody = JSON.parse(init.body); return {json: async () => ({success: true, session_id: 1})}; },
    });
    vm.runInContext(part('        async function startCapture(', '        // Bosaltma (flush+drain)'), cctx);
    await cctx.startCapture();
    assert.strictEqual(startBody.whisper_language, 'auto');
    assert.strictEqual(startEls.stopBtn.disabled, false);
    // 4b) Bekleme sirasinda oturum degistiyse gec /api/stop yeni oturumu durdurmaz.
    calls.length = 0;
    vm.runInContext('isCapturing = true; _captureSessionId = 4', sctx);
    const raced = sctx.stopCapture();
    vm.runInContext('_captureSessionId = 5', sctx);  // baska pencere yeni oturum acti
    releaseFlush();
    await raced;
    assert.strictEqual(calls.filter(u => u === '/api/stop').length, 0, 'yeni oturum durdurulmamali');

    // 8) Backend yeniden baslayinca otomatik cevap kimlikleri temizlenir.
    const autoSet = new Set(['1', '2']);
    const actx = vm.createContext({
        console: {error() {}}, Math, Error, window: {}, setTimeout: () => 0, clearTimeout() {},
        _captureLifecycleGeneration: 0, _resyncRequestGeneration: 0, _socketConnected: true,
        _backendInstanceId: 'A', _pageInitialized: false, _captureSessionId: null, isCapturing: false,
        _autoAnswerRequested: autoSet, _hydrationGeneration: 0, _hydrationInFlight: null,
        transcriptionTexts: {}, seenTranscriptionIds: new Set(), prunedTranscriptionId: -1, _clearedThroughId: -1,
        ownMicPendingIds: new Set(), EMPTY_STATE_HTML: '', document: {getElementById: () => null},
        invalidateTranscriptSearch() {}, resetSpeakerSummary() {}, renderAiKeyStatus() {}, updateSetupChecklist() {},
        renderDiscordCaptureState() {}, hydrateTranscriptions: async () => {}, updateStatus() {}, showAlert() {},
        endCaptureSession: () => false,
        fetch: async () => ({ok: true, json: async () => ({instance_id: 'B', capturing: false, model_loaded: true})}),
    });
    vm.runInContext(part('        const RESYNC_MAX_RETRIES', '        function restoreRuntimeSettings('), actx);
    await actx.resyncAfterReconnect();
    assert.strictEqual(autoSet.size, 0, 'instance degisiminde _autoAnswerRequested temizlenmeli');

    // 9) Sayfa yenilemede DeepL uyarisi /api/stats'tan cizilir (+ saglik paneli).
    const drawn = [];
    const uctx = vm.createContext({
        console: {error() {}}, Number, Math, _cockpitStats: null,
        document: {getElementById: () => ({textContent: ''})},
        renderLatencyBadge() {}, renderAiUsageBadge() {}, updateCockpitStatus() {},
        renderTranslationProviderStatus: d => drawn.push(['provider', d.state]),
        renderHealthPanel: st => drawn.push(['health', st.total_transcriptions]),
        fetch: async () => ({json: async () => ({total_transcriptions: 3,
            translation_provider: {provider: 'deepl', state: 'quota_exceeded', fallback: 'ai'}})}),
    });
    vm.runInContext(part('        async function updateStats() {', '        // Uyarı göster'), uctx);
    await uctx.updateStats();
    assert.deepStrictEqual(drawn, [['provider', 'quota_exceeded'], ['health', 3]]);
    assert(/await hydrateTranscriptions\(\);\s*\/\/ Kalici durumlar[^\n]*\n\s*updateStats\(\);/.test(html),
        'acilista updateStats cagrilmali');

    // 10) "Söylemek istediğim şu" istemci siniri sunucuyla ayni: 500.
    const cockpit = fs.readFileSync(path.join(__dirname, 'static/cockpit.js'), 'utf8');
    const sayStart = cockpit.indexOf('let _sayThisBusy = false;');
    const sayEnd = cockpit.indexOf('\nasync function', cockpit.indexOf('async function sayThis(') + 10);
    const sayEls = {sayThisText: {value: 'a'.repeat(501), attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute() {}, focus() {}},
        aiTargetLang: {value: 'ja'}, sayThisBtn: {disabled: false, setAttribute() {}, removeAttribute() {}}};
    const statuses = [];
    let sayFetches = 0;
    const tctx = vm.createContext({
        document: {getElementById: id => sayEls[id] || null},
        setCockpitValue: (id, v) => statuses.push(v), fetch: async () => { sayFetches++; return {}; },
    });
    vm.runInContext(cockpit.slice(sayStart, sayEnd === -1 ? undefined : sayEnd), tctx);
    await tctx.sayThis();
    assert.strictEqual(sayFetches, 0, '500 ustu metin sunucuya gitmemeli');
    assert(statuses[0].includes('500'), statuses[0]);
    assert(html.includes('id="sayThisText" maxlength="500"'));
    // 11) "Bugün söylediklerin" sifirlama instance:session_id anahtarina bagli.
    let saidResets = 0;
    const kctx = vm.createContext({_backendInstanceId: 'A', startSessionSaidLog() { saidResets++; }});
    vm.runInContext(part('        let _saidLogSessionKey = null;', '        function cancelCaptureStartRetries() {'), kctx);
    kctx.resetSaidLogForSession(5);
    kctx.resetSaidLogForSession(5);  // olay + Baslat yaniti ayni oturum
    assert.strictEqual(saidResets, 1, 'ayni oturum bir kez sifirlanir');
    kctx.resetSaidLogForSession(6);
    assert.strictEqual(saidResets, 2, 'yeni oturum eski listeyi tasimaz');
    vm.runInContext("_backendInstanceId = 'B'", kctx);
    kctx.resetSaidLogForSession(6);
    assert.strictEqual(saidResets, 3, 'yeni backend ayni id ile de sifirlar');
    const started = part("            socket.on('capture_started', (data) => {", "            socket.on('capture_stopped'");
    assert(started.includes('resetSaidLogForSession(data.session_id)'));
    assert(part('        async function startCapture(', '        // Bosaltma (flush+drain)').includes('resetSaidLogForSession(data.session_id)'));

    // 12) Mikrofon oturumunda uygulanmayan dil secimi dogru anlatilir.
    assert(html.includes("data.applied === false") && html.includes("Mikrofon oturumu Türkçe sürüyor; seçim sonraki Başlat'ta uygulanacak."));

    // 13) DeepL durumu yoklamada ve yeniden baglanmada da cizilir.
    assert(part('        async function pollLatencyBadge() {', '        // İstatistikleri güncelle').includes('renderTranslationProviderStatus(stats.translation_provider)'));
    assert(part('        async function resyncAfterReconnect(', '        function restoreRuntimeSettings(').includes('updateStats()'));

    // 14) Yeniden baslatma: ayarlar ekrana geri okunur; onload'da dil radyosundan sonra calisir.
    assert(part('        function restoreRuntimeSettings() {', '        // Context buffer').includes('hydrateRuntimeSettings();'));
    const radioRestored = html.indexOf('savedWhisperRadio.checked = true;');
    const onloadRestore = html.indexOf('restoreRuntimeSettings();', html.indexOf('_pageInitialized = true;'));
    assert(radioRestored > 0 && onloadRestore > radioRestored, 'onload restore dil radyosundan sonra olmali');

    // 15) stress_marks tum cevap/ceviri isteklerinde gider.
    assert(!html.includes("...(mode === 'translate' ? {} : {stress_marks"), 'ceviri modunda da gitmeli');
    assert(/mode:'translate_dual', target_lang:lang, request_id:id,\s*stress_marks:/.test(cockpit));

    // 16) Hedef Turkce iken kendi cevabini cevir istek atmaz.
    const ownStart = cockpit.indexOf('async function translateOwnReply(');
    const ownEnd = cockpit.indexOf('// "Söylemek istediğim şu"', ownStart);
    let ownFetches = 0;
    const ownStatus = [];
    const ownEls = {ownReplyText: {value: 'Merhaba', setAttribute() {}, removeAttribute() {}, focus() {}},
        aiTargetLang: {value: 'tr'}, otherPartyLang: {focus() {}}};
    const octx = vm.createContext({document: {getElementById: id => ownEls[id] || null},
        setCockpitValue: (id, v) => ownStatus.push(v), fetch: async () => { ownFetches++; return {}; }});
    vm.runInContext('let _ownReplyBusy = false;\n' + cockpit.slice(ownStart, ownEnd), octx);
    await octx.translateOwnReply();
    assert.strictEqual(ownFetches, 0);
    assert.deepStrictEqual(ownStatus, ['Cevap dili Türkçe; çeviriye gerek yok.']);

    // 17) Mikrofon sonucu yaklasik okunusta bunu soyler.
    const micStart = cockpit.indexOf('function showOwnMicResult(');
    const micEnd = cockpit.indexOf('function updateReadiness(', micStart);
    const micStatus = [];
    const mctx2 = vm.createContext({altPttRecordingId: 'r1', _ownMicGeneration: 1, _replyGeneration: 1, _replyTargetId: null,
        document: {getElementById: id => (id === 'aiTargetLang' ? {value: 'en'} : {open: true})},
        setCockpitValue: (id, v, t) => micStatus.push([v, t]), selectReplyTarget() {}, renderReplyCockpit() {},
        getSelectedTargetLanguageLabel: () => 'EN'});
    vm.runInContext(cockpit.slice(micStart, micEnd), mctx2);
    mctx2.showOwnMicResult({recording_id: 'r1', success: true, id: 3, original: 'merhaba', translation: 'hello',
        romanized: 'helo', target_lang: 'en', romanization_status: 'approximate'});
    assert(micStatus[0][0].includes('Okunuş yaklaşık'), micStatus[0][0]);
    assert.strictEqual(micStatus[0][1], 'warn');
    console.log('test_core_flow_frontend: OK');
})().catch(err => { console.error(err); process.exit(1); });
