'use strict';

// Otomatik cevap tetikleme esigi ve "anlamadim" algilama: gercek index.html
// fonksiyonlari vm icinde, ag ve DOM olmadan sinanir.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync('templates/index.html', 'utf8');
const start = html.indexOf('        const _autoAnswerRequested = new Set();');
const end = html.indexOf('        function scheduleAutoAnswer(', start);
assert(start >= 0 && end > start, 'otomatik cevap blogu bulunamadi');

const rephrased = [];
// Sahte DOM: en yeni final satirin cevap butonu.
let newestButton = null;
const fakeDocument = {querySelector: () => newestButton};
const ctx = vm.createContext({
    window: {_activeAnswerRequests: {}},
    document: fakeDocument,
    Date,
    rephraseAnswer: (id, text) => rephrased.push({id, text}),
});
vm.runInContext(fs.readFileSync('static/not-understood.js', 'utf8'), ctx);
vm.runInContext(html.slice(start, end) + '\nthis.setLastSaid = v => { _lastSaidConfirmation = v; };', ctx);

// Tek kelimelik selam/tesekkur: 10+ dilde tetiklemeli.
const positives = [
    'Hola', 'Gracias', 'Hello', 'Thanks', 'Danke', 'Merci', 'Bonjour', 'Ciao', 'Grazie',
    'Obrigado', 'Olá', 'Спасибо', 'Привет', 'مرحبا', 'شكرا', '你好', '谢谢', '안녕',
    '감사합니다', 'こんにちは', 'ありがとう', 'Kiitos', 'Ďakujem', 'Salam', 'Γεια',
    'Merhaba', 'Hola.', 'Hello?',
];
for (const text of positives) {
    assert.strictEqual(ctx.shouldAutoAnswer(text), true, `tetiklemeli: ${text}`);
}

// Negatif: bos, tek harf, iki harfli Latin, yalniz noktalama/sayi.
const negatives = ['', '   ', 'a', 'A.', 'ok', 'Si', '...', '123', '—', '好', 'ي'];
for (const text of negatives) {
    assert.strictEqual(ctx.shouldAutoAnswer(text), false, `tetiklememeli: ${JSON.stringify(text)}`);
}
assert.strictEqual(ctx.shouldAutoAnswer('?'), true, 'soru isareti tek basina soru sayilir');

// "Anlamadim" kaliplari.
for (const text of ['What?', 'Sorry?', 'Come again?', '¿Qué?', '¿Cómo?', 'Wie bitte?', 'Quoi ?',
    'Что?', 'Повторите', 'え？', 'もう一度', '什么？', '再说一遍', '뭐라고요?', 'ماذا؟', 'Anlamadım', 'Ne?']) {
    assert.strictEqual(ctx.window.isNotUnderstoodPhrase(text), true, `anlamadi sayilmali: ${text}`);
}
for (const text of ['ne', 'え', 'What a nice day', 'I understand', 'Hola', '', 'Thank you very much indeed']) {
    assert.strictEqual(ctx.window.isNotUnderstoodPhrase(text), false, `anlamadi sayilmamali: ${text}`);
}

// Otomatik yeniden soyleyis: son onay yoksa / eskiyse tetiklenmez; satir basina tek istek.
assert.strictEqual(ctx.tryAutoRephrase(1, 'What?', {}), false, 'onay yokken tetiklenmez');
ctx.setLastSaid({text: 'Nice to meet you', at: Date.now() - 3 * 60 * 1000});
assert.strictEqual(ctx.tryAutoRephrase(2, 'What?', {}), false, '2 dakikadan eski onay tetiklemez');
ctx.setLastSaid({text: 'Nice to meet you', at: Date.now()});
assert.strictEqual(ctx.tryAutoRephrase(3, 'Hello there', {}), false, 'normal metin normal yoldan gider');
assert.strictEqual(ctx.tryAutoRephrase(4, 'Sorry?', {}), true);
assert.strictEqual(ctx.tryAutoRephrase(4, 'Sorry?', {}), true, 'ayni satir yine normal cevaba dusmez');
assert.deepStrictEqual(rephrased, [{id: 4, text: 'Nice to meet you'}], 'ayni satir icin tek istek');

// Onizleme satiri ve eski satir tetiklemez; en yeni final satir tetikler.
{
    ctx.setLastSaid({text: 'Good morning', at: Date.now()});
    const btn = row => ({closest: () => row});
    const partialRow = {classList: {contains: c => c === 'partial-preview'}, dataset: {}};
    const finalRow = {classList: {contains: () => false}, dataset: {}};
    const before = rephrased.length;
    assert.strictEqual(ctx.tryAutoRephrase(20, 'Sorry?', btn(partialRow)), false, 'onizleme satiri tetiklemez');
    const oldBtn = btn(finalRow), newBtn = btn(finalRow);
    newestButton = newBtn;
    assert.strictEqual(ctx.tryAutoRephrase(21, 'Sorry?', oldBtn), false, 'eski satir tetiklemez');
    assert.strictEqual(rephrased.length, before, 'istek gitmemeli');
    assert.strictEqual(ctx.tryAutoRephrase(22, 'Sorry?', newBtn), true, 'en yeni satir tetikler');
    assert.strictEqual(rephrased.length, before + 1);
    newestButton = null;
}

// Backend yeniden baslayinca id'ler 1'den baslar: istenmis kimlikler temizlenmeli.
{
    const resync = html.slice(html.indexOf('        async function resyncAfterReconnect('),
        html.indexOf('        function restoreRuntimeSettings('));
    const restarted = resync.slice(resync.indexOf('if (backendRestarted) {'), resync.indexOf('const history = hydrateTranscriptions();'));
    assert(restarted.includes('_autoAnswerRequested.clear()'), 'yeniden baslatmada _autoAnswerRequested temizlenmeli');
    // Davranis: ayni satir kimligi temizlikten sonra yeniden tetiklenebilir.
    ctx.setLastSaid({text: 'Hi', at: Date.now()});
    assert.strictEqual(ctx.tryAutoRephrase(7, 'Sorry?', {}), true);
    vm.runInContext('_autoAnswerRequested.clear()', ctx);
    assert.strictEqual(vm.runInContext('_autoAnswerRequested.has("7")', ctx), false);
}

console.log('Otomatik cevap tetikleme testleri gecti');
