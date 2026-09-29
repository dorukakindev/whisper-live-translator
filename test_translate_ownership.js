'use strict';

// Ayni satir icin iki eszamanli 'translate' istegi: son-ISTENEN kazanir —
// once giden istegin gec gelen sonucu kutuyu ezmemeli (sahiplik kaydi).
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const html = fs.readFileSync('templates/index.html', 'utf8');
const start = html.indexOf('        async function getAIResponse(');
const end = html.indexOf('        // Hem nihai HTTP yanıtı', start);
assert(start >= 0 && end > start, 'getAIResponse bulunamadi');

function makeButton() {
    return {disabled: false, textContent: 'Çevir', style: {display: ''}};
}

function makeCtx(fetchImpl) {
    const alerts = [];
    const renders = [];
    const nodes = {
        aiTargetLang: {value: 'ja'},
        aiResponseTone: {value: 'arkadasca'},
        responseLength: {value: 'normal'}
    };
    const ctx = vm.createContext({
        window: {_pendingAiRequests: {}, _activeAnswerRequests: {}},
        document: {getElementById: id => nodes[id]},
        performance: {now: () => 100}, Date, Math, JSON, console,
        AbortController, fetch: fetchImpl,
        setTimeout, clearTimeout,
        _replyGeneration: 0,
        getSelectedTargetLanguageLabel: () => 'Japonca',
        renderAiResult: (...args) => renders.push(args),
        showAlert: (message, type) => alerts.push({message, type})
    });
    ctx.selectReplyTarget = () => { ctx._replyGeneration += 1; };
    vm.runInContext(html.slice(start, end), ctx);
    return {ctx, alerts, renders};
}

function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return {promise, resolve};
}

(async () => {
    // 1) Iki eszamanli ceviri istegi: once baslayan GEC bitirir — sonucu
    // kutuyu ezmemeli; son baslatilan istek sahiptir.
    {
        const d1 = deferred();
        const d2 = deferred();
        const calls = [];
        const fetchImpl = (url, opts) => {
            calls.push(opts);
            return calls.length === 1 ? d1.promise : d2.promise;
        };
        const {ctx, renders, alerts} = makeCtx(fetchImpl);
        const button = makeButton();
        const p1 = ctx.getAIResponse('T9', 'Sentetik metin', 'translate', button);
        const p2 = ctx.getAIResponse('T9', 'Sentetik metin', 'translate', button);
        d2.resolve({json: async () => ({success: true, translation: 'ikinci sonuc'})});
        await p2;
        d1.resolve({json: async () => ({success: true, translation: 'eski sonuc'})});
        await p1;
        assert.strictEqual(renders.length, 1,
            'eski istegin gec sonucu render edilmedi; yalniz sahip render eder');
        assert.strictEqual(renders[0][2].translation, 'ikinci sonuc',
            'son-istenen istegin sonucu cizildi');
        assert.strictEqual(button.disabled, false, 'buton sahip bitince acildi');
        assert.strictEqual(
            Object.keys(ctx.window._activeTranslateRequests || {}).length, 0,
            'sahiplik kaydi iki taraf icin de temizlendi');
    }

    // 2) Bayat istegin HATASI da kullaniciya alert basmamali (sahip hala calisiyor).
    {
        const d1 = deferred();
        const d2 = deferred();
        const calls = [];
        const fetchImpl = () => (calls.push(1), calls.length === 1 ? d1.promise : d2.promise);
        const {ctx, alerts, renders} = makeCtx(fetchImpl);
        const button = makeButton();
        const p1 = ctx.getAIResponse('T9', 'metin', 'translate', button);
        const p2 = ctx.getAIResponse('T9', 'metin', 'translate', button);
        d2.resolve({json: async () => ({success: true, translation: 'sahip sonuc'})});
        await p2;
        d1.resolve({json: async () => ({success: false, error: 'eski istek hatasi'})});
        await p1;
        assert.strictEqual(alerts.length, 0, 'bayat hata alert basmadi');
        assert.strictEqual(renders.length, 1, 'yalniz sahip render etti');
    }

    // 3) Sahip hata verirse kullanici gorur ve buton geri acilir.
    {
        const fetchImpl = async () => ({json: async () => ({success: false, error: 'ceviri hatasi'})});
        const {ctx, alerts, renders} = makeCtx(fetchImpl);
        const button = makeButton();
        await ctx.getAIResponse('T9', 'metin', 'translate', button);
        assert.strictEqual(renders.length, 0);
        assert.strictEqual(alerts.length, 1, 'sahip hatasi gosterildi');
        assert.strictEqual(button.disabled, false, 'buton geri acildi');
        assert.strictEqual(button.textContent, 'Çevir');
    }

    // 4) Tek istek normal akista sahipligini korur ve render eder.
    {
        const fetchImpl = async () => ({json: async () => ({success: true, translation: 'tek'})});
        const {ctx, renders} = makeCtx(fetchImpl);
        await ctx.getAIResponse('T9', 'metin', 'translate', makeButton());
        assert.strictEqual(renders.length, 1);
    }

    console.log('PASS test_second_request_wins_order');
    console.log('PASS test_stale_error_swallowed');
    console.log('PASS test_owner_error_shown');
    console.log('PASS test_single_request_renders');
})().catch(err => { console.error('FAIL', err && err.message); process.exit(1); });
