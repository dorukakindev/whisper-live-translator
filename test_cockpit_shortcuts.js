'use strict';

// Kokpit klavye kisayollari (G6/G7): yazi kutusunda Esc paneli kapatmaz;
// ayar paneli acikken 1-4 okuma modunu acmaz. Gercek cockpit.js bolumu vm'de.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const cockpit = fs.readFileSync('static/cockpit.js', 'utf8');
const a = cockpit.indexOf('// Kisayol korumalari');
const b = cockpit.indexOf('// --- "Bugün söylediklerin"');
assert(a >= 0 && b > a, 'kisayol bolumu bulunamadi');

function setup() {
    const listeners = [];
    const bodyClasses = new Set();
    const state = {toggles: 0, selected: [], clicks: 0, dialogs: [], readingVisible: false};
    const readButton = {click: () => { state.clicks++; }};
    const document = {
        activeElement: {tagName: 'BODY'},
        body: {classList: {contains: c => bodyClasses.has(c)}},
        addEventListener: (type, fn) => { if (type === 'keydown') listeners.push(fn); },
        getElementById: id => (id === 'readingOverlay'
            ? {classList: {contains: c => c === 'visible' && state.readingVisible}} : null),
        querySelector: () => null,
        querySelectorAll: sel => (sel.includes('.reply-read-button') ? [readButton, readButton]
            : sel.includes('aria-modal') ? state.dialogs : []),
    };
    const ctx = vm.createContext({
        document,
        answerOptionCount: () => 4,
        selectCockpitOption: i => state.selected.push(i),
        toggleControlPanel: () => { state.toggles++; bodyClasses.add('controls-collapsed'); },
    });
    vm.runInContext(cockpit.slice(a, b), ctx);
    const press = key => {
        const event = {key, ctrlKey: false, altKey: false, metaKey: false, repeat: false,
            defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }};
        listeners.forEach(fn => fn(event));
        return event;
    };
    return {document, bodyClasses, state, press};
}

// G6: yazi kutusu odaktayken Esc ayar panelini kapatmaz.
{
    const t = setup();  // panel acik: controls-collapsed yok
    t.document.activeElement = {tagName: 'INPUT'};
    t.press('Escape');
    assert.strictEqual(t.state.toggles, 0, 'input odagindayken Esc paneli kapatmamali');
    t.document.activeElement = {tagName: 'DIV', isContentEditable: true};
    t.press('Escape');
    assert.strictEqual(t.state.toggles, 0);
    // Baska bir acilir pencere acikken de kapatmaz.
    t.document.activeElement = {tagName: 'BODY'};
    t.state.dialogs = [{id: 'someDialog', hidden: false, classList: {contains: () => false}}];
    t.press('Escape');
    assert.strictEqual(t.state.toggles, 0, 'acik pencere varken Esc paneli kapatmamali');
    // Okuma modu acikken Esc okuma moduna aittir.
    t.state.dialogs = [];
    t.state.readingVisible = true;
    t.press('Escape');
    assert.strictEqual(t.state.toggles, 0);
    // Normal durumda Esc paneli kapatir.
    t.state.readingVisible = false;
    t.press('Escape');
    assert.strictEqual(t.state.toggles, 1, 'bos odakta Esc paneli kapatmali');
}

// G7: ayar paneli acikken 1-4 okuma modunu acmaz; kapaliyken acar.
{
    const t = setup();
    t.press('1');
    assert.strictEqual(t.state.clicks, 0, 'panel acikken 1 tusu okuma modunu acmamali');
    t.bodyClasses.add('controls-collapsed');
    t.state.dialogs = [{id: 'someDialog', hidden: false, classList: {contains: () => false}}];
    t.press('1');
    assert.strictEqual(t.state.clicks, 0, 'baska pencere acikken 1 tusu calismamali');
    t.state.dialogs = [];
    t.press('2');
    assert.strictEqual(t.state.clicks, 1);
    assert.deepStrictEqual(t.state.selected, [1]);
    // Okuma modu acikken 1-4 secenek degistirir (istisna).
    t.state.readingVisible = true;
    t.state.dialogs = [{id: 'readingOverlay', hidden: false, classList: {contains: c => c === 'visible'}}];
    t.press('1');
    assert.strictEqual(t.state.clicks, 2);
    // Yazi kutusunda rakam yazmak kisayol degildir.
    t.document.activeElement = {tagName: 'TEXTAREA'};
    t.press('1');
    assert.strictEqual(t.state.clicks, 2);
}

// 'C' kisayolu 1-4 ile ayni korumalari kullanir: yazi alani, ayar paneli, acik pencere.
{
    const t = setup();
    let answers = 0;
    t.document.querySelector = sel => (sel.includes('.ai-answer-btn') ? {click: () => { answers++; }} : null);
    t.press('c');
    assert.strictEqual(answers, 0, 'ayar paneli acikken C cevap istememeli');
    t.bodyClasses.add('controls-collapsed');
    t.state.dialogs = [{id: 'someDialog', hidden: false, classList: {contains: () => false}}];
    t.press('c');
    assert.strictEqual(answers, 0, 'baska pencere acikken C calismamali');
    t.state.dialogs = [];
    t.document.activeElement = {tagName: 'DIV', isContentEditable: true};
    t.press('C');
    assert.strictEqual(answers, 0, 'duzenlenebilir alanda C yazidir');
    t.document.activeElement = {tagName: 'BODY'};
    t.press('c');
    assert.strictEqual(answers, 1, 'bos odakta, panel kapaliyken C calisir');
}

console.log('Kokpit kisayol testleri gecti');
