'use strict';

// Prova (okuma modu) saf mantik testi: sahte zamanlayici ve sahte TTS ile
// static/reading-mode.js vm'de calistirilir. Gercek ses/mikrofon kullanilmaz.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

function makeClassList() {
    const set = new Set();
    return {
        add: c => set.add(c), remove: c => set.delete(c), contains: c => set.has(c),
        toggle: (c, on) => { if (on === undefined ? !set.has(c) : on) set.add(c); else set.delete(c); },
    };
}

function setup({voices}) {
    let now = 0, nextId = 1;
    const timers = new Map();
    const spoken = [];
    const alerts = [];
    const groups = ['graSİas', 'por favor'].map(text => ({textContent: text, classList: makeClassList()}));
    const ov = {
        classList: makeClassList(),
        querySelectorAll: sel => (sel === '.reading-group' ? groups : []),
        querySelector: () => null,
    };
    ov.classList.add('visible');
    const ctx = vm.createContext({
        document: {
            addEventListener() {},
            body: {classList: makeClassList()},
            getElementById: id => (id === 'readingOverlay' ? ov : null),
            querySelector: () => null,
            querySelectorAll: () => [],
        },
        whisperStorage: {getItem: () => null, setItem() {}},
        escapeHtml: v => String(v),
        showAlert: (msg, type) => alerts.push({msg, type}),
        stopSpeech() {},
        _readingModeOpener: {isConnected: true, focus() {}},  // index.html'deki global
        // 'end' olayini hic gondermeyen ses motoru.
        speakText: (text, lang) => { spoken.push({text, lang}); return {addEventListener() {}}; },
        setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, {fn, at: now + ms}); return id; },
        clearTimeout: id => timers.delete(id),
    });
    ctx.window = {speechSynthesis: {getVoices: () => voices}};
    vm.runInContext(fs.readFileSync('static/reading-mode.js', 'utf8'), ctx);
    const advance = ms => {
        const until = now + ms;
        for (;;) {
            const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            timers.delete(due[0]);
            now = due[1].at;
            due[1].fn();
        }
        now = until;
    };
    return {ctx, timers, spoken, alerts, advance};
}

// 1) 'end' gelmese de tahmini sureyle sonraki gruba gecer; vurgu kucultulerek okunur.
{
    const t = setup({voices: [{lang: 'tr-TR'}]});
    t.ctx.readingRehearse();
    assert.strictEqual(t.spoken.length, 1);
    assert.strictEqual(t.spoken[0].text, 'grasias', 'buyuk vurgu harfi Turkce kurala gore kucultulur');
    assert.strictEqual(t.spoken[0].lang, 'tr');
    t.advance(20000);
    assert.strictEqual(t.spoken.length, 2, 'end olmadan ikinci gruba gecmeli');
    assert.strictEqual(t.spoken[1].text, 'por favor');
    t.advance(30000);
    assert.strictEqual(t.timers.size, 0, 'prova bitince zamanlayici kalmamali');
}

// 2) Prova surerken kapatma (Esc/durdur) zamanlayici birakmaz.
{
    const t = setup({voices: [{lang: 'tr-TR'}]});
    t.ctx.readingRehearse();
    assert(t.timers.size > 0);
    t.ctx.closeReadingMode();
    assert.strictEqual(t.timers.size, 0, 'kapanista zamanlayici kalmamali');
    t.advance(60000);
    assert.strictEqual(t.spoken.length, 1, 'kapandiktan sonra okuma surmemeli');
}

// 3) Turkce ses yoksa tek uyari, prova baslamaz.
{
    const t = setup({voices: [{lang: 'en-US'}]});
    t.ctx.readingRehearse();
    assert.strictEqual(t.alerts.length, 1);
    assert.strictEqual(t.spoken.length, 0);
    assert.strictEqual(t.timers.size, 0);
}

// 4) Ses listesi henuz bos (asenkron dolar): engelleme yok.
{
    const t = setup({voices: []});
    t.ctx.readingRehearse();
    assert.strictEqual(t.alerts.length, 0);
    assert.strictEqual(t.spoken.length, 1);
    t.ctx.stopReadingRehearsal();
    assert.strictEqual(t.timers.size, 0);
}

console.log('Prova testleri gecti');
