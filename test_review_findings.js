'use strict';

// Kod inceleme bulgulari (arayuz): tepsi Ayarlar paneli ve model asamalari.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const between = (text, start, end) => {
    const a = text.indexOf(start);
    const z = text.indexOf(end, a);
    assert(a >= 0 && z > a, start);
    return text.slice(a, z);
};
const classes = (...initial) => {
    const set = new Set(initial);
    return {
        contains: n => set.has(n), add: n => set.add(n), remove: n => set.delete(n),
        toggle: n => (set.has(n) ? (set.delete(n), false) : (set.add(n), true)),
    };
};

// Tepsi 'Settings' pencereyi acmakla kalmaz, paneli acan olayi gonderir.
{
    // Gercek tepsi sablonu kurulur ve 'Settings' eylemi calistirilir.
    const main = read('main.js');
    const sent = [];
    let shown = 0;
    let menu;
    const mainWindow = {
        isDestroyed: () => false, isMinimized: () => false, isVisible: () => false,
        show() { shown += 1; }, focus() {}, restore() {},
        webContents: {send: channel => sent.push(channel)},
    };
    const trayCtx = vm.createContext({
        mainWindow, tray: {setContextMenu(m) { menu = m; }}, overlayWindow: null,
        overlayLocked: false, overlayLockShortcut: false, overlayToggleShortcut: true,
        repeatPhraseShortcut: true, REPEAT_PHRASE_ACCELERATOR: 'X', overlayGameKeysFailed: [],
        isOverlayGameKeysEnabled: () => false, isRepeatPhraseEnabled: () => true, setRepeatPhraseEnabled() {}, globalPttEnabled: false, GLOBAL_PTT_ACCELERATOR: 'P',
        Menu: {buildFromTemplate: template => template}, L: (k, ...a) => k.replace(/\{(\d+)\}/g, (m, i) => String(a[i])),
    });
    vm.runInContext(between(main, 'function openMainWindow()', '// Tek instance:'), trayCtx);
    trayCtx.rebuildTrayMenu();
    const settings = menu.find(i => i.label === 'Settings');
    assert(settings && typeof settings.click === 'function', 'tepside Settings yok');
    settings.click(settings);
    assert.strictEqual(shown, 1, 'Settings ana pencereyi acmadi');
    assert.deepStrictEqual(sent, ['open-settings'], 'Settings open-settings gondermedi');
    const cockpit = read('static/cockpit.js');
    let toggles = 0;
    let focused = 0;
    let listener;
    const body = {classList: classes('controls-collapsed')};
    const ctx = vm.createContext({
        window: {electronAPI: {onOpenSettings: fn => { listener = fn; }}},
        toggleControlPanel() { toggles += 1; body.classList.toggle('controls-collapsed'); },
        document: {body, getElementById: () => ({
            scrollIntoView() {}, querySelector: () => ({focus() { focused += 1; }})})},
    });
    vm.runInContext(between(cockpit, "// Tepsideki 'Settings'", 'function answerStableKey('), ctx);
    listener();
    listener();
    assert.strictEqual(toggles, 1, 'acik panel yeniden kapatildi');
    assert(!body.classList.contains('controls-collapsed'));
    assert.strictEqual(focused, 2);
    console.log('PASS tepsi ayar paneli');
}

// Olay yonlendirme: satir ici olay yok; yalniz izinli eylem ve sabit arguman.
{
    const files = ['templates/index.html', 'templates/overlay.html', 'static/cockpit.js',
        'static/live-flow.js', 'static/reading-mode.js', 'static/quick-phrases.js', 'static/live-notices.js'];
    const calls = [];
    const listeners = {};
    const window = {};
    const ctx = vm.createContext({
        window, console: {error() {}},
        document: {addEventListener: (type, fn, capture) => { listeners[type] = {fn, capture}; }},
    });
    vm.runInContext(read('static/html-utils.js'), ctx);
    const actions = new Set(vm.runInContext('[...UI_ACTIONS]', ctx));
    const defined = files.concat('static/html-utils.js', 'static/i18n.js').map(read).join('\n');
    for (const name of actions) {
        assert(new RegExp(`function ${name}\\s*\\(`).test(defined), `eylem tanimsiz: ${name}`);
    }
    let used = 0;
    for (const file of files) {
        const source = read(file);
        assert(!/(?<![\w.\-])on[a-z]+="/.test(source), `satir ici olay kaldi: ${file}`);
        assert(!/setAttribute\(\s*['"]on/.test(source), `setAttribute olay: ${file}`);
        for (const match of source.matchAll(/data-on-[a-z]+(?:="|', `)([A-Za-z_]\w*)\(/g)) {
            used += 1;
            assert(actions.has(match[1]), `izin listesinde yok: ${match[1]}`);
        }
    }
    assert(used >= 135, `beklenenden az olay: ${used}`);

    const parse = ctx.parseUiAction;
    for (const bad of ['fetch(\'/api/clear\')', 'eval(\'1\')', 'speakText(alert(1))',
        'speakText(\'a\'); stopSpeech()', 'speakText(\'a\',)', 'speakText(window.name)',
        'window.close()', 'constructor(\'x\')']) {
        assert.strictEqual(parse(bad), null, `reddedilmedi: ${bad}`);
    }

    // escapeJsString ciktisi (HTML cozuldukten sonra) ayni metni geri verir.
    const html = read('templates/index.html');
    vm.runInContext(between(html, '        function escapeJsString(value) {',
        '        function getSelectedTargetLanguageLabel('), ctx);
    const nasty = "a'b\\c\"d&e\nf),g('";
    const attribute = ctx.escapeJsString(nasty).replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    window.speakText = (...args) => calls.push(args);
    const parsed = parse(`speakText('${attribute}', -0.1, this.value, true, null)`);
    assert(parsed);
    assert.deepStrictEqual(Array.from(parsed.args, r => r({value: 'v'}, {})), [nasty, -0.1, 'v', true, null]);

    // Baloncuklanma ve data-stop.
    const node = attrs => ({getAttribute: n => (n in attrs ? attrs[n] : null), hasAttribute: n => n in attrs});
    window.stopSpeech = () => calls.push(['inner']);
    window.flushNow = () => calls.push(['outer']);
    const outer = node({'data-on-click': 'flushNow()'});
    let prevented = 0;
    const fire = inner => {
        calls.length = 0;
        listeners.click.fn({type: 'click', composedPath: () => [inner, outer],
            preventDefault() { prevented += 1; }});
        return calls.map(c => c[0]);
    };
    assert.deepStrictEqual(fire(node({'data-on-click': 'stopSpeech()'})), ['inner', 'outer']);
    assert.deepStrictEqual(fire(node({'data-on-click': 'stopSpeech()', 'data-stop': ''})), ['inner']);
    assert.deepStrictEqual(fire(node({'data-prevent': '', 'data-on-click': 'stopSpeech()'})), ['inner', 'outer']);
    assert.strictEqual(prevented, 1);
    assert(listeners.scroll.capture && listeners.toggle.capture && !listeners.click.capture);
    console.log('PASS olay yonlendirme');
}

// Model asamalari: yuzde yok; isitma bitince gosterge kapanir.
{
    const html = read('templates/index.html');
    const box = {classList: classes()};
    const text = {textContent: ''};
    const ctx = vm.createContext({
        _modelLoadInFlight: true,
        document: {getElementById: id => (id === 'downloadProgress' ? box : text)},
    });
    vm.runInContext(between(html, '        let _warmingModel = null;',
        '        // Yüklü modelleri kontrol et'), ctx);
    ctx.renderModelStage({model: 'small', stage: 'loading'});
    assert(box.classList.contains('active') && !text.textContent.includes('%'));
    ctx.renderModelStage({model: 'small', stage: 'warming'});
    assert(text.textContent.includes('ısıtılıyor'));
    ctx.renderModelStage({model: 'eski', stage: 'ready'});
    assert(box.classList.contains('active'), 'eski ready yeni gostergeyi kapatti');
    ctx._modelLoadInFlight = false;
    ctx.renderModelStage({model: 'small', stage: 'ready'});
    assert(!box.classList.contains('active'));
    ctx.renderModelStage({model: 'small', progress: 0});
    assert(!box.classList.contains('active'), 'asamasiz olay gosterge acti');
    console.log('PASS model asamalari');
}
