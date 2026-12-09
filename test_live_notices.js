'use strict';

// static/live-notices.js saf mantigi: suzulen satir siniri/kacis, dil kilidi
// onerisi, saglayici durumu ve suzulen sayaci. Sahte DOM ile vm'de.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

function el(tag = 'div') {
    const node = {
        tagName: tag.toUpperCase(), children: [], dataset: {}, hidden: false, innerHTML: '', textContent: '',
        attrs: {}, className: '', parent: null,
        setAttribute(k, v) { this.attrs[k] = String(v); },
        prepend(child) { child.parent = this; this.children.unshift(child); },
        remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); },
        querySelectorAll(sel) { return sel === '.transcription-filtered' ? this.children.filter(c => c.className === 'transcription-filtered') : []; },
    };
    return node;
}
const list = el(), alertBox = el(), langBox = el(), badge = el();
langBox.hidden = alertBox.hidden = badge.hidden = true;
const radios = {ja: {id: 'langJa', checked: false, dispatched: 0, dispatchEvent() { this.dispatched++; }}};
const inputLang = 'auto';
const ctx = vm.createContext({
    document: {
        createElement: el,
        getElementById: id => ({transcriptionList: list, translationProviderAlert: alertBox,
            langLockSuggestion: langBox, filterCountBadge: badge})[id] || null,
        querySelector: sel => {
            const m = sel.match(/value="(\w+)"/);
            if (m) return radios[m[1]] || null;
            if (sel.includes('label[for="langJa"]')) return {textContent: '🇯🇵 Japonca'};
            return null;
        },
        querySelectorAll: () => [],
    },
    CSS: {escape: String},
    Event: function Event(type) { this.type = type; },
    escapeHtml: v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    escapeJsString: v => String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'"),
    getCurrentInputLang: () => inputLang,
    setTimeout: () => 1, clearTimeout() {},
});
vm.runInContext(fs.readFileSync('static/live-notices.js', 'utf8'), ctx);

// Suzulen satirlar: en fazla 5, en yeni ustte, metin kacirilir, ayni id tekrar eklenmez.
for (let i = 0; i < 7; i++) ctx.showFilteredTranscript({filter_id: 'f' + i, text: 'Altyazı <b>' + i, reason: 'phrase'});
ctx.showFilteredTranscript({filter_id: 'f6', text: 'tekrar'});
assert.strictEqual(list.children.length, 5);
assert.strictEqual(list.children[0].dataset.filterId, 'f6');
assert(list.children[0].innerHTML.includes('süzüldü: Altyazı &lt;b&gt;6'));
assert(!list.children[0].innerHTML.includes('<b>'));
assert(list.children[0].innerHTML.includes("restoreFilteredTranscript('f6',this)"));
ctx.showFilteredTranscript({filter_id: '', text: 'x'});
assert.strictEqual(list.children.length, 5, 'kimliksiz olay yok sayilir');

// Dil kilidi: auto iken 4 ayni dil -> oneri; mic satirlari sayilmaz.
for (let i = 0; i < 3; i++) ctx.noteTranscriptLanguage({model_language: 'JA'});
ctx.noteTranscriptLanguage({model_language: 'JA', source: 'mic'});
assert.strictEqual(langBox.hidden, true, '3 final yetmez, mic sayilmaz');
ctx.noteTranscriptLanguage({model_language: 'JA'});
assert.strictEqual(langBox.hidden, false);
assert(langBox.innerHTML.includes('Japonca') && langBox.innerHTML.includes("acceptLanguageLock('ja')"));
ctx.acceptLanguageLock('ja');
assert.strictEqual(radios.ja.checked, true);
assert.strictEqual(radios.ja.dispatched, 1, 'mevcut change yolu tetiklenir');
assert.strictEqual(langBox.hidden, true);
// Reddedilince bu oturumda tekrar sorulmaz.
for (let i = 0; i < 4; i++) ctx.noteTranscriptLanguage({model_language: 'JA'});
assert.strictEqual(langBox.hidden, false);
ctx.dismissLanguageLock();
for (let i = 0; i < 8; i++) ctx.noteTranscriptLanguage({model_language: 'JA'});
assert.strictEqual(langBox.hidden, true);

// Saglayici durumu: kota/anahtar kalici, ok kaldirir, hiz siniri kisa bilgi.
ctx.renderTranslationProviderStatus({provider: 'deepl', state: 'quota_exceeded'});
assert.strictEqual(alertBox.hidden, false);
assert(alertBox.textContent.includes('DeepL kotası doldu'));
ctx.renderTranslationProviderStatus({provider: 'deepl', state: 'ok'});
assert.strictEqual(alertBox.hidden, true);
ctx.renderTranslationProviderStatus({provider: 'deepl', state: 'invalid_key'});
assert(alertBox.textContent.includes('DeepL anahtarı geçersiz'));
ctx.renderTranslationProviderStatus({provider: 'deepl', state: 'rate_limited', retry_in_s: 12});
assert(alertBox.textContent.includes('≈12 sn'));

// Suzulen sayaci: alan yoksa gizli, varsa toplam.
ctx.renderFilterCountBadge(undefined);
assert.strictEqual(badge.hidden, true);
ctx.renderFilterCountBadge({phrase: 3, repeat: 2, bad: 'x'});
assert.strictEqual(badge.hidden, false);
assert.strictEqual(badge.textContent, 'Süzülen: 5');

// Turkce kullanicinin kendi dili: kilit onerisi cikmaz.
ctx.noteTranscriptLanguage({model_language: 'fr'});  // seriyi sifirla
vm.runInContext('_langLockDismissed = false', ctx);
radios.tr = {id: 'langTr', checked: false, dispatchEvent() {}};  // radyo var; yine de onerilmemeli
for (let i = 0; i < 6; i++) ctx.noteTranscriptLanguage({model_language: 'TR'});
assert.strictEqual(langBox.hidden, true, 'tr icin dil kilidi onerisi cikmamali');

function hideBoxForTest() { ctx.hideLanguageLockSuggestion(); }
// A7: 'tr' seriyi sifirlamaz, yalniz yok sayilir: ja,tr,ja,ja,ja -> ja onerisi.
vm.runInContext("_langLockStreak = {lang: '', count: 0}", ctx);
hideBoxForTest();
for (const l of ['ja', 'tr', 'ja', 'ja']) ctx.noteTranscriptLanguage({model_language: l});
assert.strictEqual(langBox.hidden, true, 'ja uc kez: henuz oneri yok');
ctx.noteTranscriptLanguage({model_language: 'ja'});
assert.strictEqual(langBox.hidden, false, 'ja,tr,ja,ja,ja dizisinde ja onerisi cikmali');
assert.strictEqual(langBox.dataset.lang, 'ja');

// A6: kabul tutarli: radyo (tek uyari yolu) + "Karsi taraf" secicisi + cevap
// dili yalniz 'auto' iken; 'tr' hic uygulanmaz.
const store = new Map();
const quickSel = {value: '', options: [{value: 'ja'}, {value: 'en'}]};
const answerSel = {value: 'auto', options: [{value: 'auto'}, {value: 'ja'}, {value: 'en'}]};
const synced = [];
ctx.whisperStorage = {setItem: (k, v) => store.set(k, v), getItem: k => (store.has(k) ? store.get(k) : null)};
ctx.syncAutoTranslateTargetLang = v => { synced.push(v); answerSel.value = v; };
ctx.setOtherPartyLanguage = () => { throw new Error('ikinci uyari yolu kullanilmamali'); };
const baseGet = ctx.document.getElementById;
ctx.document.getElementById = id => (id === 'otherPartyLang' ? quickSel : id === 'aiTargetLang' ? answerSel : baseGet(id));
radios.ja.checked = false; radios.ja.dispatched = 0;
ctx.acceptLanguageLock('ja');
assert.strictEqual(radios.ja.dispatched, 1, 'giris dili radyo yolundan');
assert.strictEqual(quickSel.value, 'ja', 'karsi taraf secicisi tutarli');
assert.strictEqual(store.get('otherPartyLang'), 'ja');
assert.deepStrictEqual(synced, ['ja'], 'auto iken cevap dili de ja olur');
// Cevap dili bilincli secilmisse ezilmez.
radios.en = {id: 'langEn', checked: false, dispatched: 0, dispatchEvent() { this.dispatched++; }};
ctx.acceptLanguageLock('en');
assert.deepStrictEqual(synced, ['ja'], "'auto' degilken cevap dili degismez");
assert.strictEqual(quickSel.value, 'en');
// 'tr' korumasi her seyden once.
radios.tr.dispatched = 0; radios.tr.dispatchEvent = function () { this.dispatched++; };
ctx.acceptLanguageLock('tr');
assert.strictEqual(radios.tr.dispatched, 0);
assert.strictEqual(quickSel.value, 'en');
ctx.document.getElementById = baseGet;
delete ctx.setOtherPartyLanguage;

// AI yedegi: kota doldu ama ceviriler AI ile suruyor.
ctx.renderTranslationProviderStatus({provider: 'deepl', state: 'quota_exceeded', fallback: 'ai'});
assert.strictEqual(alertBox.hidden, false);
assert(alertBox.textContent.includes('AI çevirisine geçildi'), alertBox.textContent);
ctx.renderTranslationProviderStatus({provider: 'deepl', state: 'quota_exceeded', fallback: null});
assert(alertBox.textContent.includes('gelmeyecek'));

// Saglik paneli: /api/stats alanlari kacisli cizilir; olmayan alan satir uretmez.
const healthBody = el();
const getById = ctx.document.getElementById;
ctx.document.getElementById = id => (id === 'healthPanelBody' ? healthBody : getById(id));
ctx.renderHealthPanel({
    translation_provider: {provider: 'deepl', state: 'quota_exceeded', fallback: 'ai'},
    ai_endpoint: {stream: false, stream_retry_in_s: 120},
    hallucination_filter: {'<b>kural</b>': 2},
    performance: {early_cuts: 3, early_cut_enabled: true},
    ai_usage: {requests: 4, cache_hits: 1, reused: 2},
});
assert(healthBody.innerHTML.includes('Kota doldu · AI çevirisine geçildi'));
assert(healthBody.innerHTML.includes('Kapalı (≈2 dk'));
assert(healthBody.innerHTML.includes('&lt;b&gt;kural&lt;/b&gt;: 2'));
assert(healthBody.innerHTML.includes('3 (açık)'));
assert(healthBody.innerHTML.includes('4 ücretli · 3 ücretsiz'));
assert(!healthBody.innerHTML.includes('Son hata'), 'alan yoksa son hata satiri olmamali');
ctx.renderHealthPanel({last_error: {code: 'deepl_http_456', at: '2026-12-09T10:00:00+03:00'}});
assert(healthBody.innerHTML.includes('deepl_http_456'));

// Geri alma yanitlari: 404/400 kalici (satir kalkar); 409 ve 5xx/ag hatasi
// gecici (satir kalir, dugme yeniden acilir, neden gosterilir).
(async () => {
    const alerts = [];
    ctx.showAlert = (message, type) => alerts.push({message, type});
    const restore = async (status, body) => {
        ctx.showFilteredTranscript({filter_id: 'r' + status, text: 'metin ' + status});
        const row = list.children.find(c => c.dataset.filterId === 'r' + status);
        const button = {disabled: false, textContent: '↩ geri al', closest: () => row};
        ctx.fetch = async () => ({status, ok: status >= 200 && status < 300, json: async () => body});
        await ctx.restoreFilteredTranscript('r' + status, button);
        return {row, button, present: list.children.includes(row)};
    };
    let r = await restore(404, {success: false, error: 'Kayıt bulunamadı'});
    assert.strictEqual(r.present, false, '404 kalici: soluk satir kalkmali');
    r = await restore(400, {success: false});
    assert.strictEqual(r.present, false, '400 kalici: soluk satir kalkmali');
    r = await restore(503, {success: false, error: 'Sunucu meşgul'});
    assert.strictEqual(r.present, true, '503 gecici: satir kalmali');
    assert.strictEqual(r.button.disabled, false, '503 sonrasi dugme yeniden acilmali');
    r = await restore(409, {success: false, error: 'Yakalama durmuş'});
    assert.strictEqual(r.present, true, '409: satir kalmali');
    assert.strictEqual(r.button.disabled, false);
    assert(alerts.some(a => a.message.includes('Yakalama durmuş')), '409 nedeni gosterilmeli');
    r = await restore(200, {success: true});
    assert.strictEqual(r.present, false, 'basarida satir kalkar');
    // transcription_filter_resolved: ilgili satir kalkar.
    ctx.showFilteredTranscript({filter_id: 'z1', text: 'z'});
    ctx.document.querySelectorAll = sel => (sel.includes('transcription-filtered') ? list.children.filter(c => c.className === 'transcription-filtered') : []);
    ctx.resolveFilteredTranscript('z1');
    assert(!list.children.some(c => c.dataset.filterId === 'z1'));
    console.log('Canli bildirim testleri gecti');
})().catch(error => { console.error(error); process.exit(1); });
