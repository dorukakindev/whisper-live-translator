'use strict';

// Okunus zorluk puani: static/reading-mode.js icindeki saf fonksiyon vm'de sinanir.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const ctx = vm.createContext({
    document: {addEventListener() {}},
    escapeHtml: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
});
vm.runInContext(fs.readFileSync('static/reading-mode.js', 'utf8'), ctx);
const level = text => ctx.readingDifficulty(text)?.level;

// Kisa, akici okunuslar: kolay.
for (const text of ['hai', 'konniçiva', 'arigatoo gozaimas', 'grasyas', 'tenk yu', 'ni hao / şie şie']) {
    assert.strictEqual(level(text), 'easy', `kolay olmali: ${text}`);
}
// F3: uzunluk seviyeye girmez — normal uzunlukta (8–20 kelime) kolay cumle "Zor" degil.
for (const text of [
    'vatashi va / ashita no asa / tokyo eki de / tomodachi to / aimas',
    'ay vud layk tu ordır e kap ov kofi / pliz',
    'sumimasen / mou içido / itte kudasai',
    'kisyera reservar / una mesa para dos / personas',
]) {
    assert.notStrictEqual(level(text), 'hard', `uzun ama kolay cumle Zor olmamali: ${text}`);
}
// Ayni uzunlukta (6 kelime) kolay cumle zor kumeli cumleden daha dusuk seviye alir.
const order = {easy: 0, medium: 1, hard: 2};
const easySame = ctx.readingDifficulty('sumimasen / eki va doko des ka');
const hardSame = ctx.readingDifficulty('zdrastvuyte / spasiba bolşoye / ya ne ponimayu');
assert.strictEqual(easySame.words, hardSame.words);
assert(order[easySame.level] < order[hardSame.level], 'kolay cumle daha dusuk seviye almali');
assert.strictEqual(hardSame.level, 'hard', '3+ unsuz kumeleri');
assert.strictEqual(level('mojete pomoç mne / pojaluysta'), 'medium');
// Seviye uzunluga bagli degil: ayni cumlenin iki kati ayni seviyede kalir.
assert.strictEqual(level('tenk yu tenk yu tenk yu tenk yu tenk yu'), level('tenk yu'));

// F4: yan yana farkli unluler ayri hece; ayni unlunun tekrari (uzun unlu) tek hece.
assert.strictEqual(ctx.readingSyllables('aoi'), 3);
assert.strictEqual(ctx.readingSyllables('saat'), 1);
assert.strictEqual(ctx.readingSyllables('arigatoo'), 4);
assert.strictEqual(ctx.readingDifficulty('aoi').syllables, 3);
assert.strictEqual(ctx.readingDifficulty('saat').syllables, 1);

// Rozet: uzunluk yalniz aria-label/title'da "N hece" olarak kalir.
assert(ctx.readingDifficultyBadge('vatashi va / ashita no asa').includes('hece'));

// Ayrintilar ve sinir durumlari.
const detail = ctx.readingDifficulty('zdrastvuyte');
assert(detail.clusters >= 1, 'zdr kumesi sayilmali');
assert.strictEqual(ctx.readingDifficulty(''), null);
assert.strictEqual(ctx.readingDifficulty('  /  - '), null);
assert.strictEqual(ctx.readingDifficultyBadge(''), '');

// Rozet: aria-label tasir ve veri kacirilir.
const badge = ctx.readingDifficultyBadge('hai');
assert(badge.includes('data-level="easy"') && badge.includes('aria-label="Okuma zorluğu: Kolay'));
assert(!ctx.readingDifficultyBadge('<b>a</b>').includes('<b>'), 'okunus rozet HTML\'ine girmez');

console.log('Okunus zorluk testleri gecti');
