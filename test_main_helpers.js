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
// Paketli modda kisisel veri yollari userData altina, gelistirme modunda verilmez.
{
    const fs = require('fs');
    const os = require('os');
    const vm = require('vm');
    const { backendDataEnv, migrateLegacyDataFiles, resolveModelsDir } = require('./main_helpers');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-data-'));
    const project = path.join(root, 'proj');
    const pkg = path.join(project, 'dist', 'Whisper-Pro-win32-x64', 'resources', 'app');
    const user = path.join(root, 'user');
    fs.mkdirSync(pkg, { recursive: true });
    fs.mkdirSync(user);
    const write = (file, text) => fs.writeFileSync(file, text);

    // Saf ortam: gelistirme modunda hic yol yok; paketli modda userData + bayrak.
    assert.deepStrictEqual(backendDataEnv({ isPackaged: false, dataDir: user, modelsDir: 'M' }), {});
    const env = backendDataEnv({ isPackaged: true, dataDir: user, modelsDir: 'M',
        env: { WHISPER_SPEAKER_PROFILE_FILE: 'D:\\ozel\\p.json' },
        readEnv: name => (name === 'WHISPER_LOG_FILE' ? 'x.log' : '') });
    assert.deepStrictEqual(env, {
        WHISPER_TRANSCRIPT_FILE: path.join(user, 'transcriptions.txt'),
        WHISPER_TRANSCRIPT_STATE_FILE: path.join(user, 'transcriptions.state.jsonl'),
        WHISPER_SAID_PHRASES_FILE: path.join(user, 'said_phrases.json'),
        WHISPER_SAID_PHRASES_DEFAULTED: '1',
        WHISPER_MODELS_DIR: 'M',
    }, 'ortam/.env ile verilen yollar ezilmemeli');
    assert.strictEqual('WHISPER_SAID_PHRASES_DEFAULTED' in backendDataEnv({ isPackaged: true,
        dataDir: user, env: { WHISPER_SAID_PHRASES_FILE: 'k.json' } }), false);

    // Modeller: proje kokundeki whisper_models bulunur, paket ici aranmaz; yoksa LOCALAPPDATA.
    fs.mkdirSync(path.join(pkg, 'whisper_models'));
    assert.strictEqual(resolveModelsDir({ appDir: pkg, localAppData: 'L' }), path.join('L', 'Whisper-Pro', 'whisper_models'));
    fs.mkdirSync(path.join(project, 'whisper_models'));
    assert.strictEqual(resolveModelsDir({ appDir: pkg, localAppData: 'L' }), path.join(project, 'whisper_models'));

    // Tasima: sentetik eski dosyalar (gercek kisisel veri degil).
    const overrides = backendDataEnv({ isPackaged: true, dataDir: user });
    write(path.join(pkg, 'transcriptions.txt'), 'a');
    write(path.join(pkg, 'transcriptions.txt.1'), 'b');
    write(path.join(pkg, 'buyedektir.log'), 'c');
    write(path.join(user, 'buyedektir.log'), 'yeni');
    assert.deepStrictEqual(migrateLegacyDataFiles({ isPackaged: false, appDir: pkg, overrides }), [],
        'gelistirme modunda tasima yok');
    assert(fs.existsSync(path.join(pkg, 'transcriptions.txt')));
    const moved = migrateLegacyDataFiles({ isPackaged: true, appDir: pkg, overrides });
    assert.deepStrictEqual(moved, ['transcriptions.txt', 'transcriptions.txt.1'], 'hedef yoksa grup tasinmali');
    assert.strictEqual(fs.readFileSync(path.join(user, 'transcriptions.txt.1'), 'utf8'), 'b');
    assert(fs.existsSync(path.join(pkg, 'buyedektir.log')), 'hedef varsa eski dosyaya dokunulmamali');
    assert.strictEqual(fs.readFileSync(path.join(user, 'buyedektir.log'), 'utf8'), 'yeni');

    // EXDEV: rename farkli surucude basarisiz -> kopyala + sil.
    write(path.join(pkg, 'speaker_profiles.json'), '{}');
    const exdevFs = Object.assign({}, fs, {
        renameSync() { const error = new Error('cross-device'); error.code = 'EXDEV'; throw error; },
    });
    assert.deepStrictEqual(migrateLegacyDataFiles({ isPackaged: true, appDir: pkg, overrides, fs: exdevFs }),
        ['speaker_profiles.json']);
    assert(!fs.existsSync(path.join(pkg, 'speaker_profiles.json')) && fs.existsSync(path.join(user, 'speaker_profiles.json')));

    // startPythonServer sahte app ile (test_complete_frontend vm duzeni): env spawn'a gider.
    const launcher = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
    const code = launcher.slice(launcher.indexOf('function startPythonServer()'),
        launcher.indexOf('function checkServerReady('));
    const spawnEnv = (isPackaged, processEnv = {}) => {
        let captured = null;
        const fake = { pid: 1, stdout: { on() {} }, stderr: { on() {} }, on() {} };
        const ctx = vm.createContext({
            isQuitting: false, serverReady: false, serverReadyRetries: 0, activeBackendNonce: null,
            PORT: 5000, APP_TOKEN: 't', __dirname: pkg, path, process: { env: processEnv },
            crypto: require('crypto'), console: { log() {}, warn() {}, error() {} },
            killOrphanedPythonProcesses: () => true, getPythonCommand: () => 'python',
            readDotEnvValue: () => '', backendDataEnv, resolveModelsDir, migrateLegacyDataFiles,
            checkServerReady() {}, dialog: {},
            app: { isPackaged, getPath: name => (name === 'userData' ? user : assert.fail(name)) },
            spawn: (cmd, args, options) => { captured = options.env; return fake; },
        });
        vm.runInContext(code, ctx);
        ctx.startPythonServer();
        return captured;
    };
    const packagedEnv = spawnEnv(true, { HOST: '0.0.0.0', LOCALAPPDATA: 'L' });
    assert.strictEqual(packagedEnv.WHISPER_TRANSCRIPT_FILE, path.join(user, 'transcriptions.txt'));
    assert.strictEqual(packagedEnv.WHISPER_LOG_FILE, path.join(user, 'buyedektir.log'));
    assert.strictEqual(packagedEnv.WHISPER_SAID_PHRASES_DEFAULTED, '1');
    assert.strictEqual(packagedEnv.WHISPER_MODELS_DIR, path.join(project, 'whisper_models'));
    assert.strictEqual(packagedEnv.HOST, '127.0.0.1', 'HOST yerelde zorlanmali');
    const devEnv = spawnEnv(false, { HOST: '0.0.0.0' });
    for (const name of ['WHISPER_TRANSCRIPT_FILE', 'WHISPER_TRANSCRIPT_STATE_FILE', 'WHISPER_SPEAKER_PROFILE_FILE',
        'WHISPER_SAID_PHRASES_FILE', 'WHISPER_SAID_PHRASES_DEFAULTED', 'WHISPER_LOG_FILE', 'WHISPER_MODELS_DIR']) {
        assert.strictEqual(name in devEnv, false, `gelistirme modunda ${name} verilmemeli`);
    }
    assert.strictEqual(devEnv.HOST, '127.0.0.1');
    fs.rmSync(root, { recursive: true, force: true });
}
console.log('main_helpers testleri gecti');
