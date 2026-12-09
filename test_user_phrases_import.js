'use strict';

// Kullanici kaliplari ice aktarma dogrulamasi (static/quick-phrases.js), ag/DOM yok.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const storage = new Map();
const alerts = [];
const ctx = vm.createContext({
    whisperStorage: {
        getItem: key => (storage.has(key) ? storage.get(key) : null),
        setItem: (key, value) => { storage.set(key, String(value)); return true; },
    },
    document: {getElementById: () => null},
    showAlert: (message, type) => alerts.push({message, type}),
    escapeHtml: String, escapeJsString: String, console,
});
vm.runInContext(fs.readFileSync('static/quick-phrases.js', 'utf8'), ctx);

const file = (text, size = Buffer.byteLength(text)) => ({files: [{size, text: async () => text}], value: 'x'});
const stored = () => JSON.parse(storage.get('userQuickPhrasesV1') || '{}');
const entry = (t, extra = {}) => ({tr: 'Merhaba', t, o: 'okunus', ...extra});

(async () => {
    // Bicim ve tip dogrulamasi.
    assert.throws(() => ctx.sanitizeUserPhrases([]), /biçimi/);
    assert.throws(() => ctx.sanitizeUserPhrases(null), /biçimi/);
    const mixed = ctx.sanitizeUserPhrases({
        ja: [entry('こんにちは'), {tr: 1, t: 'x', o: ''}, entry(''), entry('a'.repeat(501)), null, 'metin'],
        en: 'dizi degil', JAPANESE: [entry('x')],
    });
    assert.deepStrictEqual(Object.keys(mixed.phrases), ['ja']);
    assert.strictEqual(mixed.phrases.ja.length, 1);
    assert.strictEqual(mixed.skipped, 7);

    // __proto__ ve prototip kirliligi.
    const proto = ctx.sanitizeUserPhrases(JSON.parse('{"__proto__": [{"tr":"a","t":"b","o":"c"}], "constructor": [], "en": []}'));
    assert.deepStrictEqual(Object.keys(proto.phrases), []);
    assert.strictEqual(({}).t, undefined, 'Object.prototype kirlenmemeli');

    // Bozuk JSON: depo degismez, hata gosterilir.
    storage.set('userQuickPhrasesV1', JSON.stringify({en: [entry('Hello')]}));
    await ctx.importUserPhrases(file('{bozuk'));
    assert.strictEqual(alerts.pop().type, 'error');
    assert.deepStrictEqual(stored(), {en: [entry('Hello')]});

    // Boyut siniri.
    await ctx.importUserPhrases(file('{}', 300 * 1024));
    assert.match(alerts.pop().message, /büyük/);

    // Birlestirme: tekrar elenir, dil basina 30 sinir asilmaz ve bildirilir.
    const many = Array.from({length: 35}, (_, i) => entry('Phrase ' + i));
    await ctx.importUserPhrases(file(JSON.stringify({en: [entry('Hello'), entry('Hello'), ...many], de: [entry('Hallo')]})));
    const result = stored();
    assert.strictEqual(result.en.length, 30, 'dil basina 30 sinir');
    assert.strictEqual(result.en.filter(p => p.t === 'Hello').length, 1, 'tekrar elenmeli');
    assert.deepStrictEqual(result.de, [entry('Hallo')]);
    const notice = alerts.pop();
    assert.strictEqual(notice.type, 'warning');
    assert.match(notice.message, /30 kalıp içe aktarıldı/);
    assert.match(notice.message, /6 kalıp/);

    // Silme dil + cumle ile yapilir.
    ctx.removeUserPhrase('de', 'Hallo');
    assert.strictEqual(stored().de, undefined);
    ctx.removeUserPhrase('__proto__', 'Hello');
    assert.strictEqual(stored().en.length, 30);

    console.log('Kalip ice aktarma testleri gecti');
})().catch(error => { console.error(error); process.exit(1); });
