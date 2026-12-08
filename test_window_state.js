'use strict';

// Pencere ayarlari: ayrilan ekran, bozuk kayit, buyutme ve tepsi yasam dongusu.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const {EventEmitter} = require('events');
const {restoreWindowBounds} = require('./main_helpers');
const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const primary = {workArea: {x: 0, y: 0, width: 1920, height: 1040}};
const secondary = {workArea: {x: -2560, y: -200, width: 2560, height: 1400}};
const defaults = {width: 1400, height: 900, minWidth: 800, minHeight: 600};

function functions(start, end) {
    const a = source.indexOf(start);
    const b = source.indexOf(end, a);
    assert(a >= 0 && b > a, start);
    return source.slice(a, b);
}

function harness(saved, displays = [primary], withTray = false) {
    const windows = [], writes = [], menuItems = new Map();
    let context;
    class FakeWindow extends EventEmitter {
        constructor(options) {
            super();
            this.options = options;
            this.bounds = {x: options.x, y: options.y, width: options.width, height: options.height};
            this.normalBounds = {...this.bounds};
            this.maximized = false;
            this.webContents = new EventEmitter();
            this.webContents.send = () => {};
            windows.push(this);
        }
        isDestroyed() { return Boolean(this.destroyed); }
        getBounds() { return this.bounds; }
        getNormalBounds() { return this.normalBounds; }
        isMaximized() { return this.maximized; }
        maximize() { this.maximized = true; this.bounds = {...primary.workArea}; this.emit('maximize'); }
        show() { this.emit('show'); }
        showInactive() { this.show(); }
        hide() { this.maximized = false; }
        focus() {}
        setAlwaysOnTop() {}
        setIgnoreMouseEvents() {}
        setFocusable() {}
        loadURL() {}
        close() {
            let prevented = false;
            this.emit('close', {preventDefault() { prevented = true; }});
            if (!prevented) { this.destroyed = true; this.emit('closed'); }
        }
    }
    context = vm.createContext({
        mainWindow: null, overlayWindow: null, tray: null, trayContextMenu: null,
        overlayLocked: false, overlayLockShortcut: false, isQuitting: false,
        serverReady: true, PORT: 5000, path, __dirname, restoreWindowBounds,
        GLOBAL_PTT_ACCELERATOR: 'test', globalPttEnabled: false,
        repeatPhraseShortcut: true, REPEAT_PHRASE_ACCELERATOR: 'test', pendingOverlayCommand: null,
        showRepeatPhrase() {},
        registerOverlayGameKeys() {}, unregisterOverlayGameKeys() {}, takePendingOverlayCommand: () => null,
        isOverlayGameKeysEnabled: () => false, setOverlayGameKeysEnabled() {},
        store: {get: () => saved, set: (key, value) => writes.push([key, JSON.parse(JSON.stringify(value))])},
        screen: {getPrimaryDisplay: () => primary, getAllDisplays: () => displays},
        BrowserWindow: FakeWindow,
        Tray: class {setContextMenu(menu) { this.menu = menu; } on() {} setToolTip() {}},
        Menu: {buildFromTemplate(template) {
            for (const item of template) if (item.id) menuItems.set(item.id, item);
            return {items: template, getMenuItemById: id => menuItems.get(id)};
        }},
        globalShortcut: {register: () => true, unregister() {}},
        dialog: {showErrorBox() {}}, app: {quit() {}}, console,
        startPythonServer() {}, createMenu() {}, createTray() {},
        restrictWindowNavigation() {}, setGlobalPttEnabled() {},
    });
    const syncStart = source.indexOf('function syncOverlayTrayState(');
    if (syncStart >= 0) vm.runInContext(functions('function syncOverlayTrayState(', 'function setOverlayLocked('), context);
    vm.runInContext(functions('function setOverlayLocked(', "ipcMain.handle('overlay-control'"), context);
    vm.runInContext(functions('function createWindow()', '// ─────────────────'), context);
    vm.runInContext(functions('function createOverlayWindow()', '// ─────────────────'), context);
    if (withTray) vm.runInContext(functions('function createTray()', '// Tek instance:'), context);
    return {context, windows, writes, menuItems};
}

function within(bounds, area) {
    for (const key of ['x', 'y', 'width', 'height']) assert(Number.isInteger(bounds[key]), key);
    assert(bounds.x >= area.x && bounds.y >= area.y, JSON.stringify(bounds));
    assert(bounds.x + bounds.width <= area.x + area.width, JSON.stringify(bounds));
    assert(bounds.y + bounds.height <= area.y + area.height, JSON.stringify(bounds));
}

// Gercek createWindow yolu ekran disi kaydi guvenli bir konuma tasimali.
{
    const h = harness({x: 9000, y: -400, width: 1400, height: 900});
    h.context.createWindow();
    within(h.windows[0].options, primary.workArea);
}

// Buyuk pencere kapanirken normal boyut saklanir; tepsiye gizleme kaydi bozmaz.
{
    const normal = {x: 180, y: 100, width: 1100, height: 750};
    const h = harness({...normal, isMaximized: true});
    h.context.createWindow();
    const win = h.windows[0];
    win.emit('ready-to-show');
    assert(win.isMaximized(), 'Buyutulmus pencere yeniden acilista geri yuklenmedi');
    h.context.tray = {};
    win.close();
    assert.strictEqual(h.context.mainWindow, win, 'Tepsiye kapatma pencereyi yok etti');
    assert.deepStrictEqual(h.writes[0], ['windowState', {...normal, isMaximized: true}]);
    h.context.isQuitting = true;
    win.close();
    assert.deepStrictEqual(h.writes[1], ['windowState', {...normal, isMaximized: true}],
        'Tepsiden gercek cikis buyutme kaydini kaybetti');
}

// Kismen gorunen pencere monitor sinirina cekilir; negatif koordinatlar gecerlidir.
within(restoreWindowBounds({x: -2500, y: -180, width: 2200, height: 1200}, [primary, secondary], primary, defaults), secondary.workArea);
{
    const expected = {x: -2500, y: -180, width: 2200, height: 1200};
    const actual = restoreWindowBounds(expected, [primary, secondary], primary, defaults);
    for (const key of Object.keys(expected)) assert.strictEqual(actual[key], expected[key]);
    const h = harness(expected, [primary, secondary]);
    h.context.createOverlayWindow();
    assert.strictEqual(h.windows[0].options.width, 2200,
        'Ikinci ekrandaki overlay ana ekranin boyutuna gore kucultuldu');
}
for (const state of [null, false, 'bozuk', [], {width: Infinity, height: NaN, x: '12', y: 0},
    {width: -10, height: 0, x: Infinity, y: NaN}, {width: 1e20, height: 1e20, x: 100, y: 100},
    {x: 1850.4, y: 1000.7, width: 900.2, height: 700.9}]) {
    const h = harness(state);
    h.context.createWindow();
    within(h.windows[0].options, primary.workArea);
    h.context.createOverlayWindow();
    within(h.windows[1].options, primary.workArea);
}
{
    const small = {workArea: {x: 20, y: 30, width: 640, height: 400}};
    const bounds = restoreWindowBounds(null, [small], small, defaults);
    within(bounds, small.workArea);
    assert(bounds.minWidth <= bounds.width && bounds.minHeight <= bounds.height);
    const overlay = restoreWindowBounds(null, [small], small,
        {width: 520, height: 500, minWidth: 320, minHeight: 220, bottomMargin: 48});
    within(overlay, small.workArea);
}

// Kisayol/IPC ile acma ve pencerenin kendi X'i ayni tepsi durumunu kullanir.
{
    const h = harness(null, [primary], true);
    h.context.createTray();
    const item = h.menuItems.get('mini-overlay');
    assert(item && !item.checked);
    h.context.createOverlayWindow();
    assert.strictEqual(item.checked, true, 'Kisayol/IPC ile acilan overlay tepside isaretlenmedi');
    h.context.overlayWindow.close();
    assert.strictEqual(item.checked, false, 'Overlay X ile kapaninca tepsi isareti kaldi');
    h.context.serverReady = false;
    item.checked = true; // Yerel menu, click cagrisindan once checkbox'i degistirir.
    item.click(item);
    assert.strictEqual(item.checked, false, 'Hazir olmayan sunucuda overlay acik gorundu');
}
{
    const h = harness(null, [primary], true);
    h.context.createOverlayWindow();
    h.context.createTray();
    assert.strictEqual(h.menuItems.get('mini-overlay').checked, true,
        'Tepsi mevcut overlay durumunu devralmadi');
}

console.log('Pencere konumu, buyutme ve overlay tepsi regresyonlari gecti');
