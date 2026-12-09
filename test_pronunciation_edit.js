'use strict';

// "✎ düzelt" sozluk birlestirme mantigi ve secenek sayisi ayari (saf, vm'de).
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const cockpit = fs.readFileSync('static/cockpit.js', 'utf8');
const a = cockpit.indexOf('const PRONUNCIATION_EDIT_LIMITS');
const b = cockpit.indexOf('// Ekrandaki okunusu ve ayni kartin');
assert(a >= 0 && b > a);
const ctx = vm.createContext({});
vm.runInContext(cockpit.slice(a, b), ctx);
const merge = ctx.mergePronunciationOverride;

// Yeni kayit: target = yabanci cumle, pronunciation = duzeltme, dil korunur.
let r = merge([], 'Gracias, ¿y tú?', 'grasyas, i tu?', 'es');
assert.strictEqual(r.updated, false);
assert.deepStrictEqual(JSON.parse(JSON.stringify(r.entries)),
    [{source: 'Gracias, ¿y tú?', target: 'Gracias, ¿y tú?', pronunciation: 'grasyas, i tu?', lang: 'es'}]);
// | ve \ ham saklanir; editor kacisi renderGlossaryEditor'da yapilir.
r = merge(r.entries, 'Gracias ¿y tú', 'gra|syas \\ i tu', 'es');
assert.strictEqual(r.updated, true, 'noktalama/bosluk farki ayni kayit sayilir');
assert.strictEqual(r.entries.length, 1);
assert.strictEqual(r.entries[0].pronunciation, 'gra|syas \\ i tu');
// Farkli dil ayri kayit.
assert.strictEqual(merge(r.entries, 'Gracias, ¿y tú?', 'x', 'pt').entries.length, 2);

// Sinirlar: dolu sozluk, uzun cumle, bos okunus anlasilir hata verir.
const full = Array.from({length: 100}, (_, i) => ({source: 's' + i, target: 't' + i, pronunciation: '', lang: 'auto'}));
assert(/dolu/.test(merge(full, 'Hola', 'ola', 'es').error));
assert.strictEqual(merge(full, 't5', 'te', 'auto').updated, true, 'dolu sozlukte mevcut kayit guncellenebilir');
assert(/uzun/.test(merge([], 'x'.repeat(121), 'iks', 'es').error));
assert(merge([], 'Hola', '   ', 'es').error);
assert(merge([], '', 'ola', 'es').error);

// Secenek sayisi: yalniz '2' -> 2; diger her sey 4.
const utils = fs.readFileSync('static/html-utils.js', 'utf8');
const s = utils.indexOf('function answerOptionCount()');
const e = utils.indexOf('// "1–4" ipuclarini');
const store = new Map();
const uctx = vm.createContext({whisperStorage: {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v)}});
vm.runInContext(utils.slice(s, e), uctx);
assert.strictEqual(uctx.answerOptionCount(), 4);
store.set('answerOptionCount', '2');
assert.strictEqual(uctx.answerOptionCount(), 2);
store.set('answerOptionCount', '3');
assert.strictEqual(uctx.answerOptionCount(), 4);

console.log('Okunus duzeltme ve secenek sayisi testleri gecti');
