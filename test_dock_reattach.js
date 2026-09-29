'use strict';

// Cevap-dock dedup re-anchor: ucan istegi olan satir icin 'Cevap öner'e
// tekrar basilinca dock 'hazirlaniyor'da bos kalmamali — istegin simdiye
// kadar gelen kismi secenekleri (accumulated) hemen geri cizilmeli.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const html = fs.readFileSync('templates/index.html', 'utf8');
const start = html.indexOf('        async function getAIResponse(');
const end = html.indexOf('        // Hem nihai HTTP yanıtı', start);
assert(start >= 0 && end > start, 'getAIResponse bulunamadi');

function makeButton() {
    return {disabled: false, textContent: 'Cevap öner', style: {display: ''}};
}

function makeCtx(fetchImpl) {
    const alerts = [];
    const cockpitRenders = [];
    const selects = [];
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
        _replyTargetId: null,
        getSelectedTargetLanguageLabel: () => 'Japonca',
        renderAiResult: () => {},
        renderReplyCockpit: (...args) => cockpitRenders.push(args),
        selectReplyTarget: (id, text, reset) => {
            selects.push({id, reset});
            ctx._replyGeneration += 1;
            ctx._replyTargetId = String(id);
        },
        showAlert: (message, type) => alerts.push({message, type})
    });
    ctx.selectReplyTarget = ctx.selectReplyTarget;
    vm.runInContext(html.slice(start, end), ctx);
    return {ctx, alerts, cockpitRenders, selects};
}

function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return {promise, resolve};
}

(async () => {
    // 1) Istek uctayken ayni satirin 'Cevap öner'i: yeni istek yok; dock
    //    sahipligi bu istege tasinir VE birikmis kismi secenekler hemen cizilir.
    {
        const d = deferred();
        const {ctx, cockpitRenders, selects} = makeCtx(() => d.promise);
        const button = makeButton();
        const p = ctx.getAIResponse('T7', 'sentetik metin', 'answer', button);
        const requestId = ctx.window._activeAnswerRequests['T7'];
        assert.ok(requestId, 'ilk istek sahiplik aldi');
        // Iki partial geldi say; birikime ekledik (socket handler'in yaptigini simule et).
        ctx.window._pendingAiRequests[requestId].accumulated = [
            {translation: 'secenek-1', romanized: 'ok1', turkish: 'an1'},
            {translation: 'secenek-2', romanized: 'ok2', turkish: 'an2'}
        ];
        cockpitRenders.length = 0;
        // Kullanici baska transkript secti, sonra T7'nin butonuna tekrar basti.
        ctx._replyTargetId = 'T9';
        await ctx.getAIResponse('T7', 'sentetik metin', 'answer', makeButton());
        assert.strictEqual(selects.length, 2,
            'ikinci cagri da hedef secimi yapti (dock\'a tasinir)');
        assert.strictEqual(ctx.window._activeAnswerRequests['T7'], requestId,
            'dedup: yeni istek acilmadi, ayni sahiplik');
        assert.strictEqual(cockpitRenders.length, 1,
            'dock hemen birikmis seceneklerle yeniden cizildi');
        assert.deepStrictEqual(cockpitRenders[0][1].map(o => o.translation),
            ['secenek-1', 'secenek-2'], 'birikmis secenekler aynen geri cizildi');
        assert.strictEqual(cockpitRenders[0][0], 'T7');
        d.resolve({json: async () => ({success: true, options: []})});
        await p;
    }

    // 2) Birikim bossa render cagrisi yapilmaz (placeholder kalir — gercekten
    //    hicbir secenek gelmedi; dock 'hazirlaniyor' demeye devam eder).
    {
        const d = deferred();
        const {ctx, cockpitRenders} = makeCtx(() => d.promise);
        const p = ctx.getAIResponse('T8', 'metin', 'answer', makeButton());
        ctx._replyTargetId = 'T9';
        await ctx.getAIResponse('T8', 'metin', 'answer', makeButton());
        assert.strictEqual(cockpitRenders.length, 0,
            'bos birikim icin erken render yok');
        d.resolve({json: async () => ({success: true, options: []})});
        await p;
    }

    // 3) Ucan istek YOKSA dedup yolu devreye girmez — normal yeni istek acilir.
    {
        const d = deferred();
        const {ctx, cockpitRenders} = makeCtx(() => d.promise);
        const p = ctx.getAIResponse('T9', 'metin', 'answer', makeButton());
        d.resolve({json: async () => ({success: true, options: []})});
        await p;
        assert.strictEqual(cockpitRenders.length, 0);
        assert.ok(ctx.window._activeAnswerRequests === undefined
            || !ctx.window._activeAnswerRequests['T9'],
            'bitmis istegin sahipligi temizlendi');
    }

    console.log('PASS test_dock_reattach_renders_accumulated');
    console.log('PASS test_dock_reattach_empty_accumulated');
    console.log('PASS test_no_inflight_normal_path');
    console.log('DOCK-REATTACH TUM TESTLER GECTI');
})().catch(err => { console.error('FAIL', err && err.message); process.exit(1); });
