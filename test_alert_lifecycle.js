'use strict';

// Y12: alert/toast yasam dongusu — uzun oturumda DOM + timer birikimi.
// Sozlesmeler:
//   1) #alerts en fazla 3 dugum tutar; kapasite asiminda dusen alert'in
//      _removeTimer'i DA temizlenir (timer kopardigi dugumu tutmasin).
//   2) Ayni mesaj+tur 2sn icinde dedup olur — dugum sayisi artmaz.
//   3) #alerts olmayan sayfada showAlert patlamaz.
//   4) pruneTranscriptionList, #partialPreview'u budarken 6sn'lik
//      _partialHideTimer'i serbest birakir (clearPartialPreview cagrir).

const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const html = fs.readFileSync('templates/index.html', 'utf8');

function extract(startMark, endMark) {
    const s = html.indexOf(startMark);
    const e = html.indexOf(endMark, s);
    assert(s >= 0 && e > s, `blok bulunamadi: ${startMark}`);
    return html.slice(s, e);
}

function makeEl(id = '') {
    const el = {
        id, dataset: {}, className: '', innerHTML: '',
        classList: {contains: () => false},
        childNodes: [],
        children: [],
        _parent: null,
        get firstChild() { return el.children[0]; },
        get lastChild() { return el.children[el.children.length - 1]; },
        appendChild(c) { c._parent = el; el.children.push(c); },
        remove() {
            if (el._parent) {
                const i = el._parent.children.indexOf(el);
                if (i >= 0) el._parent.children.splice(i, 1);
                el._parent = null;
            }
        },
        querySelector: () => null,
        querySelectorAll: () => [],
    };
    return el;
}

function makeCtx() {
    const nodes = {};
    const timers = new Map();  // id -> fn (canli zamanlayicilar)
    let nextId = 0;
    const alertsBox = makeEl('alerts');
    nodes.alerts = alertsBox;
    const ctx = vm.createContext({
        document: {
            getElementById: id => nodes[id] || null,
            createElement: () => makeEl(),
        },
        escapeHtml: s => String(s),
        Date, console, String, Number, Math, Object, Array, Set,
        setTimeout: (fn) => { timers.set(++nextId, fn); return nextId; },
        clearTimeout: id => { timers.delete(id); },
        // pruneTranscriptionList dis baglamlari
        MAX_DOM_ITEMS: 3,
        seenTranscriptionIds: new Set(),
        transcriptionTexts: {},
        dropTranscriptOwnership: () => {},
        _replyTargetId: undefined,
        _replyTargetText: undefined,
        setCockpitValue: () => {},
        _partialHideTimer: null,
        prunedTranscriptionId: 0,
    });
    ctx._nodes = nodes;
    vm.runInContext(
        extract('        function clearPartialPreview()', '        // Uc ayri ekleme yolunun')
        + extract('        function pruneTranscriptionList(', '        function insertTranscriptionById')
        + extract('        function showAlert(', '    </script>'),
        ctx);
    return {ctx, nodes, timers, alertsBox};
}

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('PASS', name); };

// 1) Farkli mesaj seli: kutu 3'te sinirli; duste kalan dugumlerin timer'i silinir
t('alert kapasite siniri + dusen dugumun timer i temiz', () => {
    const {ctx, timers, alertsBox} = makeCtx();
    for (let i = 0; i < 10; i++) vm.runInContext(`showAlert('mesaj ${i}', 'info')`, ctx);
    assert.strictEqual(alertsBox.children.length, 3, 'alerts 3 ile sinirli olmali');
    // 10 alert olustu, 7'si dustu ve timer'i silindi -> canli 3 timer
    assert.strictEqual(timers.size, 3, 'dusen alertlerin timer i canli kalmadi');
});

// 2) Dedup seli: ayni sig tekrarlari dugum uretmez, sayac artar
t('dedup seli dugum biriktirmez', () => {
    const {ctx, alertsBox} = makeCtx();
    for (let i = 0; i < 50; i++) vm.runInContext(`showAlert('sel mesaji', 'error')`, ctx);
    assert.strictEqual(alertsBox.children.length, 1, 'sel tek dugumde dedup olmali');
    assert.strictEqual(alertsBox.children[0].dataset.alertCount, '50');
});

// 3) #alerts yoksa showAlert sessizce doner
t('alerts kutusu yoksa patlamaz', () => {
    const {ctx, nodes} = makeCtx();
    nodes.alerts = null;
    vm.runInContext(`showAlert('x', 'info')`, ctx);
});

// 4) Budama sirasinda partialPreview: saklama timer'i serbest + dugum kaldirilir
t('budama partialPreview i timer ile birlikte budar', () => {
    const {ctx, nodes, timers} = makeCtx();
    const list = makeEl('list');
    for (let i = 0; i < 3; i++) {
        const item = makeEl();
        item.dataset.transcriptionId = String(i + 1);
        list.appendChild(item);
    }
    const preview = makeEl('partialPreview');
    list.appendChild(preview);             // en eski oge = lastChild
    nodes.partialPreview = preview;        // clearPartialPreview getElementById ile bulur
    ctx._listArg = list;
    ctx._partialHideTimer = 42;            // onizlemenin canli saklama timer'i
    timers.set(42, () => {});
    vm.runInContext('pruneTranscriptionList(_listArg)', ctx);
    assert.strictEqual(ctx._partialHideTimer, null, 'saklama timer i serbest kalmali');
    assert(!timers.has(42), '42 id li timer temizlenmeli');
    assert(!list.children.includes(preview), 'preview kaldirilmis olmali');
    assert(list.children.length <= 3, 'liste MAX_DOM_ITEMS e inmeli');
});

console.log(`\n${passed} alert lifecycle testi gecti`);
