'use strict';

// Gercek Electron penceresi; profil ve backend yerine yalniz sentetik ayarlar.
const {app, BrowserWindow, Menu, screen, ipcMain} = require('electron');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const {restoreWindowBounds, restrictWindowNavigation} = require('./main_helpers');
app.disableHardwareAcceleration();
app.setPath('userData', path.join(__dirname, 'artifacts', 'window-state-native', 'profile'));
app.on('window-all-closed', () => {});

function until(check, label) {
    const deadline = Date.now() + 5000;
    return new Promise((resolve, reject) => {
        function poll() {
            if (check()) return resolve();
            if (Date.now() > deadline) return reject(Error(label));
            setTimeout(poll, 25);
        }
        poll();
    });
}

app.whenReady().then(async () => {
    const server = http.createServer((_req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end('<!doctype html><meta charset="utf-8"><title>Pencere testi</title><p>Türkçe: ı İ ş ğ ç ö ü</p>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const settings = new Map([['windowState', {x: 9000, y: -400, width: 1000, height: 700}]]);
    const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    function part(start, end) {
        const a = source.indexOf(start), b = source.indexOf(end, a);
        assert(a >= 0 && b > a, start);
        return source.slice(a, b);
    }
    const environment = {
        app, BrowserWindow, Menu, screen, ipcMain, path, __dirname, console,
        restoreWindowBounds, restrictWindowNavigation,
        mainWindow: null, overlayWindow: null, tray: null, trayContextMenu: null,
        overlayLocked: false, overlayLockShortcut: false, isQuitting: false,
        serverReady: true, PORT: server.address().port, APP_TOKEN: 'fixture-token',
        GLOBAL_PTT_ACCELERATOR: 'test', globalPttEnabled: false,
        store: {get: key => settings.get(key), set: (key, value) => settings.set(key, value)},
        // Menu gercektir; test kullanicinin tepsi ikonuna/kisayollarina dokunmaz.
        Tray: class {
            setContextMenu(menu) { this.menu = menu; }
            on(event, listener) { if (event === 'click') this.click = listener; }
            setToolTip() {}
        },
        nativeImage: {createFromPath: () => ({isEmpty: () => false}), createFromDataURL: () => ({isEmpty: () => false})},
        globalShortcut: {register: () => true, unregister() {}},
        dialog: {showErrorBox() {throw Error('Beklenmeyen hata penceresi');}},
        startPythonServer() {}, createMenu() {}, setGlobalPttEnabled() {},
    };
    const factory = new Function(...Object.keys(environment),
        part('function syncOverlayTrayState(', 'let pythonProcess;') +
        part('function createWindow()', '// ─────────────────') +
        part('function createOverlayWindow()', '// ─────────────────') +
        part('// assets/tray-icon.ico yoksa', '// Tek instance:') +
        `return {createWindow, createOverlayWindow,
            get mainWindow(){return mainWindow}, get overlayWindow(){return overlayWindow},
            get overlayItem(){return trayContextMenu.getMenuItemById('mini-overlay')},
            clickTray(){tray.click();},
            quitMain(){isQuitting = true; mainWindow.close(); isQuitting = false;}};`);
    const ctx = factory(...Object.values(environment));
    function visible(win) {
        const b = win.getBounds();
        assert(screen.getAllDisplays().some(d => {
            const a = d.workArea;
            return b.x >= a.x && b.y >= a.y && b.x + b.width <= a.x + a.width
                && b.y + b.height <= a.y + a.height;
        }), `Pencere ekran disinda: ${JSON.stringify(b)}`);
    }
    try {
        ctx.createWindow();
        let win = ctx.mainWindow;
        await win.loadURL(`http://localhost:${environment.PORT}`);
        await until(() => win.isVisible(), 'Ana pencere gosterilmedi');
        visible(win);
        const normal = win.getNormalBounds();
        if (process.platform === 'win32') {
            win.maximize();
            await until(() => win.isMaximized(), 'Pencere buyutulemedi');
            let hidden = false;
            win.once('hide', () => { hidden = true; });
            win.minimize();
            await until(() => win.isMinimized(), 'Pencere simge durumuna alinamadi');
            assert(!hidden, 'Kucultulen pencere tepsiye gizlendi');
            ctx.clickTray();
            await until(() => !win.isMinimized() && win.isVisible(), 'Tepsi pencereyi geri getirmedi');
            assert(win.isMaximized(), 'Pencere buyutulmus durumuna donmedi');
        }
        win.close(); // X: tepsiye gizle, ardindan Quit: gercek kapatma.
        assert(!win.isDestroyed() && !win.isVisible());
        ctx.quitMain();
        await until(() => ctx.mainWindow === null, 'Ana pencere kapanmadi');
        assert.deepStrictEqual(settings.get('windowState'), {
            ...normal, isMaximized: process.platform === 'win32',
        });
        ctx.createWindow();
        win = ctx.mainWindow;
        await win.loadURL(`http://localhost:${environment.PORT}`);
        await until(() => win.isVisible(), 'Yeniden acilan pencere gosterilmedi');
        if (process.platform === 'win32') {
            await until(() => win.isMaximized(), 'Buyutme durumu geri yuklenmedi');
            win.unmaximize();
            await until(() => !win.isMaximized(), 'Normal boyuta donulemedi');
            assert.deepStrictEqual(win.getNormalBounds(), normal);
        }
        visible(win);
        ctx.createOverlayWindow();
        const overlay = ctx.overlayWindow;
        await until(() => overlay.isVisible(), 'Overlay gosterilmedi');
        visible(overlay);
        assert.strictEqual(ctx.overlayItem.checked, true);
        overlay.close();
        await until(() => ctx.overlayWindow === null, 'Overlay kapanmadi');
        assert.strictEqual(ctx.overlayItem.checked, false);
        ctx.quitMain();
        await until(() => ctx.mainWindow === null, 'Normal pencere kapanmadi');
        assert.strictEqual(settings.get('windowState').isMaximized, false,
            'Normal boyuta donus kaydedilmedi');
        console.log('Gercek Electron konum, yeniden acma ve tepsi kontrolleri gecti');
        if (process.platform !== 'win32') console.log('Buyutme/normal boyuta donus yalniz Windows masaustunde dogrulanir');
    } finally {
        if (ctx.overlayWindow && !ctx.overlayWindow.isDestroyed()) ctx.overlayWindow.destroy();
        if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) ctx.mainWindow.destroy();
        server.close();
        app.quit();
    }
}).catch(error => {console.error(error); app.exit(1);});
