'use strict';
/*
 * Y19: buyuk transkript listesi (10k satir) UI render/bellek sozlesmesi.
 *
 * Zincir uctan uca sinirli: backend deque(maxlen=1000) -> /api/transcriptions
 * snapshot'i <=1000 -> hydration son MAX_DOM_ITEMS=100 kaydi render eder ->
 * addTranscription her kayitta pruneTranscriptionList ile DOM'u 100'de tutar,
 * transcriptionTexts/seenTranscriptionIds kilitli adimda temizlenir ve
 * prunedTranscriptionId filigrani atilan satirin geri donmesini engeller.
 *
 * Bu test gercek addTranscription/insertTranscriptionById/pruneTranscriptionList/
 * hydrateTranscriptions fonksiyonlarini fake DOM ile surerek kilidi kurar:
 *   - 2000 canli kayit sonrasi DOM + yardimci yapilar sinirli kalmali
 *   - budanmis id tekrar gonderilirse sessizce yutulmali (dedup filigrani)
 *   - 10k kayitlik hydration addTranscription'i yalniz MAX_DOM_ITEMS kez
 *     cagirmali (acilista O(n^2) kasma engeli)
 */
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, 'templates/index.html'), 'utf8');
const MAX_DOM_ITEMS = 100;

function between(from, to) {
    const start = html.indexOf(from);
    const end = html.indexOf(to, start + from.length);
    assert(start >= 0 && end > start, `${from}: kaynak siniri bulunamadi`);
    return html.slice(start, end);
}

// --- Fake DOM ---------------------------------------------------------------
function makeEl(tag = 'div') {
    const el = {
        tagName: tag.toUpperCase(),
        children: [],
        dataset: {},
        _parent: null,
        className: '',
        innerHTML: '',
        textContent: '',
        style: {},
        classList: {
            _set: new Set(),
            add(...names) { names.forEach(n => this._set.add(n)); },
            contains(n) { return this._set.has(n); },
        },
        setAttribute(k, v) {
            if (k === 'data-transcription-id') this.dataset.transcriptionId = v;
        },
        removeAttribute() {},
        insertAdjacentHTML(_pos, _html) {},
        appendChild(child) {
            child._parent = el;
            el.children.push(child);
            return child;
        },
        insertBefore(child, ref) {
            child._parent = el;
            const i = el.children.indexOf(ref);
            el.children.splice(i < 0 ? el.children.length : i, 0, child);
            return child;
        },
        remove() {
            if (!el._parent) return;
            const i = el._parent.children.indexOf(el);
            if (i >= 0) el._parent.children.splice(i, 1);
            el._parent = null;
        },
        querySelector() { return null; },
        querySelectorAll(sel) {
            if (sel.includes('data-transcription-id')) {
                return el.children.filter(c => c.dataset && c.dataset.transcriptionId != null);
            }
            return [];
        },
    };
    Object.defineProperty(el, 'lastChild', {
        get: () => el.children[el.children.length - 1] || null,
    });
    return el;
}

const list = makeEl();
const totalCount = { textContent: '0' };
const documentStub = {
    getElementById(id) {
        if (id === 'transcriptionList') return list;
        if (id === 'totalCount') return totalCount;
        return null;
    },
    createElement: () => makeEl(),
};

const ctx = vm.createContext({
    document: documentStub,
    console,
    escapeHtml: (s) => String(s),
    escapeJsString: (s) => String(s),
    MAX_DOM_ITEMS,
    speakerDiarizationEnabled: false,
    speakers: {},
    speakerColors: {},
    updateSpeakersList() {},
    updateTranscriptTranslationStatus() {},
    translationSettings: { enabled: false },
    appendInlineTranslationToItem() {},
    renderSpeakerSummary() {},
});

vm.runInContext([
    'let transcriptionTexts = {};',
    'const seenTranscriptionIds = new Set();',
    'let prunedTranscriptionId = -1;',
    'let _clearedThroughId = -1;',
    'let _hydrationInFlight = null;',
    'let _hydrationGeneration = 0;',
    'let _backendInstanceId = null;',
    between('        function pruneTranscriptionList(', '        function insertTranscriptionById('),
    between('        function insertTranscriptionById(', '        function hydrateTranscriptions('),
    between('        function hydrateTranscriptions(', '        function renderPttTranscription('),
    between('        function addTranscription(', '        async function quickReset('),
].join('\n'), ctx);

// --- 1) 2000 canli kayit seli: DOM ve yardimci yapilar sinirli kalmali --------
for (let i = 1; i <= 2000; i++) {
    vm.runInContext('addTranscription', ctx)({
        id: i,
        text: `satir ${i}`,
        timestamp: '12:00:00',
        source: 'system',
        translation: i % 3 === 0 ? `ceviri ${i}` : undefined,
        translation_status: i % 3 === 0 ? undefined : 'pending',
    });
}
assert.strictEqual(list.children.length, MAX_DOM_ITEMS,
    'DOM 100 satirda sinirli kalmali');
assert.strictEqual(
    Object.keys(vm.runInContext('transcriptionTexts', ctx)).length,
    MAX_DOM_ITEMS, 'transcriptionTexts DOM ile kilitli adimda temizlenmeli');
assert.strictEqual(
    vm.runInContext('seenTranscriptionIds.size', ctx), MAX_DOM_ITEMS,
    'seenTranscriptionIds buyumesiz kalmali (budanan id silinir)');
assert.strictEqual(
    vm.runInContext('prunedTranscriptionId', ctx), 2000 - MAX_DOM_ITEMS,
    'budama filigrani en eski gorunur idnin bir altina isaret etmeli');
// Siralama: en yeni id en basta (azalan) — prune lastChild'dan (en eski) atar.
assert.strictEqual(list.children[0].dataset.transcriptionId, '2000');
assert.strictEqual(list.children.at(-1).dataset.transcriptionId, '1901');
console.log('PASS 2000 kayit sonrasi DOM=100, yardimci yapilar sinirli, sira dogru');

// --- 2) Budanmis id geri donemez (stale re-emit dedup) -----------------------
const beforeCount = list.children.length;
vm.runInContext('addTranscription', ctx)({ id: 5, text: 'hayalet', timestamp: 't', source: 'system' });
assert.strictEqual(list.children.length, beforeCount,
    'filigranin altindaki id tekrar eklenmemeli');
console.log('PASS budanmis id yeniden eklenmiyor (prunedTranscriptionId filigrani)');

// --- 3) 10k kayitlik hydration: yalniz son MAX_DOM_ITEMS render edilir -------
const calls = [];
vm.runInContext('addTranscription = undefined;', ctx); // gercek fonksiyonu degil sayaci kullan
const hydCtx = vm.createContext({
    document: documentStub,
    console,
    MAX_DOM_ITEMS,
    _hydrationInFlight: null,
    _hydrationGeneration: 0,
    _backendInstanceId: 'inst-1',
    // Guncel hydration konusmaci adlarinin istek anindaki goruntusunu alir.
    speakers: {},
    ownMicPendingIds: new Set(),
    showOwnMicResult() {},
    renderSpeakerSummary() {},
    addTranscription(record, restoring) { calls.push([record.id, restoring]); },
    fetch: async () => ({
        ok: true,
        json: async () => ({
            instance_id: 'inst-1',
            transcriptions: Array.from({ length: 10000 }, (_, i) => ({
                id: i + 1, text: `r${i}`, timestamp: 't', source: 'system',
            })),
        }),
    }),
});
vm.runInContext(
    between('        function hydrateTranscriptions(', '        function renderPttTranscription('),
    hydCtx);

(async () => {
    await hydCtx.hydrateTranscriptions();
    assert.strictEqual(calls.length, MAX_DOM_ITEMS,
        '10k kayitta addTranscription yalniz 100 kez cagrilmali');
    assert.strictEqual(calls[0][0], 9901, 'en eski gorunur kayit 9901 olmali');
    assert.strictEqual(calls.at(-1)[0], 10000, 'en yeni kayit 10000 olmali');
    assert(calls.every(([, restoring]) => restoring === true),
        'hydration kayitlari restoring=true ile eklenmeli (sayac iki kez artmasin)');
    console.log('PASS 10k hydration yalniz son 100 kaydi render etti');
    console.log('\ntum transcript-scale testleri gecti');
})().catch((err) => { console.error(err); process.exit(1); });
