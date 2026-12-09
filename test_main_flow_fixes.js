'use strict';
// Ana arayuz kayit/cevap akisi duzeltmeleri (A1-A5): gercek inline/static
// fonksiyonlar vm'de kucuk sahtelerle calistirilir. Ag, ses, Electron yok.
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

(async () => {
    // A1: dugmeyle baslayan kayit fare hareketi/tus/odak kaybiyla bitmez;
    // Alt basili tutularak baslayan kayitta bayat birakma korumasi surer.
    {
        const docListeners = {}, winListeners = {}, ptt = [];
        const ctx = vm.createContext({
            isCapturing: false, _replyGeneration: 1, _ownMicGeneration: null, console: {error() {}},
            AbortController, Promise, JSON, Math, Date, String, Error,
            setTimeout, clearTimeout, showAlert() {}, updateOwnMicButton() {}, setCockpitValue() {},
            crypto: {randomUUID: () => 'rec-1'},
            document: {activeElement: {tagName: 'BODY'}, getElementById: () => null,
                addEventListener(type, fn) { (docListeners[type] = docListeners[type] || []).push(fn); }},
            window: {addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); }},
            fetch: async (url, init) => { ptt.push([url, JSON.parse(init.body).active]); return {ok: true, status: 200, json: async () => ({success: true})}; },
        });
        vm.runInContext(part('        async function requestPttCommand(', '        function getRomanizedLabel('), ctx);
        const fire = (type, e) => (docListeners[type] || []).forEach(fn => fn({preventDefault() {}, ...e}));
        const held = () => vm.runInContext('altPttHeld', ctx);
        ctx.startOwnReplyMic('button');
        assert.strictEqual(held(), true);
        assert.strictEqual(vm.runInContext('altPttSource', ctx), 'button');
        fire('pointermove', {altKey: false, ctrlKey: false});
        fire('pointerdown', {altKey: false, ctrlKey: false});
        assert.strictEqual(held(), true, 'dugme kaydi fare hareketiyle bitmemeli');
        fire('keydown', {key: 'a', altKey: false});
        fire('keyup', {key: 'Alt'});
        (winListeners.blur || []).forEach(fn => fn());
        assert.strictEqual(held(), true, 'dugme kaydi tus/odak olayiyla bitmemeli');
        ctx.finishAltPtt();
        assert.strictEqual(held(), false, 'dugme kaydi yalniz bilincli bitirmeyle biter');
        // Tusla baslayan kayit: Alt birakilmis fare olayi kaydi kapatir.
        fire('keydown', {key: 'Alt', altKey: true});
        await new Promise(r => setTimeout(r, 200));
        assert.strictEqual(held(), true);
        assert.strictEqual(vm.runInContext('altPttSource', ctx), 'alt');
        fire('pointermove', {altKey: false, ctrlKey: false});
        assert.strictEqual(held(), false, 'tus kaydinda bayat birakma korumasi calismali');
        // Ayni hareketin click'i (Bitir ve çevir) yeni kayit acmamali.
        const cockpitSrc = fs.readFileSync(path.join(__dirname, 'static/cockpit.js'), 'utf8');
        const ta = cockpitSrc.indexOf('function toggleOwnReplyMic()');
        const tb = cockpitSrc.indexOf('function updateOwnMicButton()', ta);
        vm.runInContext(cockpitSrc.slice(ta, tb), ctx);
        ctx.toggleOwnReplyMic();
        assert.strictEqual(held(), false, 'otomatik bitisten hemen sonraki click yeni kayit acmamali');
        // Enter/Space dongusu: Alt'siz tus kaydi bitirir, ardindan gelen click acmaz.
        fire('keydown', {key: 'Alt', altKey: true});
        await new Promise(r => setTimeout(r, 200));
        assert.strictEqual(held(), true);
        fire('keydown', {key: 'Enter', altKey: false});
        ctx.toggleOwnReplyMic();
        assert.strictEqual(held(), false, 'Enter ile bitis + click yeni kayit acmamali');
        await new Promise(r => setTimeout(r, 750));
        ctx.toggleOwnReplyMic();
        assert.strictEqual(held(), true, 'bilincli sonraki basis yeni kayit acar');
        ctx.finishAltPtt();
        await flush();
    }

    // getAIResponse + yabanci cevap yardimcilari icin ortak ortam.
    function makeAiCtx(fetchImpl) {
        const renders = [], alerts = [], resultHosts = {'ai-result-7': {querySelector: () => null}};
        const nodes = {aiTargetLang: {value: 'ja'}, aiResponseTone: {value: 'arkadasca'}};
        const ctx = vm.createContext({
            window: {_activeAnswerRequests: {}, _pendingAiRequests: {}},
            document: {getElementById: id => nodes[id] || resultHosts[id] || null, querySelectorAll: () => []},
            performance: {now: () => 100}, Date, Math, JSON, console, AbortController, Promise,
            fetch: fetchImpl, setTimeout, clearTimeout,
            _replyGeneration: 0, _replyTargetId: null, _backendInstanceId: 'inst-1',
            getSelectedTargetLanguageLabel: () => 'Japonca',
            renderAiResult: (...args) => renders.push(args),
            showAlert: (message, type) => alerts.push({message, type}),
            setCockpitValue() {}, failReplyCockpit() {},
        });
        ctx.selectReplyTarget = () => { ctx._replyGeneration += 1; };
        vm.runInContext(part('        // --- Baska pencerenin (overlay) cevabini sahiplenme (A4) ---',
            '        // Hem nihai HTTP yanıtı'), ctx);
        return {ctx, renders, alerts};
    }
    const button = () => ({disabled: false, textContent: 'Cevap öner', style: {display: ''}});
    const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
    const okResponse = (options, extra = {}) => ({status: 200, ok: true,
        json: async () => ({success: true, options, ...extra})});

    // A2: aktif istek varken "Anlamadı" yeni istek gonderir; eski sonuc cizilmez.
    {
        const calls = [];
        const {ctx, renders} = makeAiCtx((url, init) => {
            const d = deferred();
            calls.push({body: JSON.parse(init.body), d});
            return d.promise;
        });
        const answerBtn = button(), rephraseBtn = button();
        const first = ctx.getAIResponse('7', 'Hola', 'answer', answerBtn);
        const second = ctx.getAIResponse('7', 'Hola', 'answer', rephraseBtn, {rephrase_of: 'Gracias', refresh: true});
        assert.strictEqual(calls.length, 2, 'Anlamadı suren isteğe ragmen yeni istek gondermeli');
        assert.strictEqual(calls[1].body.rephrase_of, 'Gracias');
        calls[0].d.resolve(okResponse([{translation: 'Viejo'}]));
        await first;
        assert.strictEqual(renders.length, 0, 'devredilen eski istegin sonucu cizilmemeli');
        assert.strictEqual(answerBtn.style.display, 'none', 'eski dugme yukleniyor durumunda kalmamali');
        calls[1].d.resolve(okResponse([{translation: 'Más simple'}]));
        await second;
        assert.strictEqual(renders.length, 1);
        assert.strictEqual(renders[0][2].options[0].translation, 'Más simple');
    }

    // A3: kisa kopma sahipligi silmez; HTTP yaniti cizilir. Backend ornegi
    // degistiyse sonuc atilir.
    {
        assert(/markReplyCockpitReconnecting\(\)/.test(part("            socket.on('disconnect'", "            socket.on('model_download_progress'")),
            'kopma ucustaki istek haritalarini silmemeli');
        const d = deferred();
        const {ctx, renders} = makeAiCtx(() => d.promise);
        const run = ctx.getAIResponse('7', 'Hola', 'answer', button());
        // Kopma sirasinda yeniden baglanma: ayni backend ornegi.
        d.resolve(okResponse([{translation: 'Hola'}]));
        await run;
        assert.strictEqual(renders.length, 1, 'kopma sonrasi donen yanit cizilmeli');

        const d2 = deferred();
        const other = makeAiCtx(() => d2.promise);
        const run2 = other.ctx.getAIResponse('7', 'Hola', 'answer', button());
        other.ctx._backendInstanceId = 'inst-2';
        d2.resolve(okResponse([{translation: 'Hola'}]));
        await run2;
        assert.strictEqual(other.renders.length, 0, 'yeniden baslayan backend oncesi istegin sonucu atilmali');
    }

    // A4: yabanci (overlay) ai_options_final sahiplenilir; 409 hata degil bekleme.
    {
        const {ctx, renders, alerts} = makeAiCtx(async () => ({status: 409, ok: false,
            json: async () => ({success: false, error: 'Bu konuşma için bir AI isteği zaten sürüyor.'})}));
        const btn = button();
        await ctx.getAIResponse('7', 'Hola', 'answer', btn);
        assert.strictEqual(alerts.length, 0, '409 hata uyarisi gostermemeli');
        assert(btn.textContent.includes('Diğer pencerede'), '409 diger pencere bekleme durumu gostermeli');
        assert.strictEqual(btn.disabled, true);
        // Yeniden soyleme sonucu normal cevap sayilmaz.
        assert.strictEqual(ctx.applyForeignAnswer({request_id: 'ov-9', transcript_id: 7, rephrase: true,
            options: [{translation: 'X'}]}, true), false);
        // Kismi + nihai yabanci olaylar cizilir; nihai gelince dugme gizlenir.
        assert.strictEqual(ctx.applyForeignAnswer({request_id: 'ov-1', transcript_id: 7,
            options: [{translation: 'A'}]}, false), true);
        assert.strictEqual(renders.at(-1)[5], true, 'kismi yabanci liste partial cizilir');
        assert.strictEqual(ctx.applyForeignAnswer({request_id: 'ov-1', transcript_id: 7,
            options: [{translation: 'A'}, {translation: 'B'}]}, true), true);
        assert.strictEqual(renders.at(-1)[0], '7');
        assert.strictEqual(renders.at(-1)[2].options.length, 2);
        assert.strictEqual(renders.at(-1)[5], false);
        assert.strictEqual(btn.style.display, 'none', 'yabanci nihai sonuc gelince bekleyen dugme kapanir');
        // Kesin listeden sonra gec kismi olay listeyi geri almaz.
        assert.strictEqual(ctx.applyForeignAnswer({request_id: 'ov-1', transcript_id: 7,
            options: [{translation: 'C'}]}, false), false);
        // Kendi istegi surerken yabanci sonuc sahiplenilmez.
        ctx.window._activeAnswerRequests['7'] = 'ai-own';
        assert.strictEqual(ctx.applyForeignAnswer({request_id: 'ov-2', transcript_id: 7,
            options: [{translation: 'D'}]}, true), false);
        // Bu sayfada olmayan satir sahiplenilmez.
        assert.strictEqual(ctx.applyForeignAnswer({request_id: 'ov-3', transcript_id: 99,
            options: [{translation: 'E'}]}, true), false);
    }

    // 429: genel hata degil "AI meşgul"; otomatik cevapta bir kez yeniden dene.
    {
        let calls = 0;
        const timers = [];
        const {ctx, alerts} = makeAiCtx(async () => { calls++; return {status: 429, json: async () => ({success: false, error: 'meşgul'})}; });
        ctx.setTimeout = (fn, ms) => { timers.push({fn, ms}); return timers.length; };
        ctx.clearTimeout = () => {};
        vm.runInContext("var _autoAnswerRequested = new Set(['7']);", ctx);
        const btn = button();
        await ctx.getAIResponse('7', 'Hola', 'answer', btn);
        assert(alerts.some(a => a.message.includes('meşgul') && a.type === 'warning'), '429 mesgul uyarisi');
        assert.strictEqual(btn.disabled, false);
        const retry = timers.find(t => t.ms >= 3000 && t.ms <= 5000);
        assert(retry, 'otomatik cevapta 3-5 sn sonra yeniden deneme kurulmali');
        retry.fn();
        await flush(); await flush();
        assert.strictEqual(calls, 2);
        const retries = timers.filter(t => t.ms >= 3000 && t.ms <= 5000).length;
        assert.strictEqual(retries, 1, 'yeniden deneme yalniz bir kez');
    }

    // Hata dalinda ara sonuc varsa satir partial=false ile yeniden cizilir.
    {
        let ctxRef;
        const {ctx, renders, alerts} = makeAiCtx(async () => {
            const pending = Object.values(ctxRef.window._pendingAiRequests)[0];
            pending.accumulated.push({translation: 'Ara'});
            return {status: 200, json: async () => ({success: false, error: 'yarim'})};
        });
        ctxRef = ctx;
        const btn = button();
        await ctx.getAIResponse('7', 'Hola', 'answer', btn);
        assert.strictEqual(alerts.length, 0);
        assert.strictEqual(renders.length, 1);
        assert.strictEqual(renders[0][5], false, '"Diğer öneriler hazırlanıyor" notu kalmamali');
        assert.strictEqual(renders[0][2].options[0].translation, 'Ara');
    }

    // Budanan satirin suren istegi: dock "Hazırlanıyor"da kalmaz.
    {
        const failed = [];
        const removed = {dataset: {transcriptionId: '3'}, classList: {contains: () => false}, remove() { kids.pop(); }};
        const kids = [{}, removed];
        const listP = {get children() { return kids; }, get lastChild() { return kids[kids.length - 1]; }};
        const ctxP = vm.createContext({
            MAX_DOM_ITEMS: 1, seenTranscriptionIds: new Set(), prunedTranscriptionId: -1, transcriptionTexts: {},
            window: {_activeAnswerRequests: {'3': 'ai-1'}},
            dropTranscriptOwnership: id => { delete ctxP.window._activeAnswerRequests[String(id)]; },
            failReplyCockpit: (id, msg) => failed.push([id, msg]),
        });
        vm.runInContext(part('        function pruneTranscriptionList(', '        function insertTranscriptionById('), ctxP);
        ctxP.pruneTranscriptionList(listP);
        assert.deepStrictEqual(failed.map(f => f[0]), ['3'], 'budanan satirin istegi dock hatasina donmeli');
    }

    // timed_out basarili yanit "hazır" diye gosterilmez; sayThis siniri 500.
    {
        assert(html.includes('if (!partial && data.timed_out)'));
        assert(html.includes('id="sayThisText" maxlength="500"'));
        const cockpitSrc = fs.readFileSync(path.join(__dirname, 'static/cockpit.js'), 'utf8');
        assert(cockpitSrc.includes('const SAY_THIS_MAX_CHARS = 500;') && cockpitSrc.includes('text.length > SAY_THIS_MAX_CHARS'));
    }

    // transcription_restored: listeye eklenir ama otomatik cevap tetiklenmez.
    {
        const handler = part("            socket.on('transcription_restored'", "            socket.on('transcription_filter_resolved'");
        assert(handler.includes('restored: true'), 'geri alinan satir restored isaretiyle eklenmeli');
        assert(/data\.latest === true\) handleFinalTranscription\(/.test(handler),
            'latest: true normal final satir yolundan gecmeli (onizleme + otomatik cevap)');
        const newestPart = part('        function scheduleAutoAnswer(', '        // Hızlı sıfırla');
        assert(newestPart.includes(':not([data-restored="true"])'), 'gec gelen satir bekleyen en yeni cevabi iptal etmemeli');
        // latest: false -> ozgun zamana gore yerlesim (liste en yeni ustte).
        const ctxT = vm.createContext({});
        vm.runInContext(part('        function insertTranscriptionByTime(', '        function hydrateTranscriptions('), ctxT);
        const mk = (id, start) => ({dataset: {transcriptionId: String(id), startSeconds: String(start), timelineId: 'T'}});
        const items = [mk(5, 30), mk(4, 20), mk(3, 10)];
        const fakeList = {
            querySelectorAll: () => items.slice(),
            insertBefore(node, ref) { const i = ref ? items.indexOf(ref) : items.length; items.splice(i, 0, node); },
        };
        assert.strictEqual(ctxT.insertTranscriptionByTime(fakeList, mk(9, 15)), true);
        assert.deepStrictEqual(items.map(i => i.dataset.transcriptionId), ['5', '4', '9', '3'], 'ozgun zaman sirasina yerlesmeli');
        assert(!/showPartialPreview|clearPartialPreview|scheduleAutoAnswer|tryAutoRephrase/.test(handler));
        const auto = part('            const autoAnswerCheckbox2 =', '        // Otomatik cevap akilli tetikleme');
        assert(/!data\.restored/.test(auto), 'geri alinan satir otomatik cevabi tetiklememeli');
    }

    // Y2: SRT ipuclari id sirasinda degil baslangic zamanina gore; numaralar siralamadan sonra.
    {
        const body = part("            } else if (format === 'srt') {", "                content = 'WHISPER");
        const inner = body.trim().replace(/^\}\s*/, '').replace(/\}\s*else\s*\{\s*$/, '}');
        const code = `(function () { let content = '', mime = '', exportedCount = 0, srtNotice = '';
            if (format === 'json') {} ${inner} return content; })()`;
        const ctxS = vm.createContext({format: 'srt', NL: '\n', showAlert() {},
            txs: [
                {id: 1, text: 'bir', start_seconds: 1, end_seconds: 2, timeline_id: 'T'},
                {id: 3, text: 'uc', start_seconds: 5, end_seconds: 6, timeline_id: 'T'},
                {id: 4, text: 'geri alinan', start_seconds: 3, end_seconds: 4, timeline_id: 'T'},
            ]});
        const out = vm.runInContext(code, ctxS);
        const blocks = out.trim().split('\n\n').map(b => b.split('\n'));
        assert.deepStrictEqual(blocks.map(b => b[0]), ['1', '2', '3']);
        assert.deepStrictEqual(blocks.map(b => b[2]), ['bir', 'geri alinan', 'uc'], 'SRT artan zamanda olmali');
    }

    // A5: "Söyledim" yalniz gecerli dil kodunu gonderir; durum yeniden cizimde korunur.
    {
        const bodies = [];
        const states = new Map();
        const ctx = vm.createContext({
            fetch: async (url, init) => { bodies.push(JSON.parse(init.body)); return {json: async () => ({success: true})}; },
            crypto: {randomUUID: () => 'c-1'}, window: {crypto: {}}, showAlert() {}, Date, JSON,
            _backendInstanceId: null, _conversationGeneration: null, _lastSaidConfirmation: null,
            optionScopeFor: () => '7',
            getOptionState: (scope, text) => states.get(scope + '|' + text) || null,
            updateOptionState: (scope, text, patch) => states.set(scope + '|' + text, {...(states.get(scope + '|' + text) || {}), ...patch}),
        });
        vm.runInContext(part('        function markAsSaid(', '        function escapeJsString('), ctx);
        const btn1 = {dataset: {}, disabled: false, textContent: 'Söyledim'};
        ctx.markAsSaid('Hola', 'Merhaba', btn1, 'ola', 'auto');
        await flush(); await flush();
        assert(!('lang' in bodies[0]), "'auto' dil alani gonderilmemeli");
        // Kart yeniden cizildi: yeni dugme ayni secenek icin ikinci istek atmaz.
        const btn2 = {dataset: {}, disabled: false, textContent: 'Söyledim'};
        ctx.markAsSaid('Hola', 'Merhaba', btn2, 'ola', 'ES');
        assert.strictEqual(bodies.length, 1, 'ayni secenek ikinci kez eklenmemeli');
        assert.strictEqual(btn2.dataset.saidState, 'done');
        ctx.markAsSaid('Adiós', '', {dataset: {}}, '', 'es');
        await flush();
        assert.strictEqual(bodies[1].lang, 'es');
    }

    // Okunus duzeltmesi: & ve " iceren okunus dugme argumanlarinda dogru degisir.
    {
        const cockpit = fs.readFileSync(path.join(__dirname, 'static/cockpit.js'), 'utf8');
        const a = cockpit.indexOf('function applyEditedPronunciation(');
        const b = cockpit.indexOf('async function savePronunciationOverride(', a);
        assert(a >= 0 && b > a);
        const ctx = vm.createContext({});
        vm.runInContext(cockpit.slice(a, b), ctx);
        const oldValue = 'rok & "rol"', newValue = 'rok en "rol" \'x\'';
        // Tarayici getAttribute ile HTML-cozulmus degeri verir.
        const attr = {v: "copyResponseText('rok & \"rol\"')"};
        const btn = {getAttribute: () => attr.v, setAttribute: (k, v) => { attr.v = v; }};
        const display = {classList: {contains: () => false}, textContent: oldValue};
        const container = {querySelector: sel => (sel.includes('pronunciation') ? display : null),
            querySelectorAll: () => [btn]};
        ctx.applyEditedPronunciation(container, oldValue, newValue);
        assert.strictEqual(display.textContent, newValue);
        assert.strictEqual(attr.v, "copyResponseText('rok en \"rol\" \\'x\\'')", '& ve " iceren argumanlar guncellenmeli');
    }

    console.log('Ana akis duzeltme testleri gecti');
})().catch(error => { console.error(error); process.exit(1); });
