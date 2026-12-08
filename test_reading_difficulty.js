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
// Orta uzunlukta cumle.
assert.strictEqual(level('sumimasen / mou içido / itte kudasai'), 'medium');
// Uzun cumle ya da zor kumeler: zor.
assert.strictEqual(level('vatashi va / ashita no asa / tokyo eki de / tomodachi to / aimas'), 'hard');
assert.strictEqual(level('zdrastvuyte / spasiba bolşoye / ya ne ponimayu'), 'hard', '3+ unsuz kumeleri');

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
