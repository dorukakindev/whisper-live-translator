'use strict';

// Ortak "anlamadim" algilama (static/not-understood.js): saf fonksiyon, vm'de sinanir.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync('static/not-understood.js', 'utf8'), ctx);
const check = ctx.isNotUnderstoodPhrase;
assert.strictEqual(typeof check, 'function', 'globalThis.isNotUnderstoodPhrase tanimli olmali');

// Belirsiz kaliplar yalniz soru isaretiyle (? ？ ¿ ؟).
assert.strictEqual(check('Sorry.'), false);
assert.strictEqual(check('Sorry?'), true);
assert.strictEqual(check('Como?'), true);
assert.strictEqual(check('Como'), false);
assert.strictEqual(check('¿Qué'), true, 'ters soru isareti de sayilir');
assert.strictEqual(check('Comment ?'), true);
assert.strictEqual(check('Comment.'), false);
assert.strictEqual(check('Come.'), false);
assert.strictEqual(check('Ne'), false);
assert.strictEqual(check('え'), false);

// Acik cumleler isaretsiz de eslesir; 10+ dil.
const positives = [
    'No entiendo', "I don't understand", 'I didn’t get that.', 'Come again?', 'Wie bitte?',
    'Ich verstehe nicht.', 'Je ne comprends pas', 'Répétez', 'Non capisco', 'Não entendi',
    'Повторите', 'Не понимаю', 'Что?',
    'もう一度', 'え？', '何？', '再说一遍', '什么？', '뭐라고요?', '못 알아들었어요',
    'لم أفهم', 'ماذا؟', 'Anlamadım', 'Tekrar eder misin?', 'Ne?', 'Efendim?',
];
for (const text of positives) assert.strictEqual(check(text), true, `eslesmeli: ${text}`);

const negatives = [
    'What a nice day', 'What time is it?', 'I understand', 'Sorry for being late.',
    'Como estas?', 'Was ist das?', '', '   ', null, 'x'.repeat(61), 'Hola', 'Gracias',
];
for (const text of negatives) assert.strictEqual(check(text), false, `eslesmemeli: ${String(text).slice(0, 20)}`);

console.log('Anlamadim algilama testleri gecti');
