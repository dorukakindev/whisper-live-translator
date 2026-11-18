'use strict';
// Y6: cift-acilis yarisi — ikinci Electron instance'i birincinin backend'ine
// dokunmamali. Iki katman:
//  1) Statik sozlesme: kilit cagrisi ready'den once; kilit alamayan dal
//     backend spawn/port temizligi yapmaz; killOrphanedPythonProcesses
//     kilit sahipligine bagli; will-quit yalniz kendi child'ini oldurur.
//  2) Canli test: izole user-data-dir + PORT ile gercek `electron .` iki kez
//     spawn edilir. Ikinci kopya hizla cikmali, "Starting Python"/port
//     temizligi logu BASMAMALI ve birinci instance canli kalmali.
// CI notu: backend icin gercek python gerekir; A kopyasi python bulamadan
// cikarsa canli bolum SKIP olur (statik bolum her ortamda kosar).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const appDir = path.resolve(__dirname);
const mainSrc = fs.readFileSync(path.join(appDir, 'main.js'), 'utf8');

// --- 1) Statik sozlesme -----------------------------------------------------
const lockIdx = mainSrc.indexOf('app.requestSingleInstanceLock()');
const readyIdx = mainSrc.indexOf("app.on('ready'");
assert.ok(lockIdx > -1, 'main.js: requestSingleInstanceLock cagrisi bulunamadi');
assert.ok(readyIdx > -1, "main.js: app.on('ready') bulunamadi");
assert.ok(lockIdx < readyIdx,
    'tek-instance kilidi ready handlerindan ONCE alinmali (ikinci kopya backend spawn etmemeli)');

const rejectBranch = mainSrc.slice(lockIdx, readyIdx);
assert.ok(/if \(!singleInstanceLockHeld\)\s*\{\s*app\.quit\(\);?\s*\}/.test(rejectBranch),
    'kilit alinamayan dal yalniz app.quit() yapmali');
for (const forbidden of ['createWindow', 'startPythonServer', 'killOrphanedPythonProcesses(']) {
    assert.ok(!rejectBranch.includes(forbidden),
        `kilit alinamayan dal ${forbidden} cagirmamali`);
}

const orphanFn = mainSrc.slice(
    mainSrc.indexOf('function killOrphanedPythonProcesses'),
    mainSrc.indexOf('function killChildPython'));
assert.ok(orphanFn.includes('if (!singleInstanceLockHeld)'),
    'killOrphanedPythonProcesses kilit sahipligi olmadan port temizlememeli');

const willQuit = mainSrc.slice(mainSrc.indexOf("app.on('will-quit'"));
assert.ok(!willQuit.includes('killOrphanedPythonProcesses'),
    'will-quit port-bazli temizlik yapmamali (ikinci kopya birincinin backendini oldurur)');
assert.ok(willQuit.includes('killChildPython'),
    'will-quit kendi python childini oldurmeli');
console.log('PASS statik sozlesme (kilit sirasi + quit/crash izolasyonu)');

// --- 2) Canli cift-instance testi ------------------------------------------
const electronBin = require('electron');
const TEST_PORT = '5199';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wlt-y6-'));
const env = {
    ...process.env,
    PORT: TEST_PORT,
    ELECTRON_DISABLE_SANDBOX: '1',
};
delete env.ELECTRON_RUN_AS_NODE;

function spawnInstance() {
    return spawn(electronBin, [`--user-data-dir=${userData}`, appDir], {
        cwd: appDir,
        env,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
}

function killTree(proc) {
    if (!proc || proc.exitCode !== null || proc.signalCode) return;
    try {
        if (process.platform === 'win32') {
            spawnSync('taskkill', ['/pid', String(proc.pid), '/f', '/t'], { stdio: 'ignore' });
        } else {
            try { process.kill(-proc.pid, 'SIGKILL'); } catch (e) { proc.kill('SIGKILL'); }
        }
    } catch (e) { /* zaten olmus */ }
}

const first = spawnInstance();
let firstOut = '';
first.stdout.on('data', d => { firstOut += d; });
first.stderr.on('data', d => { firstOut += d; });

const backendLog = new Promise((resolve) => {
    const t = setInterval(() => {
        if (firstOut.includes('Starting Python')) { clearInterval(t); resolve(true); }
    }, 200);
    setTimeout(() => { clearInterval(t); resolve(false); }, 60000);
});

async function main() {
    const spawned = await backendLog;
    if (!spawned) {
        // Backend hic spawn olmadi: ya kilit alinamadi (bu makinede Whisper
        // zaten acik) ya da python bulunamadi (CI). Canli kanit uretilemez.
        console.log('SKIP canli test: birinci instance backend spawn edemedi ' +
            '(python yok ya da uygulama zaten acik)');
        return;
    }

    const second = spawnInstance();
    let secondOut = '';
    second.stdout.on('data', d => { secondOut += d; });
    second.stderr.on('data', d => { secondOut += d; });

    const secondExited = await Promise.race([
        new Promise(r => second.on('exit', r)).then(() => true),
        new Promise(r => setTimeout(() => r(false), 30000)),
    ]);
    assert.ok(secondExited,
        'ikinci instance 30s icinde cikmadi — kilit alamayan kopya quit olmuyor');
    assert.ok(!secondOut.includes('Starting Python'),
        'ikinci instance backend spawn etti:\n' + secondOut);
    assert.ok(!/in use\. Cleaning up|is in use\. Cleaning/i.test(secondOut),
        'ikinci instance port temizligine girdi:\n' + secondOut);

    // Ikinci kopyanin cikisi birinciyi (ve spawn ettigi backend'i) oldurmemeli.
    await new Promise(r => setTimeout(r, 2000));
    assert.strictEqual(first.exitCode, null,
        'ikinci instance cikisi birinci instance\'i dusurdu');
    assert.ok(!firstOut.includes('Python process exited'),
        'ikinci instance cikarken birincinin backend\'i olmus');
    console.log('PASS canli test: ikinci instance temiz cikti, birinci ve backend\'i canli');
}

main()
    .catch((e) => { console.error('FAIL', e); process.exitCode = 1; })
    .finally(async () => {
        killTree(first);
        // Helper process'ler userData kilitlerini biraz gec birakir; retry'li sil.
        setTimeout(() => {
            try {
                fs.rmSync(userData, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
            } catch (e) { /* gecici profil artigi kalabilir; test sonucunu etkilemez */ }
            process.exit(process.exitCode || 0);
        }, 800).unref();
    });
