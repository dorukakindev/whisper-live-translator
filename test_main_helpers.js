'use strict';

const assert = require('assert');
const path = require('path');
const {
    isOwnedWhisperBackend,
    isExpectedBackendResponse,
    listeningPidFromNetstat,
    portListenCheckCommand,
    restrictWindowNavigation,
} = require('./main_helpers');

const appDir = path.resolve(__dirname);
const script = path.join(appDir, 'buyedektir.py');

assert.strictEqual(
    isOwnedWhisperBackend(`python.exe "${script}" --whisper-electron-child`, appDir),
    true,
    'Whisper child komut satiri taninmadi',
);
assert.strictEqual(
    isOwnedWhisperBackend('python.exe other_project.py --port 5000', appDir),
    false,
    'Yabanci Python sureci Whisper child sanildi',
);
assert.strictEqual(
    isOwnedWhisperBackend(`python.exe "${script}"`, appDir),
    false,
    'Sahiplik isareti olmayan eski/yabanci Python sureci oldurulebilir',
);
assert.strictEqual(
    isOwnedWhisperBackend(`python.exe "${path.join(path.dirname(appDir), 'other-whisper', 'buyedektir.py')}" --whisper-electron-child`, appDir),
    false,
    'Baska kurulumdaki Whisper backend yanlislikla oldurulebilir',
);
assert.strictEqual(
    isOwnedWhisperBackend(`python.exe "${script}.backup" --whisper-electron-child`, appDir),
    false,
    'Script yolu onek eslesmesiyle sahiplenilmemeli',
);

assert.strictEqual(isExpectedBackendResponse(200, { backend_nonce: 'a' }, 'a'), true);
assert.strictEqual(isExpectedBackendResponse(200, { backend_nonce: 'old' }, 'new'), false);
assert.strictEqual(isExpectedBackendResponse(500, { backend_nonce: 'a' }, 'a'), false);
assert.strictEqual(isExpectedBackendResponse(200, null, 'a'), false);

for (const label of ['LISTENING', 'DINLENIYOR', 'ABHOREN']) {
    assert.strictEqual(listeningPidFromNetstat(`TCP 127.0.0.1:5000 0.0.0.0:0 ${label} 123`, 5000), '123');
    assert.strictEqual(listeningPidFromNetstat(`TCP [::]:5000 [::]:0 ${label} 123`, 5000), '123');
}
for (const line of [
    'TCP 127.0.0.1:50000 0.0.0.0:0 LISTENING 123',
    'TCP 127.0.0.1:5010 127.0.0.1:5000 ESTABLISHED 123',
    'TCP 127.0.0.1:5000 127.0.0.1:7777 ESTABLISHED 123',
    'UDP 127.0.0.1:5000 *:* 123',
    'TCP 127.0.0.1:5000 0.0.0.0:0 LISTENING 0',
    'TCP 127.0.0.1:5000 0.0.0.0:0 LISTENING 123&bad',
]) assert.strictEqual(listeningPidFromNetstat(line, 5000), null);

// Port-dolu kontrol komutu: Linux/macOS yalniz LISTEN soketlerini saymali;
// '-i :port' filtresiz istemci soketleri de (bayat tarayici baglantisi gibi)
// 'port dolu' sanilip uygulamanin haksiz kapanmasina yol aciyordu.
{
    const linux = portListenCheckCommand('linux', 5000);
    assert.ok(linux.includes('-sTCP:LISTEN'), `LISTEN filtresi eksik: ${linux}`);
    assert.ok(linux.includes(':5000'), 'port yer tutmuyor');
    const mac = portListenCheckCommand('darwin', 5000);
    assert.ok(mac.includes('-sTCP:LISTEN'), 'darwin icin de LISTEN filtresi gerekli');
    const win = portListenCheckCommand('win32', 5000);
    assert.ok(win.includes('netstat -ano') && win.includes('findstr'), 'windows netstat bozuldu');
}

const events = new Map();
let popup;
restrictWindowNavigation({
    on: (name, handler) => events.set(name, handler),
    setWindowOpenHandler: handler => { popup = handler; },
}, 'http://localhost:5000');
for (const name of ['will-navigate', 'will-redirect']) {
    for (const url of ['http://localhost:5000/', 'http://localhost:5000/overlay#test']) {
        events.get(name)({ preventDefault: () => assert.fail('Yerel sayfa engellendi') }, url);
    }
    for (const url of ['https://example.com', 'http://localhost:50000', 'http://localhost.evil:5000',
        'http://localhost:5000@evil.test', 'http://user@localhost:5000', 'file:///test', 'data:text/html,test', 'invalid']) {
        let prevented = false;
        events.get(name)({ preventDefault: () => { prevented = true; } }, url);
        assert(prevented, url);
    }
}
assert.deepStrictEqual(popup({ url: 'http://localhost:5000/' }), { action: 'deny' });

// Izinli yardim linkleri sistem tarayicisina gider; digerleri hic acilmaz.
{
    const opened = [];
    let handler;
    restrictWindowNavigation({
        on: () => {},
        setWindowOpenHandler: h => { handler = h; },
    }, 'http://localhost:5000', url => { opened.push(url); });
    for (const url of ['https://huggingface.co/settings/tokens', 'https://www.deepl.com/pro#developer']) {
        assert.deepStrictEqual(handler({ url }), { action: 'deny' });
    }
    for (const url of ['http://huggingface.co/x', 'https://huggingface.co.evil.test/', 'https://user@huggingface.co/',
        'https://huggingface.co:8443/', 'https://example.com/', 'file:///c:/x', 'javascript:alert(1)', 'invalid']) {
        assert.deepStrictEqual(handler({ url }), { action: 'deny' });
    }
    // openExternal mikro gorevde cagrilir.
    Promise.resolve().then(() => Promise.resolve()).then(() => {
        assert.deepStrictEqual(opened, ['https://huggingface.co/settings/tokens', 'https://www.deepl.com/pro#developer']);
        console.log('harici link testleri gecti');
    });
}

// ── preload.js: APP_TOKEN argv'den contextBridge'e tasinir ─────────────────
// Electron yonetiminde backend HTML'e token gommedigi icin sayfanin tek
// token kaynagi preload'un expose ettigi electronAPI.appToken'dir.
const vm = require('vm');
const fs = require('fs');
const preloadSrc = fs.readFileSync(path.join(appDir, 'preload.js'), 'utf8');
function runPreload(argv) {
    const exposed = {};
    const ctx = {
        require: () => ({
            contextBridge: { exposeInMainWorld: (name, obj) => { exposed[name] = obj; } },
            ipcRenderer: { invoke() {}, on() {}, removeListener() {},
            sendSync(channel) { sentChannels.push(channel); return 'tok-xyz'; } },
        }),
        process: { argv, env: {} },
        console,
    };
    vm.createContext(ctx);
    vm.runInContext(preloadSrc, ctx);
    return exposed.electronAPI || {};
}
// Token senkron IPC ile gelir; argv artik tasinmaz (cmdline sizintisi).
const sentChannels = [];
assert.strictEqual(
    runPreload(['electron', 'preload']).appToken,
    'tok-xyz', 'preload IPC tokenini electronAPI.appToken olarak acamadi');
assert.deepStrictEqual(sentChannels, ['get-app-token'],
    'preload get-app-token kanalini sormali');
console.log('main_helpers testleri gecti');
