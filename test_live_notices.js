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

console.log('Canli bildirim testleri gecti');
