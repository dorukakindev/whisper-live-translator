'use strict';

// Sunucu reddi/ag hatasi sirasinda onaylanmamis UI degisiklikleri uygulanmamali.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const source = fs.readFileSync('templates/index.html', 'utf8');
function part(start, end) {
    const a = source.indexOf(start), b = source.indexOf(end, a);
    assert(a >= 0 && b > a, start);
    return source.slice(a, b);
}
function classes(initial = []) {
    const values = new Set(initial);
    return {contains: key => values.has(key), add: key => values.add(key), remove: key => values.delete(key),
        toggle(key, enabled) { if (enabled) values.add(key); else values.delete(key); }};
}
function response(body, ok = true) { return {ok, status: ok ? 200 : 500, json: async () => body}; }
function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return {promise, resolve};
}
function world(fetch) {
    const alerts = [], timers = new Map(), models = ['tiny', 'medium'].map(model => ({dataset: {model}, classList: classes(['installed'])}));
    const elements = {modelLoadBtn: {disabled:false}, resetSpeakersBtn: {disabled: false}, startBtn: {disabled: true}, statusText: {textContent: 'Dinleniyor'},
        useCpuToggle: {checked: true}, downloadProgress: {classList: classes()}, statusDot: {className: '', classList: classes()},
        deviceSelect: {value:'0'}, setupModel: {dataset:{}}, setupDevice: {dataset:{}},
        setupAi: {dataset:{}}, setupStart: {dataset:{}}};
    let resetCount = 0, confirmations = 0, timerId = 0;
    const ctx = vm.createContext({
        _speakerResetInFlight: false, _modelCheckSerial: 0, isCapturing: false, selectedModel: 'medium',
        _modelLoadInFlight: false,
        _setupModelLoaded: false, _lastAiKeyStatus: 'valid', updateReadiness() {},
        AbortController, fetch, console: {error() {}},
        setTimeout(fn) { const id = ++timerId; timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); },
        confirm() { confirmations++; return true; }, resetSpeakerSummary() { resetCount++; },
        showAlert: (message, type) => alerts.push({message, type}),
        document: {getElementById: id => elements[id], querySelectorAll: () => models,
            querySelector: selector => models.find(m => selector === `[data-model="${m.dataset.model}"]`) || null},
    });
    vm.runInContext(part('        async function resetSpeakers()', '        // Konuşmacı listesini güncelle'), ctx);
    vm.runInContext(part('        function updateSetupChecklist(', '        function applyRuntimeSettings('), ctx);
    vm.runInContext(part('        function selectModel(', '        // Ses cihazlarını yükle'), ctx);
    return {ctx, alerts, timers, models, elements, get resets() {return resetCount;}, get confirmations() {return confirmations;}};
}

const cases = [];
function test(name, fn) { cases.push([name, fn]); }

test('Yukleme: beklerken secilen baska model basari sonucu gibi gosterilmez', async () => {
    const pending = deferred();
    const w = world(() => pending.promise);
    const loading = w.ctx.loadSelectedModel();
    w.ctx.selectModel('tiny');
    pending.resolve(response({success:true,device:'cpu'}));
    await loading;
    assert(w.elements.statusText.textContent.includes('medium'), 'Yuklenmeyen model hazir gosterildi');
    assert.strictEqual(w.ctx.selectedModel, 'tiny', 'Kullanicinin yeni secimi ezildi');
    assert(w.alerts.some(a => a.type === 'success' && a.message.includes('medium')));
});
test('Yukleme: farkli modele tiklamak ikinci eszamanli istek baslatmaz', async () => {
    const pending = deferred();
    let calls = 0;
    const w = world(() => {calls++; return pending.promise;});
    const loading = w.ctx.loadSelectedModel();
    assert.strictEqual(w.elements.modelLoadBtn.disabled, true);
    w.ctx.selectModel('tiny');
    const duplicate = w.ctx.loadSelectedModel();
    assert.strictEqual(calls, 1);
    pending.resolve(response({success:true,device:'cpu'}));
    await Promise.all([loading, duplicate]);
    assert.strictEqual(w.elements.modelLoadBtn.disabled, false);
    assert(!w.elements.downloadProgress.classList.contains('active'));
});
test('Yukleme: HTTP/JSON/ag hatalari dugmeyi kurtarir ve sahte basari vermez', async () => {
    for (const fetch of [async () => response({success:true,device:'cpu'},false),
        async () => {throw Error('offline');}, async () => ({ok:true,json:async()=>{throw Error('JSON');}}),
        async () => response({success:false,error:'fixture'})]) {
        const w = world(fetch);
        await w.ctx.loadSelectedModel();
        assert(!w.alerts.some(a => a.type === 'success'));
        assert.strictEqual(w.elements.modelLoadBtn.disabled,false);
        assert(!w.elements.downloadProgress.classList.contains('active'));
        w.ctx.fetch = async () => response({success:true,device:'cpu'});
        await w.ctx.loadSelectedModel();
        assert(w.alerts.some(a => a.type === 'success'));
    }
});

test('Hazirlik: kismi AI/cihaz guncellemesi yuklu model bilgisini silmez', async () => {
    const w = world(async () => response({}));
    w.ctx.updateSetupChecklist({model_loaded:true});
    w.ctx.updateSetupChecklist({ai_key_status:'valid'});
    w.ctx.updateSetupChecklist();
    assert.strictEqual(w.elements.setupModel.dataset.ready, 'true');
    assert.strictEqual(w.elements.setupStart.dataset.ready, 'true');
    w.elements.statusDot.classList.add('active');
    w.ctx.updateSetupChecklist({model_loaded:false});
    assert.strictEqual(w.elements.setupModel.dataset.ready, 'false', 'Eski aktif nokta sunucu model durumunu ezdi');
});
test('Hazirlik: model yukleme ve model listesi sonucu ayni gostergeleri gunceller', async () => {
    const w = world(async () => response({success:true, device:'cpu'}));
    await w.ctx.loadSelectedModel();
    assert.strictEqual(w.elements.setupModel.dataset.ready, 'true');
    w.ctx.fetch = async () => response({installed:[], current_model:null});
    await w.ctx.checkInstalledModels();
    assert.strictEqual(w.elements.setupModel.dataset.ready, 'false');
    w.ctx.fetch = async () => response({installed:['tiny'], current_model:'tiny'});
    await w.ctx.checkInstalledModels();
    assert.strictEqual(w.elements.setupStart.dataset.ready, 'true');
});

test('Reset: HTTP/JSON/ag hatasinda liste korunur, basari bildirimi gosterilmez', async () => {
    for (const fetch of [async () => response({success: true}, false), async () => response({success: false}),
        async () => response(null), async () => {throw Error('offline');},
        async () => ({ok: true, json: async () => {throw Error('JSON');}})]) {
        const w = world(fetch);
        await w.ctx.resetSpeakers();
        assert.strictEqual(w.resets, 0, 'Sunucu onaylamadan konusmaci listesi temizlendi');
        assert.strictEqual(w.alerts.length, 1);
        assert.strictEqual(w.alerts[0].type, 'error');
        assert.strictEqual(w.elements.resetSpeakersBtn.disabled, false);
        assert.strictEqual(w.timers.size, 0);
    }
});
test('Reset: iptal istek atmaz, onayli yanit tek kez temizler', async () => {
    let calls = 0;
    const w = world(async () => {calls++; return response({success: true});});
    w.ctx.confirm = () => false;
    await w.ctx.resetSpeakers();
    assert.strictEqual(calls, 0);
    w.ctx.confirm = () => true;
    await w.ctx.resetSpeakers();
    assert.strictEqual(calls, 1);
    assert.strictEqual(w.resets, 1);
    assert.strictEqual(w.alerts[0].type, 'info');
});
test('Reset: beklerken ikinci tiklama yeni onay/istek acmaz', async () => {
    const pending = deferred();
    let calls = 0;
    const w = world(() => {calls++; return pending.promise;});
    const first = w.ctx.resetSpeakers();
    assert.strictEqual(w.resets, 0);
    assert.strictEqual(w.elements.resetSpeakersBtn.disabled, true);
    await w.ctx.resetSpeakers();
    assert.strictEqual(calls, 1);
    assert.strictEqual(w.confirmations, 1);
    pending.resolve(response({success: true}));
    await first;
    assert.strictEqual(w.resets, 1);
    assert.strictEqual(w.elements.resetSpeakersBtn.disabled, false);
});
test('Reset: zaman asimindan sonra dugme ve tekrar deneme kurtarilir', async () => {
    const w = world((_url, {signal}) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Error('timeout')));
    }));
    const pending = w.ctx.resetSpeakers();
    assert(w.timers.size > 0);
    [...w.timers.values()][0]();
    await pending;
    assert.strictEqual(w.resets, 0);
    assert.strictEqual(w.alerts[0].type, 'error');
    assert.strictEqual(w.elements.resetSpeakersBtn.disabled, false);
    w.ctx.fetch = async () => response({success: true});
    await w.ctx.resetSpeakers();
    assert.strictEqual(w.resets, 1);
});
test('Modeller: HTTP/JSON/sema hatasi kullaniciya bildirilir; onayli durum korunur', async () => {
    for (const fetch of [async () => response({installed: ['tiny'], current_model: 'tiny'}, false),
        async () => response({installed: 'tiny'}), async () => response(null),
        async () => response({installed: ['tiny'], current_model: []}),
        async () => response({installed: ['tiny'], current_model: 'bilinmeyen'}),
        async () => {throw Error('offline');}, async () => ({ok: true, json: async () => {throw Error('JSON');}})]) {
        const w = world(fetch);
        await w.ctx.checkInstalledModels();
        assert.strictEqual(w.alerts.length, 1);
        assert.strictEqual(w.alerts[0].type, 'error');
        assert(w.models.every(m => m.classList.contains('installed')));
        assert.strictEqual(w.elements.statusText.textContent, 'Dinleniyor');
        assert.strictEqual(w.timers.size, 0);
    }
});
test('Modeller: liste yenilenince eski kurulu etiketi kalkar; yakalama kontrolu bozulmaz', async () => {
    const w = world(async () => response({installed: ['tiny'], current_model: 'tiny'}));
    w.ctx.isCapturing = true;
    await w.ctx.checkInstalledModels();
    assert.strictEqual(w.elements.startBtn.disabled, true, 'Yakalama sirasinda Baslat acildi');
    assert.strictEqual(w.elements.statusText.textContent, 'Dinleniyor');
    assert(!w.models[1].classList.contains('installed'));
    w.ctx.isCapturing = false;
    await w.ctx.checkInstalledModels();
    assert.strictEqual(w.elements.startBtn.disabled, false);
    assert.strictEqual(w.ctx.selectedModel, 'tiny');
    w.ctx.fetch = async () => response({installed: [], current_model: null});
    await w.ctx.checkInstalledModels();
    assert.strictEqual(w.elements.startBtn.disabled, true);
});
test('Modeller: eski yanit veya yukleme oncesi kontrol yeni secimi ezmez', async () => {
    const old = deferred();
    const w = world(() => old.promise);
    const first = w.ctx.checkInstalledModels();
    w.ctx.fetch = async () => response({installed: ['tiny'], current_model: 'tiny'});
    await w.ctx.checkInstalledModels();
    old.resolve(response({installed: ['medium'], current_model: 'medium'}));
    await first;
    assert.strictEqual(w.ctx.selectedModel, 'tiny');
    const delayed = deferred();
    w.ctx.fetch = url => url === '/api/check_models' ? delayed.promise : Promise.resolve(response({success: false, error: 'fixture'}));
    const check = w.ctx.checkInstalledModels();
    w.ctx.selectedModel = 'medium';
    await w.ctx.loadSelectedModel();
    delayed.resolve(response({installed: ['tiny'], current_model: 'tiny'}));
    await check;
    assert.strictEqual(w.ctx.selectedModel, 'medium');
});
test('Modeller: zaman asimi gorunur hatayla sonlanir', async () => {
    const w = world((_url, {signal}) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(Error('timeout')));
    }));
    const pending = w.ctx.checkInstalledModels();
    assert(w.timers.size > 0);
    [...w.timers.values()][0]();
    await pending;
    assert.strictEqual(w.alerts[0].type, 'error');
    assert.strictEqual(w.timers.size, 0);
});

(async () => {
    let failures = 0;
    for (const [name, fn] of cases) {
        try {await fn(); console.log('PASS', name);}
        catch (error) {failures++; console.error('FAIL', name, error.message);}
    }
    if (failures) process.exitCode = 1;
})().catch(error => {console.error(error); process.exitCode = 1;});
