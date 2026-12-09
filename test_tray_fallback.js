'use strict';

// Tepsi simgesi: .ico yoksa/bos ise gomulu yedek simge; Tray hata atarsa tepsisiz devam.
// Electron acmaz: main.js'ten ilgili parca vm icinde calistirilir.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const start = main.indexOf('// assets/tray-icon.ico yoksa');
const end = main.indexOf('function openMainWindow()', start);
assert(start >= 0 && end > start, 'tepsi blogu bulunamadi');
const source = main.slice(start, end);

function run({pathEmpty, trayThrows, pathThrows}) {
    const log = {fromPath: 0, fromData: 0, warns: [], trayArgs: null, menuBuilt: 0};
    const ctx = vm.createContext({
        path, __dirname: '/app', tray: undefined,
        console: {warn: (...a) => log.warns.push(a.join(' '))},
        nativeImage: {
            createFromPath: () => { log.fromPath++; if (pathThrows) throw new Error('boom'); return {isEmpty: () => pathEmpty, kind: 'path'}; },
            createFromDataURL: url => { log.fromData++; log.url = url; return {isEmpty: () => false, kind: 'data'}; },
        },
        Tray: class { constructor(icon) { if (trayThrows) throw new Error('tray'); log.trayArgs = icon; } on() {} setToolTip() {} },
        rebuildTrayMenu: () => { log.menuBuilt++; }, trayToolTip: () => 'x',
        mainWindow: null, openMainWindow() {},
    });
    vm.runInContext(source + '\nthis.createTray = createTray; this.getTray = () => tray;', ctx);
    ctx.createTray();
    return {log, tray: ctx.getTray()};
}

let r = run({pathEmpty: false});
assert.strictEqual(r.log.trayArgs.kind, 'path', 'var olan simge kullanilmali');
assert.strictEqual(r.log.fromData, 0);

r = run({pathEmpty: true});
assert.strictEqual(r.log.trayArgs.kind, 'data', 'bos simgede yedek');
assert(r.log.url.startsWith('data:image/png;base64,'));
assert(r.log.menuBuilt === 1);

r = run({pathEmpty: false, pathThrows: true});
assert.strictEqual(r.log.trayArgs.kind, 'data', 'okuma hatasinda yedek');

r = run({pathEmpty: true, trayThrows: true});
assert.strictEqual(r.tray, null, 'Tray hatasinda tepsisiz devam');
assert.strictEqual(r.log.menuBuilt, 0);
assert(r.log.warns.length >= 1, 'loglanmali');

console.log('test_tray_fallback: OK');
