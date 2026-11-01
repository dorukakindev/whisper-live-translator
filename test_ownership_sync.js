'use strict';

// Satir silme/guncelleme sahiplik senkronu: dropTranscriptOwnership temizleme
// ve budama sirasinda aktif istek kayitlarini da dusurur; duzeltme ayni yardimciyi
// kullanir (ceviri sahipligi dahil). Gec hata yantisi artik gorunmeyen satir
// adina alert basamaz.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

function loadLiveFlow(extra) {
    const removed = [];
    const fakeRect = () => ({top: 0, bottom: 0});
    const node9 = {dataset: {transcriptionId: '9'}, classList: {remove() {}}, remove() { removed.push('9'); },
        getBoundingClientRect: fakeRect,
        querySelector: () => ({textContent: '', remove() {}, append() {}, querySelectorAll: () => [], forEach: () => {}}),
        querySelectorAll: () => ({forEach: () => {}})};
    const node10 = {dataset: {transcriptionId: '10'}, classList: {remove() {}}, remove() { removed.push('10'); },
        getBoundingClientRect: fakeRect,
        querySelector: () => ({textContent: '', remove() {}, append() {}, querySelectorAll: () => [], forEach: () => {}}),
        querySelectorAll: () => ({forEach: () => {}})};
    const list = {
        innerHTML: '',
        children: [node9, node10],
        querySelectorAll: sel => sel === '[data-transcription-id]' ? [node9, node10] : [],
        querySelector: () => null,
        scrollTo() {}, getBoundingClientRect: () => ({top: 0, bottom: 0})
    };
    const ctx = vm.createContext(Object.assign({
        window: {},
        document: {
            getElementById: id => (id === 'transcriptionList' ? list
                : id === 'backToLive' ? {hidden: true} : null),
            querySelectorAll: sel => (sel === '[data-transcription-id]' ? [node9, node10] : []),
            createElement: () => ({type: '', className: '', textContent: '',
                setAttribute() {}, querySelector: () => null, append() {}})
        },
        transcriptionTexts: {'9': 'eski', '10': 'kalici'},
        seenTranscriptionIds: new Set(['9', '10']),
        _backendInstanceId: 'inst',
        _clearedThroughId: 0,
        _replyTargetId: null,
        _replyGeneration: 0,
        _replyTargetText: '',
        _hydrationGeneration: 0,
        EMPTY_STATE_HTML: '<div class="empty"></div>',
        addTranscription: () => {},
        showPartialPreview: () => {}, clearPartialPreview: () => {},
        appendInlineTranslationToItem: () => {},
        updateTranscriptTranslationStatus: () => {},
        applySpeakerIdentification: () => {},
        updateTranscriptFollow: () => {},
        updateStats: () => {},
        resetSpeakerSummary: () => {},
        speakers: {},
        renderSpeakerSummary: () => {},
        invalidateReplyCockpit: () => {},
        setCockpitValue: () => {},
        closeReadingMode: () => {},
        performance: {now: () => 0}, Date, Math, JSON, Object, String, Number,
        console, Set, Array, Boolean, AbortController, fetch, setTimeout, clearTimeout
    }, extra || {}));
    ctx.window._transcriptRevisions = {'9': 0, '10': 0};
    ctx.window._activeAnswerRequests = {'9': 'ans-9', '10': 'ans-10'};
    ctx.window._activeTranslateRequests = {'9': 'tr-9', '10': 'tr-10'};
    ctx.window._pendingAiRequests = {
        'ans-9': {id: '9', accumulated: ['x'], replyGeneration: 0},
        'tr-9': {id: '9', accumulated: [], replyGeneration: 0},
        'ans-10': {id: '10', accumulated: [], replyGeneration: 0}
    };
    const html = fs.readFileSync('templates/index.html', 'utf8');
    const helperStart = html.indexOf('        function clearTranscriptSpeakerView(');
    const helperEnd = html.indexOf('        function speakerBadge(', helperStart);
    vm.runInContext(html.slice(helperStart, helperEnd), ctx);
    vm.runInContext(fs.readFileSync('static/live-flow.js', 'utf8'), ctx);
    return {ctx, list, removed};
}

// 1) dropTranscriptOwnership: bir satirin tum istek sahipligi dusurulur,
//    diger satirlar etkilenmez.
{
    const {ctx} = loadLiveFlow();
    ctx.dropTranscriptOwnership('9');
    assert.strictEqual(ctx.window._activeAnswerRequests['9'], undefined);
    assert.strictEqual(ctx.window._activeTranslateRequests['9'], undefined);
    assert.strictEqual(ctx.window._transcriptRevisions['9'], undefined);
    assert.deepStrictEqual(Object.keys(ctx.window._pendingAiRequests), ['ans-10'],
        'yalniz satir 9\'a ait pending girdileri silindi');
    assert.strictEqual(ctx.window._activeAnswerRequests['10'], 'ans-10');
    assert.strictEqual(ctx.window._activeTranslateRequests['10'], 'tr-10');
    console.log('PASS test_drop_ownership_scoped');
}

// 2) applyTranscriptCorrection duzeltmede ceviri sahipligini de dusurur
//    (onceki kod yalniz _activeAnswerRequests'i siliyordu).
{
    const {ctx} = loadLiveFlow();
    ctx.applyTranscriptCorrection({id: 9, text: 'duzeltilmis', revision: 1,
        instance_id: 'inst', translation_status: 'pending'});
    assert.strictEqual(ctx.window._activeTranslateRequests['9'], undefined,
        'duzeltme ceviri sahipligini de sildi');
    assert.strictEqual(ctx.window._activeAnswerRequests['9'], undefined);
    assert.strictEqual(ctx.window._transcriptRevisions['9'], 1, 'yeni revision islendi');
    assert.strictEqual(ctx.transcriptionTexts['9'], 'duzeltilmis');
    assert.strictEqual(ctx.window._activeTranslateRequests['10'], 'tr-10');
    console.log('PASS test_correction_drops_translate_ownership');
}

// 3) transcriptions_cleared handler'inda dropTranscriptOwnership cagirilir
//    ve budama sitesi de sahipligi dusurur — kaynak baglantisi.
{
    const html = fs.readFileSync('templates/index.html', 'utf8');
    const clearStart = html.indexOf("socket.on('transcriptions_cleared'");
    const clearEnd = html.indexOf("socket.on(", clearStart + 20);
    const clearBody = html.slice(clearStart, clearEnd);
    assert.ok(clearBody.includes('dropTranscriptOwnership('),
        'transcriptions_cleared handler sahiplik dusurur');
    const pruneIdx = html.indexOf('oldest.remove();');
    const pruneBody = html.slice(pruneIdx - 900, pruneIdx + 40);
    assert.ok(pruneBody.includes('dropTranscriptOwnership('),
        'MAX_DOM_ITEMS budama sitesi sahiplik dusurur');
    console.log('PASS test_clear_and_prune_sites_wired');
}

// 4) Silinmis satirin gec gelen HATA yantisi artik sahip degil — alert basmaz.
//    stillOwner kosulunu bire bir yeniden uret: revision 0 === 0 ama sahiplik
//    kaydi dustu -> yutulur.
{
    const {ctx} = loadLiveFlow();
    ctx.dropTranscriptOwnership('9');
    const requestId = 'tr-9';
    const transcriptRevision = 0;  // istek atilirken rev 0 idi
    const stillOwner = transcriptRevision === ((ctx.window._transcriptRevisions || {})[9] || 0)
        && ((ctx.window._activeTranslateRequests || {})[9] === requestId);
    assert.strictEqual(stillOwner, false,
        'silinmis satirin gec hatasi sahipsiz — alert basamaz');
    console.log('PASS test_late_error_swallowed_after_drop');
}

console.log('OWNERSHIP-SYNC TUM TESTLER GECTI');
