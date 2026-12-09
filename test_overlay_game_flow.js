'use strict';
// Overlay oyun akisi (Electron baslatmaz): kilitte kart kapatma/onaylama,
// 'Anlamadı' sonucunun sahiplik alanlarini doldurmamasi, eski yabanci istek,
// vurgu tercihi, oyun tusu haritasi ve backend yeniden baslayinca pencere.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const overlay = read('templates/overlay.html');
const main = read('main.js');
const between = (text, start, end) => {
    const a = text.indexOf(start);
    const z = text.indexOf(end, a + start.length);
    assert(a >= 0 && z > a, start);
    return text.slice(a, z);
};

(async () => {
    // 1) Kilitte ayni kisayol karti kapatir; Ctrl+Shift+6 acik karti onaylar.
    {
        const calls = [];
        const ctx = vm.createContext({
            cockpitCardData: null, pendingAnswerRequestId: null, gameKeysOn: false,
            Date, Number,
            hideCockpitCard() { calls.push('hide'); ctx.cockpitCardData = null; },
            showRepeatPhrase() { calls.push('repeat'); ctx.cockpitCardData = {key: 'repeat', t: 'x', tr: 'y', o: 'z', lang: 'ja'}; },
            openSaidPhrase(i) { calls.push('phrase' + i); ctx.cockpitCardData = {key: `phrase-${i}`, t: 'p', tr: 'q', o: 'r', lang: 'ja'}; return true; },
            zoomOption() {}, stepGroup() {}, requestAnswer() {}, setHudStatus() {}, updateOptionsHint() {},
            markSaid: (...args) => { calls.push(['said', args[0], args[4]]); args[5](); },
            document: {querySelector: sel => (sel.includes('card-said') && ctx.cockpitCardData ? {} : null)},
            currentOptions: [], zoomedIndex: null, optionLang: () => 'en', collapseSaidOptions() {},
        });
        vm.runInContext(between(overlay, '        // Kilitte tiklama/Esc yok', '        // Yeni acilan overlay'), ctx);
        vm.runInContext(between(overlay, '        // Acik kokpit karti', '        // ── Sik cumle seridi'), ctx);
        ctx.runOverlayCommand({type: 'repeat-phrase'});
        ctx.runOverlayCommand({type: 'repeat-phrase'});
        assert.deepStrictEqual(calls.splice(0), ['repeat', 'hide'], 'F1 ikinci basista karti kapatmadi');
        ctx.runOverlayCommand({type: 'said-phrase', index: 1});
        ctx.runOverlayCommand({type: 'said-phrase', index: 2});
        assert.deepStrictEqual(calls.splice(0), ['phrase1', 'phrase2'], 'Farkli cumle karti acilmadi');
        ctx.runOverlayCommand({type: 'said-phrase', index: 2});
        assert.deepStrictEqual(calls.splice(0), ['hide'], '9 ikinci basista karti kapatmadi');
        ctx.runOverlayCommand({type: 'said-phrase', index: 0});
        calls.splice(0);
        ctx.runOverlayCommand({type: 'said-zoomed'});
        assert.deepStrictEqual(JSON.parse(JSON.stringify(calls)), [['said', 'p', 'ja'], 'hide'],
            'Ctrl+Shift+6 acik karti onaylamadi');
    }

    // 2) Kendi 'Anlamadı' sonucu sahiplik doldurmaz; vurgu ve 409 davranisi.
    {
        const bodies = [];
        let nextStatus = 200;
        const area = {innerHTML: '', textContent: ''};
        const ctx = vm.createContext({
            window: {}, AbortController, setTimeout, clearTimeout, console,
            document: {getElementById: id => (id === 'answerArea' ? area : null),
                body: {classList: {remove() {}, toggle() {}}}},
            whisperStorage: {getItem: k => ({stressMarks: 'true'})[k] || null, setItem() {}},
            lastTranscriptId: 1, lastTranscriptText: 'Hello', lastTranscriptRevision: 0, backendInstanceId: 'i',
            lastTranscriptLang: 'en', answerRequestSeq: 0, pendingAnswerRequestId: null, currentOptions: [],
            zoomedIndex: null, groupIndex: 0, currentAnswerLang: '', foreignFinalFor: null,
            foreignRefreshArmed: false, ownFinalFor: null,
            setHudStatus() {}, updateOptionsHint() {}, flashOptionsHint() {}, applyZoom() {}, renderOptions() {},
            fetch: (url, init) => {
                bodies.push(JSON.parse(init.body));
                const status = nextStatus;
                return Promise.resolve({status, json: async () => (status === 200
                    ? {success: true, options: [{translation: 'a'}]} : {success: false, error: 'x'})});
            },
        });
        vm.runInContext(between(overlay, '        function getTargetLang()', '        // Sade TTS'), ctx);
        vm.runInContext(between(overlay, '        const RESPONSE_LENGTHS', '        async function hydrateLatestTranscript()'), ctx);
        const settle = () => new Promise(r => setTimeout(r, 0));
        ctx.requestAnswer('original line');
        await settle();
        assert.strictEqual(bodies[0].stress_marks, true, 'Cevap istegi stress_marks gondermedi');
        assert.strictEqual(ctx.ownFinalFor, null, 'Anlamadı sonucu satirin cevabi sayildi');
        ctx.requestAnswer();
        await settle();
        assert.strictEqual(bodies[1].refresh, undefined, 'Anlamadı sonrasi normal istek refresh ile gitti');
        assert.strictEqual(ctx.ownFinalFor, '1');
        ctx.ownFinalFor = null;
        nextStatus = 409;
        ctx.requestAnswer(undefined, true);
        await settle();
        assert(area.innerHTML.includes('bekleniyor'), '409 ana pencere sonucu beklemedi');
        assert.strictEqual(ctx.pendingAnswerRequestId, null);
        assert.strictEqual(ctx.ownFinalFor, null);
    }

    // 3) Yabanci sonuclar: rephrase sahiplenmez; eski istegin sonucu kabul edilmez.
    {
        const handlers = {};
        const renders = [];
        const ctx = vm.createContext({
            socket: {on: (name, fn) => { handlers[name] = fn; }},
            acceptForeignOptions: () => true, lastTranscriptId: 5, currentOptions: [], currentAnswerLang: 'en',
            foreignSeenIds: [], foreignDoneIds: new Set(), foreignRequestId: null, foreignFinalFor: null,
            foreignRefreshArmed: false, pendingAnswerRequestId: null,
            renderOptions: (...a) => renders.push(a), optionKey: o => o.translation, resolveLang: () => 'en',
            getTargetLang: () => 'auto',
        });
        vm.runInContext(between(overlay, '            function isStaleForeign(', "            socket.on('capture_stopped'"), ctx);
        handlers.ai_options_final({request_id: 'r1', transcript_id: 5, options: [{translation: 'x'}], rephrase: true});
        assert.strictEqual(ctx.foreignFinalFor, null, 'Yabanci Anlamadı sonucu sahiplenildi');
        handlers.ai_options_partial({request_id: 'a', transcript_id: 5, options: [{translation: 'old'}]});
        handlers.ai_options_partial({request_id: 'b', transcript_id: 5, options: [{translation: 'new'}]});
        handlers.ai_options_final({request_id: 'a', transcript_id: 5, options: [{translation: 'old'}]});
        assert.deepStrictEqual(JSON.stringify(ctx.currentOptions.map(o => o.translation)), '["new"]', 'Eski yabanci istek sonucu kabul edildi');
        handlers.ai_options_final({request_id: 'b', transcript_id: 5, options: [{translation: 'new2'}], partial_result: true});
        assert.strictEqual(ctx.foreignFinalFor, '5');
        assert.strictEqual(renders[renders.length - 1][1], true, 'Eksik liste isareti iletilmedi');
    }

    // 4) Oyun tusu haritasi tek kaynakta: 0-9 bir kez, F1 ayri; overlay her komutu isler.
    {
        const ctx = vm.createContext({});
        vm.runInContext(between(main, 'const REPEAT_PHRASE_ACCELERATOR', 'const OVERLAY_COMMAND_TTL_MS')
            + between(main, 'const OVERLAY_GAME_KEYS', 'let overlayGameKeysEnabled')
            + ';this.keys = OVERLAY_GAME_KEYS; this.f1 = REPEAT_PHRASE_ACCELERATOR;', ctx);
        const accels = ctx.keys.map(k => k[0]);
        assert.deepStrictEqual(JSON.stringify([...accels].sort()), JSON.stringify(
            [...Array(10).keys()].map(n => `CommandOrControl+Shift+${n}`).sort()), 'Oyun tuslari 0-9 degil');
        assert.strictEqual(ctx.f1, 'CommandOrControl+Shift+F1');
        assert(!accels.includes(ctx.f1));
        const types = new Set(ctx.keys.map(k => k[1].type).concat('repeat-phrase', 'game-keys'));
        const runner = between(overlay, '        function runOverlayCommand(', '        // Yeni acilan overlay');
        for (const type of types) assert(runner.includes(`command.type === '${type}'`), `overlay ${type} komutunu islemiyor`);
    }

    // 5) Backend yeniden baslayinca gizli ana pencere one firlamaz.
    {
        const calls = [];
        const win = {isDestroyed: () => false, loadURL: () => calls.push('load'), show: () => calls.push('show')};
        const ctx = vm.createContext({mainWindow: win, PORT: 5000, mainWindowShownOnce: false, showMainWhenReady: false});
        vm.runInContext(between(main, 'function reloadMainWindowAfterReady()', 'function checkServerReady('), ctx);
        ctx.reloadMainWindowAfterReady();
        assert.deepStrictEqual(calls.splice(0), ['load', 'show'], 'Ilk acilista pencere gosterilmedi');
        ctx.mainWindowShownOnce = true;
        ctx.reloadMainWindowAfterReady();
        assert.deepStrictEqual(calls.splice(0), ['load'], 'Yeniden baslatmada gizli pencere gosterildi');
    }

    // 6) Geri alinan eski satir (latest: false) karti ve suren istegi silmez.
    {
        const handlers = {};
        const rendered = [];
        const autos = [];
        const ctx = vm.createContext({
            socket: {on: (name, fn) => { handlers[name] = fn; }},
            overlayHydrationGeneration: 0, lastTranscriptLang: 'en', lastTranscriptId: 9,
            currentOptions: [{translation: 'keep'}], pendingAnswerRequestId: 'ov-1-9',
            renderTranscript: d => { rendered.push(d.id); ctx.lastTranscriptId = d.id; ctx.currentOptions = []; ctx.pendingAnswerRequestId = null; },
            scheduleOverlayAutoAnswer: d => autos.push(d.id), getTargetLang: () => 'en', loadSaidPhrases() {},
        });
        vm.runInContext(between(overlay, '            function handleIncomingTranscript(', "            socket.on('transcription_corrected'"), ctx);
        handlers.transcription_restored({id: 4, text: 'old', latest: false});
        assert.strictEqual(ctx.lastTranscriptId, 9, 'Eski geri alinan satir son satir oldu');
        assert.strictEqual(ctx.currentOptions.length, 1, 'Eski geri alinan satir secenekleri sildi');
        assert.strictEqual(ctx.pendingAnswerRequestId, 'ov-1-9', 'Eski geri alinan satir suren istegi sildi');
        assert.strictEqual(rendered.length + autos.length, 0);
        handlers.transcription_restored({id: 10, text: 'new', latest: true});
        assert.strictEqual(ctx.lastTranscriptId, 10);
        assert.deepStrictEqual(autos, [10], 'En son geri alinan satir otomatik cevabi tetiklemedi');
    }

    // 7) Ana surec cevirisi: tablo yokken Turkce, 'en' tabloyla Ingilizce, gecersiz yok sayilir.
    {
        const ctx = vm.createContext({});
        vm.runInContext(between(main, '// Ana surec metinleri', 'let mainWindow;')
            + between(main, 'function trayMenuTemplate(', 'function rebuildTrayMenu('), ctx);
        const state = {overlayOpen: false, overlayLocked: false, overlayLockShortcut: true, overlayShortcut: true,
            repeatPhraseShortcut: true, repeatAccelerator: 'F1', gameKeysEnabled: true,
            gameKeysFailed: ['CommandOrControl+Shift+7'], globalPttEnabled: false, pttAccelerator: 'P'};
        const labels = () => ctx.trayMenuTemplate(state, {}, ctx.L).map(i => i.label).filter(Boolean);
        assert(labels().includes('Anlamadım / tekrar eder misin (F1)'), 'Tablo yokken Turkce degil');
        assert(labels().includes('Alınamayan oyun tuşları: Ctrl+Shift+7'));
        vm.runInContext('this.setStrings = v => { uiStrings = v; };', ctx);
        const use = table => { const clean = ctx.sanitizeUiLanguageTable(table); if (clean) ctx.setStrings(clean.strings); return Boolean(clean); };
        assert(use({language: 'en', strings: {'Anlamadım / tekrar eder misin ({0})': "Didn't get it / say again ({0})", 'Alınamayan oyun tuşları: {0}': 'Keys not taken: {0}'}}));
        assert(labels().includes("Didn't get it / say again (F1)"), 'Ingilizce tablo uygulanmadi');
        assert(labels().includes('Keys not taken: Ctrl+Shift+7'));
        assert.strictEqual(ctx.L('Port {0} x {1}', 5000, 200), 'Port 5000 x 200');
        assert(!use({language: 'de', strings: {}}), 'Desteklenmeyen dil kabul edildi');
        assert(!use({language: 'en', strings: ['x']}), 'Dizi tablo kabul edildi');
        assert(!use({language: 'en', strings: {a: 5}}), 'String olmayan deger kabul edildi');
        assert(!use({language: 'en', strings: {a: 'x'.repeat(301)}}), 'Asiri uzun deger kabul edildi');
        const many = {}; for (let i = 0; i < 101; i++) many['k' + i] = 'v';
        assert(!use({language: 'en', strings: many}), '100+ kayit kabul edildi');
        assert(labels().includes("Didn't get it / say again (F1)"), 'Gecersiz tablo onceki ceviriyi bozdu');
        assert(use(JSON.parse('{"language":"en","strings":{"__proto__":"x"}}')));
        assert.strictEqual(ctx.L('toString'), 'toString', 'Prototip anahtari ceviri sanildi');
        assert(use({language: 'tr', strings: {'Open': 'Ac'}}));
        assert(labels().includes('Anlamadım / tekrar eder misin (F1)'), 'Turkceye donulmedi');
    }

    // 8) Kendi sonucu varken 0 iki basis ister; 5 son grupta basa sarar.
    {
        let asked = 0;
        const ctx = vm.createContext({
            Date, pendingAnswerRequestId: null, ownFinalFor: '3', lastTranscriptId: 3, ownRefreshArmedAt: 0,
            setHudStatus() {}, flashOptionsHint() {}, requestAnswer: () => { asked += 1; },
        });
        vm.runInContext(between(overlay, '        function requestAnswerFromKey(', '        // Kilitte tiklama/Esc yok'), ctx);
        vm.runInContext('ownRefreshArmedAt = 0;', ctx);
        ctx.requestAnswerFromKey();
        assert.strictEqual(asked, 0, 'Kendi sonucu varken 0 hemen ucretli istek atti');
        ctx.requestAnswerFromKey();
        assert.strictEqual(asked, 1, 'Ikinci basis istek atmadi');
        const g = vm.createContext({groupIndex: 2, okunusGroups: () => ['a', 'b', 'c'], activeGroupedOkunus: () => 'a/b/c',
            refreshGroupedOkunus() {}});
        vm.runInContext(between(overlay, '        // wrap: oyun tusu', '        // 1-4: secenegi buyut'), g);
        g.stepGroup(1, true);
        assert.strictEqual(g.groupIndex, 0, 'Ctrl+Shift+5 son grupta basa sarmadi');
        g.groupIndex = 2;
        g.stepGroup(1);
        assert.strictEqual(g.groupIndex, 2, 'Bosluk/→ basa sarmamali');
    }

    // 9) Yabanci sonuc satir surumu tutmazsa alinmaz; alan yoksa eski davranis.
    {
        const ctx = vm.createContext({pendingAnswerRequestId: null, lastTranscriptId: 7, lastTranscriptRevision: 1, ownFinalFor: null});
        vm.runInContext(between(overlay, '            function acceptForeignOptions(', '            // Ayni satira birden cok'), ctx);
        assert.strictEqual(ctx.acceptForeignOptions({request_id: 'm', transcript_id: 7, transcript_revision: 0}), false);
        assert.strictEqual(ctx.acceptForeignOptions({request_id: 'm', transcript_id: 7, transcript_revision: 1}), true);
        assert.strictEqual(ctx.acceptForeignOptions({request_id: 'm', transcript_id: 7}), true);
    }

    // 10) Taslak kartindan 'Anlamadı' transcript_id gondermez; kilitte hata isaret satirinda.
    {
        const bodies = [];
        const notices = [];
        const area = {innerHTML: '', textContent: ''};
        const ctx = vm.createContext({
            window: {}, AbortController, setTimeout, clearTimeout, console,
            document: {getElementById: id => (id === 'answerArea' ? area : null),
                body: {classList: {remove() {}, toggle() {}}}},
            whisperStorage: {getItem: () => null, setItem() {}},
            lastTranscriptId: 1, lastTranscriptText: 'Hello', lastTranscriptRevision: 0, backendInstanceId: 'i',
            lastTranscriptLang: 'en', answerRequestSeq: 0, pendingAnswerRequestId: null, currentOptions: [],
            zoomedIndex: null, groupIndex: 0, currentAnswerLang: '', foreignFinalFor: null,
            foreignRefreshArmed: false, ownFinalFor: null,
            setHudStatus() {}, updateOptionsHint() {}, flashOptionsHint: m => notices.push(m), applyZoom() {}, renderOptions() {}, escapeHtml: String,
            fetch: (url, init) => { bodies.push(JSON.parse(init.body));
                return Promise.resolve({status: 400, json: async () => ({success: false, error: 'Anahtar yok'})}); },
        });
        vm.runInContext(between(overlay, '        function getTargetLang()', '        // Sade TTS'), ctx);
        vm.runInContext(between(overlay, '        const RESPONSE_LENGTHS', '        async function hydrateLatestTranscript()'), ctx);
        ctx.requestAnswer('Hola amigo', false, true);
        await new Promise(r => setTimeout(r, 0));
        assert.strictEqual(bodies[0].transcript_id, undefined, 'Taslak Anlamadı transcript_id gonderdi');
        assert.strictEqual(bodies[0].rephrase_of, 'Hola amigo');
        assert.deepStrictEqual(notices, ['Anahtar yok'], 'Hata kilitte gorunen isaret satirina gitmedi');
    }

    // 11) Ikinci kopya hazirlik sirasinda acildiysa pencere hazir olunca gosterilir.
    {
        const calls = [];
        const win = {isDestroyed: () => false, loadURL: () => calls.push('load'), show: () => calls.push('show')};
        const ctx = vm.createContext({mainWindow: win, PORT: 5000, mainWindowShownOnce: true, showMainWhenReady: true});
        vm.runInContext(between(main, 'function reloadMainWindowAfterReady()', 'function checkServerReady('), ctx);
        ctx.reloadMainWindowAfterReady();
        ctx.reloadMainWindowAfterReady();
        assert.deepStrictEqual(calls, ['load', 'show', 'load'], 'Bekleyen gosterim bir kez yapilmadi');
    }

    console.log('Overlay oyun akisi testleri gecti');
})().catch(err => { console.error(err); process.exit(1); });
