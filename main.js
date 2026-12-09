const { app, BrowserWindow, Menu, Tray, nativeImage, dialog, globalShortcut, ipcMain, screen, shell } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');
const {
    isOwnedWhisperBackend,
    isExpectedBackendResponse,
    listeningPidFromNetstat,
    portListenCheckCommand,
    restrictWindowNavigation,
    restoreWindowBounds,
    createStoreWithRecovery,
    backendDataEnv,
    resolveModelsDir,
    migrateLegacyDataFiles,
} = require('./main_helpers');

// Donanım hızlandırmayı kapat (GPU/CUDA çakışmalarını önlemek için)
app.disableHardwareAcceleration();

// Tek-instance kilidi modulun en basinda 'let' ile durur: uncaughtException
// kilit satirina ulasilmadan once bile calisabilir; TDZ/ReferenceError'a
// dusmemesi icin tanim erkenden yapilir. Yalniz kilidi tutan kopya port
// temizligi/backend spawn yapabilir — ikinci kopyanin quit/crash yolu
// birinci kopyanin backend'ine asla dokunmaz.
let singleInstanceLockHeld = false;

// Ana süreç çökme yakalayıcıları
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception in Main Process:', err);
    // app.exit(1) 'will-quit'i TETIKLEMEZ; Python child'i once dogrudan oldur
    // (port'u henuz acmamis olabilir -> port-bazli temizlik onu kaciririr).
    killChildPython();
    killOrphanedPythonProcesses();
    app.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection in Main Process at:', promise, 'reason:', reason);
});

// Kalici ayarlar (pencere/overlay konumu): bozuk config.json'da (yarim
// yazim/crash) Store kurucusu SyntaxError firlatir; dosyayi .corrupt olarak
// koruyup bir kez yeniden dener, olmazsa null (cagirilar 'if (store)' ile
// guard'li — uygulama kalici ayarsiz da calisir).
let store = createStoreWithRecovery(
    () => new (require('electron-store'))(),
    () => path.join(app.getPath('userData'), 'config.json'),
    (msg) => console.warn(msg),
);

// Ana surec metinleri (tepsi, iletisim kutulari, ipucu): renderer arayuz
// dilini degistirince 'ui-language' ile tablo yollar. Anahtar Turkce metnin
// KENDISI, deger cevirisi; degisken yeri {0}, {1}... Tablo yoksa Turkce kalir.
let uiStrings = Object.create(null);
function formatUiText(table, key, args) {
    const template = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : key;
    return String(template).replace(/\{(\d+)\}/g, (match, i) => (i < args.length ? String(args[i]) : match));
}
function L(key, ...args) {
    return formatUiText(uiStrings, key, args);
}
// Gecersiz tablo (yanlis dil, dizi, string olmayan/asiri uzun kayit) null:
// yok sayilir. Nesne prototipsiz: '__proto__' anahtari prototipi degistiremez.
function sanitizeUiLanguageTable(table) {
    if (!table || typeof table !== 'object' || Array.isArray(table)) return null;
    if (table.language !== 'en' && table.language !== 'tr') return null;
    const raw = table.strings === undefined || table.strings === null ? {} : table.strings;
    if (typeof raw !== 'object' || Array.isArray(raw)) return null;
    const entries = Object.entries(raw);
    if (entries.length > 100) return null;
    const strings = Object.create(null);
    for (const [key, value] of entries) {
        if (typeof value !== 'string' || key.length > 300 || value.length > 300) return null;
        strings[key] = value;
    }
    // Turkce zaten anahtarin kendisi: tablo bos tutulur.
    return { language: table.language, strings: table.language === 'tr' ? Object.create(null) : strings };
}

let mainWindow;
let overlayWindow;
let overlayLocked = false;
let overlayLockShortcut = false;

function syncOverlayTrayState() {
    // Menu durumdan yeniden kurulur (bkz. rebuildTrayMenu).
    if (tray) rebuildTrayMenu();
}

// Modal olmayan uyari: oyun/tam ekran sirasinda iletisim kutusu odagi
// calmasin. Tepsi yoksa yalniz konsola yazilir.
function trayNotice(title, content) {
    console.warn(`${title}: ${content}`);
    if (tray && typeof tray.displayBalloon === 'function') {
        try { tray.displayBalloon({ title, content, noSound: true }); } catch (_) { /* bildirim istege bagli */ }
    }
}

function setOverlayLocked(locked) {
    if (!overlayWindow || overlayWindow.isDestroyed()) return false;
    // Kilit kısayolu alınamadıysa fareyi kilitleme; kullanıcı çıkışsız kalmasın.
    if (locked && !overlayLockShortcut) return false;
    overlayLocked = Boolean(locked);
    overlayWindow.setIgnoreMouseEvents(overlayLocked, {forward: true});
    overlayWindow.setFocusable(!overlayLocked);
    overlayWindow.webContents.send('overlay-state', {locked: overlayLocked, lockShortcut: overlayLockShortcut});
    syncOverlayTrayState();
    return true;
}

ipcMain.handle('overlay-control', (event, action) => {
    const sender = event.sender;
    if (![mainWindow?.webContents, overlayWindow?.webContents].includes(sender)
            || event.senderFrame !== sender.mainFrame) return {success: false};
    if (action === 'open') { createOverlayWindow(); return {success: Boolean(overlayWindow)}; }
    if (action === 'lock') return {success: setOverlayLocked(!overlayLocked), locked: overlayLocked};
    if (action === 'close' && overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
    return {success: true, locked: overlayLocked, lockShortcut: overlayLockShortcut};
});

// APP_TOKEN renderer'a yalniz senkron IPC uzerinden verilir: argv'ye yazmak
// tokeni /proc/<pid>/cmdline ve `ps` uzerinden ayni makinedeki her kullaniciya
// acar; IPC kanali ise yalniz bu uygulamanin pencerelerine ulasir.
ipcMain.on('get-app-token', (event) => {
    // Kanali cagiran renderer bizim pencerelerimizden biri degilse veya frame
    // bizim localhost sayfamiz degilse token verilmez: preload her pencereye
    // takili oldugundan yanlislikla acilan bir uzak icerik anahtari alamaz.
    const ours = [mainWindow, overlayWindow]
        .filter(w => w && !w.isDestroyed())
        .some(w => w.webContents === event.sender);
    let origin = '';
    try {
        // Prefix karsilastirmasi tuzak: 'http://localhost:PORT.evil.host'
        // da prefix'e uyar — origin tam esit olmali.
        origin = new URL((event.senderFrame && event.senderFrame.url) || '').origin;
    } catch (e) { /* bos/bozuk url -> guvenilir degil */ }
    event.returnValue = (ours && origin === `http://localhost:${PORT}`)
        ? APP_TOKEN : '';
});
// 'Verilerim nerede': yalniz bu sabit klasor acilir (renderer yol veremez).
// Paketli modda kullanici verisi, gelistirme modunda proje koku.
ipcMain.handle('open-data-folder', async (event) => {
    let origin = '';
    try {
        origin = new URL((event.senderFrame && event.senderFrame.url) || '').origin;
    } catch (e) { /* bos/bozuk url -> guvenilir degil */ }
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
            || event.senderFrame !== event.sender.mainFrame
            || origin !== `http://localhost:${PORT}`) return {success: false};
    const error = await shell.openPath(app.isPackaged ? app.getPath('userData') : __dirname);
    return {success: !error};
});
ipcMain.on('ui-language', (event, table) => {
    const sender = event.sender;
    if (![mainWindow?.webContents, overlayWindow?.webContents].includes(sender)
            || event.senderFrame !== sender.mainFrame) return;
    const clean = sanitizeUiLanguageTable(table);
    if (!clean) return;
    uiStrings = clean.strings;
    createMenu(); // uygulama menusu da secilen dilde yeniden kurulur
    if (tray) {
        rebuildTrayMenu();
        tray.setToolTip(trayToolTip());
    }
});

let pythonProcess;
let tray;
let trayContextMenu;
let serverReady = false;
let isQuitting = false;
let pythonRestartCount = 0;   // crash-restart sonsuz dongusunu sinirla
let serverReadyRetries = 0;   // checkServerReady sayaci (fonksiyon disinda; sifirlanmasin)
let activeBackendNonce = null;
let backendStableTimer = null;
let globalPttEnabled = false; // opt-in, varsayilan KAPALI (bkz. setGlobalPttEnabled)
let globalPttActive = false;  // toggle durumu: PTT su an acik mi
let overlayToggleShortcut = false; // Ctrl+Shift+O alindi mi (tepside gosterilir)
let mainWindowShownOnce = false;   // ilk gosterim yapildi mi (bkz. reloadMainWindowAfterReady)
let showMainWhenReady = false;     // hazirlik sirasinda ikinci kopya acildi: hazir olunca goster
const APP_TOKEN = crypto.randomBytes(32).toString('hex');

const isDev = (process.env.DEBUG || '').trim() === '*';
const isMac = process.platform === 'darwin';
function readDotEnvValue(name) {
    // Backend python-dotenv ile ayni .env dosyasini okur. Electron PORT'u
    // yalniz process.env'den alirsa .env'deki farkli portta iki taraf ayrisir.
    // python-dotenv (find_dotenv) gibi betigin klasorunden yukari dogru ilk
    // .env'i kullan: paket (dist/.../resources/app) proje kokundeki .env'i bulur.
    try {
        const fs = require('fs');
        let envPath = '';
        for (let dir = __dirname; ; dir = path.dirname(dir)) {
            if (fs.existsSync(path.join(dir, '.env'))) { envPath = path.join(dir, '.env'); break; }
            if (path.dirname(dir) === dir) break;
        }
        if (!envPath) return '';
        const line = fs.readFileSync(envPath, 'utf8')
            .split(/\r?\n/)
            .find((entry) => entry.trim().startsWith(`${name}=`));
        if (!line) return '';
        return line.slice(line.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');
    } catch (e) {
        return '';
    }
}
const configuredPort = process.env.PORT || readDotEnvValue('PORT') || '5000';
const requestedPort = Number.parseInt(configuredPort, 10);
const PORT = Number.isInteger(requestedPort) && requestedPort >= 1 && requestedPort <= 65535
    ? requestedPort
    : 5000;
if (String(PORT) !== String(configuredPort)) {
    console.warn(`Gecersiz PORT=${configuredPort}; 5000 kullaniliyor.`);
}

function killOrphanedPythonProcesses() {
    // Porttaki python'i oldurmek yalniz kilidi tutan kopyanin yetkisi:
    // ikinci instance quit/will-quit sirasinda bir uncaughtException yasarsa
    // birinci instance'in calisan backend'ini oldurmemeli.
    if (!singleInstanceLockHeld) return true;
    const { execSync } = require('child_process');
    let safeToStart = true;
    try {
        const cmd = portListenCheckCommand(process.platform, PORT);
        
        const output = execSync(cmd).toString().trim();
        if (output) {
            console.log(`Port ${PORT} is in use. Cleaning up...`);
            if (process.platform === 'win32') {
                const lines = output.split('\n').map(line => line.trim()).filter(Boolean);
                for (const line of lines) {
                    const pid = listeningPidFromNetstat(line, PORT);
                    if (!pid) continue;
                    // Yalniz python surecini oldur: alakasiz bir uygulama 5000'i
                    // tutuyorsa ASLA dokunma (yanlis surec oldurme riskini onler).
                    let image = '';
                    try {
                        image = execSync(`tasklist /fi "PID eq ${pid}" /nh /fo csv`).toString().toLowerCase();
                    } catch (e) { image = ''; }
                    if (!image.includes('python')) {
                        console.warn(`Port ${PORT} python disi bir surec (${pid}) tarafindan tutuluyor; oldurulmuyor.`);
                        safeToStart = false;
                        continue;
                    }
                    let commandLine = '';
                    try {
                        commandLine = execSync(
                            `powershell.exe -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine"`
                        ).toString().trim();
                    } catch (e) { commandLine = ''; }
                    if (!isOwnedWhisperBackend(commandLine, __dirname)) {
                        console.warn(`Port ${PORT} yabanci bir Python sureci (${pid}) tarafindan tutuluyor; oldurulmuyor.`);
                        safeToStart = false;
                        continue;
                    }
                    console.log(`Killing python process ${pid} listening on port ${PORT}`);
                    execSync(`taskkill /pid ${pid} /f /t`);
                }
            } else {
                const pids = output.split('\n').map(p => p.trim()).filter(p => /^\d+$/.test(p) && p !== '0');
                for (const pid of pids) {
                    let commandLine = '';
                    try { commandLine = execSync(`ps -p ${pid} -o command=`).toString().trim(); } catch (e) { commandLine = ''; }
                    if (!isOwnedWhisperBackend(commandLine, __dirname)) {
                        console.warn(`Port ${PORT} yabanci bir surec (${pid}) tarafindan tutuluyor; oldurulmuyor.`);
                        safeToStart = false;
                        continue;
                    }
                    console.log(`Killing Whisper python process ${pid} listening on port ${PORT}`);
                    execSync(`kill -9 ${pid}`);
                }
            }
        }
    } catch (e) {
        // Port is not in use or netstat failed, ignore
    }
    return safeToStart;
}

function killChildPython() {
    // Spawn ettigimiz Python child'ini DOGRUDAN oldur (port-bazli temizlikten farkli:
    // child portu henuz acmamis olsa bile yakalar). will-quit ve uncaughtException paylasir.
    if (!pythonProcess || !pythonProcess.pid) return;
    try {
        if (process.platform === 'win32') {
            const { spawnSync } = require('child_process');
            spawnSync('taskkill', ['/pid', String(pythonProcess.pid), '/f', '/t']);
        } else {
            pythonProcess.kill('SIGTERM');
        }
    } catch (e) {
        console.error('Error killing child Python:', e);
    }
}

let cachedPythonCommand = null;
function getPythonCommand() {
    const fs = require('fs');
    const { execFileSync } = require('child_process');
    if (cachedPythonCommand) return cachedPythonCommand;
    const requiredImports = "import importlib.util,sys; sys.exit(0 if all(importlib.util.find_spec(m) for m in ('flask','flask_socketio','webrtcvad','pyaudiowpatch','numpy','scipy','requests','faster_whisper')) else 1)";
    const usabilityCache = new Map();
    const isUsablePython = (cmd) => {
        if (usabilityCache.has(cmd)) return usabilityCache.get(cmd);
        try {
            execFileSync(cmd, ['-c', requiredImports], { stdio: 'ignore', timeout: 5000 });
            cachedPythonCommand = cmd;
            usabilityCache.set(cmd, true);
            return true;
        } catch (e) {
            usabilityCache.set(cmd, false);
            return false;
        }
    };

    // Acikca verilen Python her seyden once gelir.
    // Backend .env'i okudugu gibi WHISPER_PYTHON da .env'den verilebilir.
    const explicitPython = process.env.WHISPER_PYTHON || readDotEnvValue('WHISPER_PYTHON');
    if (explicitPython && fs.existsSync(explicitPython) && isUsablePython(explicitPython)) {
        return explicitPython;
    }

    // Gelistirme kokundeki venv'i ve dist/resources/app'ten yukariya dogru
    // cikarken bulunabilecek proje venv'ini ara. Boylece repo icinde uretilen
    // portable paket, bagimliliklari eksik global Python'a yanlislikla dusmez.
    const searchRoots = [];
    let searchDir = __dirname;
    for (let depth = 0; depth < 6; depth += 1) {
        searchRoots.push(searchDir);
        const parent = path.dirname(searchDir);
        if (parent === searchDir) break;
        searchDir = parent;
    }
    const venvCandidates = [];
    for (const root of searchRoots) {
        venvCandidates.push(
            path.join(root, '.venv', 'Scripts', 'python.exe'),
            path.join(root, '.venv', 'bin', 'python'),
            path.join(root, 'venv', 'Scripts', 'python.exe'),
            path.join(root, 'venv', 'bin', 'python'),
        );
    }
    for (const p of venvCandidates) {
        try {
            if (fs.existsSync(p) && isUsablePython(p)) return p;
        } catch (e) { /* yok say */ }
    }

    // PATH'te yalniz surumu degil, uygulamanin temel bagimliliklarini da dogrula.
    for (const cmd of ['python', 'python3', 'py']) {
        if (isUsablePython(cmd)) return cmd;
    }
    return null;
}

function createWindow() {
    const savedWindowState = store ? store.get('windowState') : null;
    const bounds = restoreWindowBounds(savedWindowState, screen.getAllDisplays(), screen.getPrimaryDisplay(), {
        width: 1400, height: 900, minWidth: 800, minHeight: 600,
    });

    mainWindow = new BrowserWindow({
        ...bounds,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js'),
            // Token preload'a 'get-app-token' senkron IPC'siyle tasinir; backend
            // HTML'e gommedigimiz icin `curl localhost:PORT/` ile calinamaz.
            // Tepsideyken de zamanlayicilar (otomatik cevap) yavaslatilmasin.
            backgroundThrottling: false,
        },
        icon: path.join(__dirname, 'assets', 'icon.ico'),
        show: false
    });

    // Izinli yardim linkleri (HF/DeepL) sistem tarayicisinda acilir.
    restrictWindowNavigation(mainWindow.webContents, `http://localhost:${PORT}`, url => shell.openExternal(url));

    // Simge durumunda/gizliyken isMaximized platforma gore degisebilir.
    let windowIsMaximized = savedWindowState?.isMaximized === true;
    mainWindow.on('maximize', () => { windowIsMaximized = true; });
    mainWindow.on('unmaximize', () => { windowIsMaximized = false; });
    // Buyutme gizli pencereyi de gosterir; ilk gosterime kadar beklet.
    mainWindow.once('show', () => {
        mainWindowShownOnce = true;
        if (savedWindowState?.isMaximized === true) mainWindow.maximize();
    });

    // Tepsiye gizlemeden once normal boyutu ve buyutme durumunu kaydet.
    mainWindow.on('close', (event) => {
        if (store) {
            store.set('windowState', {
                ...mainWindow.getNormalBounds(),
                isMaximized: windowIsMaximized,
            });
        }
        // Tray varsa kapatma X'i pencereyi tepsiye gizler (uygulama arka planda
        // calismaya devam eder). Tray ikonu yuklenemediyse pencereyi geri
        // getirecek tepsi simgesi olmayacagi icin normal kapanisa izin ver.
        if (!isQuitting && tray) {
            event.preventDefault();
            mainWindow.hide();
        } else if (!isQuitting) {
            isQuitting = true;
        }
    });

    // Start Python process
    startPythonServer();

    // Arayüz çökme dinleyicileri
    mainWindow.webContents.on('render-process-gone', (event, details) => {
        console.error('Renderer process gone:', details);
        dialog.showErrorBox(L('Arayüz Çöktü'), L('Arayüz süreci beklenmedik şekilde sonlandı (Sebep: {0}). Uygulama kapatılacak.', details.reason));
        app.quit();
    });

    mainWindow.on('unresponsive', () => {
        console.warn('Window became unresponsive');
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
        // Tepsi yoksa ana pencereyi kapatmak uygulamayi kapatmak demektir;
        // acik overlay 'window-all-closed'i engelleyip backend'i sahipsiz
        // (crash-restart'i kapali) birakmasin.
        if (!tray && overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.close();
    });

    // Show window when ready
    mainWindow.once('ready-to-show', () => {
        if (serverReady && mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
        }
    });

    createMenu();
    createTray();

    // NOT: Ctrl+Shift+I icin ONCEDEN buraya bir globalShortcut.register cagrisi
    // vardi. globalShortcut SISTEM GENELINDEDIR — bu uygulama arka planda/
    // odak disindayken bile calisir ve baska programlardaki (tarayici, IDE vb.)
    // AYNI DevTools kisayolunu gasp ederdi. Menudeki 'Dev Tools' ogesi zaten ayni
    // tuş bileşimini (Ctrl+Shift+I) pencere-kapsamli accelerator olarak sagliyor
    // (bkz. createMenu()) — global kayda gerek yok.
}

// ─────────────────────────────────────────────────────────────────────────
// Mini overlay penceresi: cercevesiz, her zaman ustte, ana pencereden BAGIMSIZ
// kucuk bir BrowserWindow. /overlay route'unu yukler (bkz. buyedektir.py) —
// aninin transkript+ceviri+AI okunus onerisini gosterir; kullanicinin gorusme/
// oyun sirasinda tam pencereye gecmeden goz atmasi icindir.
// ─────────────────────────────────────────────────────────────────────────
function createOverlayWindow() {
    if (!serverReady) {
        // Kisayol (Ctrl+Shift+O/F1) oyun icinden de basilir: modal kutu yerine tepsi bildirimi.
        trayNotice(L('Sunucu Hazır Değil'), L('Overlay açmadan önce ana pencerenin yüklenmesini bekleyin.'));
        return;
    }
    if (overlayWindow && !overlayWindow.isDestroyed()) {
        setOverlayLocked(false);
        overlayWindow.showInactive();
        syncOverlayTrayState();
        return;
    }
    overlayWindow = null;

    const savedOverlayState = store ? store.get('overlayState') : null;
    const bounds = restoreWindowBounds(savedOverlayState, screen.getAllDisplays(), screen.getPrimaryDisplay(), {
        width: 520, height: 240, minWidth: 320, minHeight: 220, bottomMargin: 48,
    });

    overlayWindow = new BrowserWindow({
        ...bounds,
        frame: false,
        alwaysOnTop: true,
        transparent: true,
        skipTaskbar: true,
        resizable: true,
        show: false,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js'),
            // Kisayolla gelen kalip kullanici tiklamasi olmadan seslendirilir.
            autoplayPolicy: 'no-user-gesture-required',
        }
    });
    overlayLocked = false;
    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    overlayLockShortcut = globalShortcut.register('CommandOrControl+Shift+L', () => setOverlayLocked(!overlayLocked));

    restrictWindowNavigation(overlayWindow.webContents, `http://localhost:${PORT}`);
    overlayWindow.webContents.on('did-finish-load', () => {
        // 'show' aninda sayfa yukleniyorsa oyun tusu durumu kaybolmustu.
        notifyOverlayGameKeys();
        const command = takePendingOverlayCommand();
        if (!command || !overlayWindow || overlayWindow.isDestroyed()) return;
        overlayWindow.webContents.send('overlay-command', command);
    });
    // Yukleme basarisizsa bekleyen komut dakikalar sonra (yeniden yuklemede)
    // kendiliginden calmasin.
    overlayWindow.webContents.on('did-fail-load', (_event, _code, _desc, _url, isMainFrame) => {
        if (isMainFrame !== false) pendingOverlayCommand = null;
    });
    // Overlay renderer'i coker/oldurulurse geride bos, her zaman ustte bir
    // pencere kalmasin: pencere yok edilir ('closed' kisayollari ve durumu
    // temizler); kullanici Ctrl+Shift+O ile yeniden acabilir.
    const createdOverlay = overlayWindow;
    overlayWindow.webContents.on('render-process-gone', (_event, details) => {
        console.error('Overlay renderer process gone:', details);
        if (!createdOverlay.isDestroyed()) createdOverlay.destroy();
    });
    // Oyun tuslari yalniz overlay gorunurken sistem genelinde tutulur.
    overlayWindow.on('show', registerOverlayGameKeys);
    overlayWindow.on('hide', unregisterOverlayGameKeys);
    overlayWindow.loadURL(`http://localhost:${PORT}/overlay`);
    overlayWindow.once('ready-to-show', () => {
        if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.showInactive();
    });

    overlayWindow.on('close', () => {
        if (store && overlayWindow) {
            store.set('overlayState', {
                width: overlayWindow.getBounds().width,
                height: overlayWindow.getBounds().height,
                x: overlayWindow.getBounds().x,
                y: overlayWindow.getBounds().y
            });
        }
    });
    overlayWindow.on('closed', () => {
        // Kapanma gecikirken yeni overlay acildiysa onun durumuna dokunma.
        if (overlayWindow && overlayWindow !== createdOverlay && !overlayWindow.isDestroyed()) return;
        if (overlayLockShortcut) globalShortcut.unregister('CommandOrControl+Shift+L');
        overlayLockShortcut = false;
        overlayLocked = false;
        overlayWindow = null;
        pendingOverlayCommand = null;
        unregisterOverlayGameKeys();
        syncOverlayTrayState();
    });
    syncOverlayTrayState();
}

function toggleOverlayWindow() {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.close();
    } else {
        overlayWindow = null;
        createOverlayWindow();
    }
}

// ─────────────────────────────────────────────────────────────────────────
// "Anlamadim / tekrar eder misin" kisayolu: overlay'i acar veya one getirir
// ve overlay hedef dildeki kalibi buyuk okunusla gosterip seslendirir.
// Komut overlay sayfasina preload IPC'si ('overlay-command') ile gider.
// Yeni acilan overlay henuz yuklenmediyse komut 'did-finish-load'a kadar
// bekletilir. Acik overlay'de oyun kilidi BOZULMAZ (createOverlayWindow
// mevcut pencerede kilidi acar; burada yalniz one getirilir).
// ─────────────────────────────────────────────────────────────────────────
const REPEAT_PHRASE_ACCELERATOR = 'CommandOrControl+Shift+F1';
const OVERLAY_COMMAND_TTL_MS = 5000;
let repeatPhraseShortcut = false;
let repeatPhraseEnabled = null; // null: henuz store'dan okunmadi; varsayilan ACIK

// Tercih diger tepsi tercihleri gibi store'da saklanir (yalniz acikca false ise kapali).
function isRepeatPhraseEnabled() {
    if (repeatPhraseEnabled === null) {
        repeatPhraseEnabled = !(store && store.get('repeatPhraseShortcut') === false);
    }
    return repeatPhraseEnabled;
}

function registerRepeatPhraseShortcut() {
    repeatPhraseShortcut = globalShortcut.register(REPEAT_PHRASE_ACCELERATOR, showRepeatPhrase);
    if (!repeatPhraseShortcut) {
        console.warn(`${REPEAT_PHRASE_ACCELERATOR} kisayolu alinamadi; tepsi menusunden kullanilabilir.`);
    }
}

function setRepeatPhraseEnabled(enabled) {
    repeatPhraseEnabled = Boolean(enabled);
    if (store) store.set('repeatPhraseShortcut', repeatPhraseEnabled);
    if (repeatPhraseEnabled) {
        if (!repeatPhraseShortcut) registerRepeatPhraseShortcut();
    } else {
        if (repeatPhraseShortcut) globalShortcut.unregister(REPEAT_PHRASE_ACCELERATOR);
        repeatPhraseShortcut = false;
    }
}
let pendingOverlayCommand = null;

// Bekleyen komutu al ve sil; ~5 sn'den eskiyse (yavas/basarisiz yukleme)
// sesli kalip artik baglamsiz olur, atilir.
function takePendingOverlayCommand() {
    const command = pendingOverlayCommand;
    pendingOverlayCommand = null;
    if (!command || Date.now() - command.sentAt > OVERLAY_COMMAND_TTL_MS) return null;
    return command;
}

function sendOverlayCommand(rawCommand) {
    // Overlay de ayni damgayla gec gelen komutu yok sayar.
    const command = { ...rawCommand, sentAt: Date.now() };
    if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.showInactive();
        overlayWindow.moveTop();
        if (overlayWindow.webContents.isLoading()) {
            pendingOverlayCommand = command;
        } else {
            overlayWindow.webContents.send('overlay-command', command);
        }
        return;
    }
    pendingOverlayCommand = command;
    createOverlayWindow();
    // Sunucu hazir degilse pencere acilmadi; bayat komut sonra calismasin.
    if (!overlayWindow) pendingOverlayCommand = null;
}

function showRepeatPhrase() {
    sendOverlayCommand({ type: 'repeat-phrase' });
}

// ─────────────────────────────────────────────────────────────────────────
// Overlay oyun tuslari (istege bagli, varsayilan KAPALI): overlay showInactive
// ile acildigi icin odak almaz; oyundayken 1-4/Bosluk ona ulasmaz. Bu global
// kisayollar YALNIZ overlay gorunurken kayitlidir. Varsayilan kapali, cunku
// Ctrl+Shift+1..5 baska uygulamalarda (or. Excel sayi bicimleri) kullanilir;
// overlay acikken bunlari sessizce gasp etmek surpriz olurdu.
// ─────────────────────────────────────────────────────────────────────────
const OVERLAY_GAME_KEYS = [
    ['CommandOrControl+Shift+1', { type: 'zoom-option', index: 0 }],
    ['CommandOrControl+Shift+2', { type: 'zoom-option', index: 1 }],
    ['CommandOrControl+Shift+3', { type: 'zoom-option', index: 2 }],
    ['CommandOrControl+Shift+4', { type: 'zoom-option', index: 3 }],
    ['CommandOrControl+Shift+5', { type: 'next-group' }],
    // Kilitte tiklama oyuna gider: cevap isteme ve buyutulmus secenegi
    // onaylama da tusla yapilabilsin.
    ['CommandOrControl+Shift+0', { type: 'request-answer' }],
    // 9 sik cumle seridine ait (7-9); 'Söyledim' bu yuzden 6'da.
    ['CommandOrControl+Shift+6', { type: 'said-zoomed' }],
    // Kilitte de sik cumleler: 7-9 seridin 1.-3. cumlesini buyutup seslendirir.
    ['CommandOrControl+Shift+7', { type: 'said-phrase', index: 0 }],
    ['CommandOrControl+Shift+8', { type: 'said-phrase', index: 1 }],
    ['CommandOrControl+Shift+9', { type: 'said-phrase', index: 2 }],
];
let overlayGameKeysEnabled = null; // null: henuz store'dan okunmadi
let overlayGameKeysRegistered = [];
let overlayGameKeysFailed = [];    // alinamayanlar; her 'show'da yeniden denenir

function isOverlayGameKeysEnabled() {
    if (overlayGameKeysEnabled === null) {
        overlayGameKeysEnabled = Boolean(store && store.get('overlayGameKeys') === true);
    }
    return overlayGameKeysEnabled;
}

function sendOverlayKeyCommand(command) {
    // Kisayol overlay acmaz; yalniz gorunur ve yuklu overlay'e gider.
    if (!overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()
            || overlayWindow.webContents.isLoading()) return;
    overlayWindow.webContents.send('overlay-command', { ...command, sentAt: Date.now() });
}

// Tepside alinamayan tuslari gosteren pasif satir (kismi kayit sessiz kalmasin).
function syncOverlayGameKeysTray() {
    if (tray) rebuildTrayMenu();
}

function registerOverlayGameKeys() {
    if (!isOverlayGameKeysEnabled()
            || !overlayWindow || overlayWindow.isDestroyed() || !overlayWindow.isVisible()) return;
    // Yalniz eksikler denenir: once alinamayan tus baska uygulama birakinca alinir.
    const failed = [];
    for (const [accelerator, command] of OVERLAY_GAME_KEYS) {
        if (overlayGameKeysRegistered.includes(accelerator)) continue;
        if (globalShortcut.register(accelerator, () => sendOverlayKeyCommand(command))) {
            overlayGameKeysRegistered.push(accelerator);
        } else {
            failed.push(accelerator);
        }
    }
    overlayGameKeysFailed = failed;
    if (failed.length) console.warn(`Overlay oyun tuslari alinamadi: ${failed.join(', ')}`);
    syncOverlayGameKeysTray();
    notifyOverlayGameKeys();
}

// Overlay kilitteki 'N secenek hazir' isaretinde tus ipucunu yalniz
// Ctrl+Shift+1 gercekten alindiysa gosterir; durum overlay-command ile gider.
function notifyOverlayGameKeys() {
    sendOverlayKeyCommand({
        type: 'game-keys',
        on: isOverlayGameKeysEnabled() && overlayGameKeysRegistered.includes('CommandOrControl+Shift+1'),
    });
}

function unregisterOverlayGameKeys() {
    for (const accelerator of overlayGameKeysRegistered) globalShortcut.unregister(accelerator);
    overlayGameKeysRegistered = [];
    // Overlay gizli/kapaliyken tepside eski 'alinamayan tus' uyarisi kalmasin;
    // bir sonraki 'show' yeniden dener.
    if (overlayGameKeysFailed.length) {
        overlayGameKeysFailed = [];
        syncOverlayGameKeysTray();
    }
}

function setOverlayGameKeysEnabled(enabled) {
    overlayGameKeysEnabled = Boolean(enabled);
    if (store) store.set('overlayGameKeys', overlayGameKeysEnabled);
    if (!overlayGameKeysEnabled) {
        unregisterOverlayGameKeys();
        overlayGameKeysFailed = [];
        syncOverlayGameKeysTray();
        notifyOverlayGameKeys();
        return;
    }
    registerOverlayGameKeys();
    const visible = overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible();
    if (visible && !overlayGameKeysRegistered.length) {
        dialog.showErrorBox(L('Kısayol Kaydedilemedi'),
            L('Ctrl+Shift+0–9 başka bir uygulama tarafından kullanılıyor olabilir.'));
    }
}

// ─────────────────────────────────────────────────────────────────────────
// Global Push-to-Talk (opt-in, varsayilan KAPALI).
//
// ONEMLI TASARIM NOTU: Uygulama icindeki MEVCUT PTT (Ctrl/Alt BASILI TUTMA)
// yalniz Electron penceresi ODAKTAYKEN calisir (renderer'daki DOM keydown/
// keyup dinleyicileri). Electron'un globalShortcut API'si ise sistem genelinde
// TEK BASISTA tetiklenen "accelerator"lardir — global bir "tus birakildi"
// olayi YOKTUR; yani ayni "basili tut" davranisini baska bir uygulamaya
// (oyun/goruntulu gorusme) odaklanmisken BIREBIR tasimak Electron'da mumkun
// degildir. Bu yuzden global PTT AYRI bir ac/kapa (toggle) mekanizmasi olarak
// uygulandi: kisayola HER basista PTT acilir/kapanir, basili tutmaya gerek
// yoktur. Varsayilan KAPALI (tepsi menusunden acilir); secilen tus kombi-
// nasyonu (Ctrl+Shift+Space) yaygin uygulama kisayollariyla celisme riskini
// azaltmak icin bilerek sıradışı secildi ama HER oyun/uygulamada CAKISMAYACAGI
// GARANTI EDILEMEZ — kullanici kendi ortaminda test etmeli.
const GLOBAL_PTT_ACCELERATOR = 'CommandOrControl+Shift+Space';
let globalPttRequestSerial = 0;

function sendPttRequest(active) {
    const { net } = require('electron');
    const serial = ++globalPttRequestSerial;
    const fail = (message) => {
        if (serial !== globalPttRequestSerial || isQuitting) return;
        globalPttActive = false;
        if (tray) tray.setToolTip(trayToolTip());
        // İlk isteğin backend'de uygulanıp yalnız yanıtının kaybolduğu durumda
        // PTT açık kalmasın; daha yeni sequence ile telafi stop'u gönder.
        try {
            const stopSerial = ++globalPttRequestSerial;
            const recovery = net.request({
                method: 'POST', url: `http://localhost:${PORT}/api/ptt`
            });
            recovery.setHeader('Content-Type', 'application/json');
            recovery.setHeader('X-Whisper-Token', APP_TOKEN);
            recovery.on('error', () => {});
            recovery.end(JSON.stringify({
                active: false, source: 'global', sequence: stopSerial
            }));
        } catch (_) { /* Uygulama kapaniyorsa telafi de gonderilemeyebilir. */ }
        // Backend hazir degilken (baslangic/yeniden baslatma) modal kutu acilmaz.
        if (serverReady) dialog.showErrorBox(L('Yakalama PTT'), message);
        else trayNotice(L('Yakalama PTT'), message);
    };
    try {
        const request = net.request({
            method: 'POST',
            url: `http://localhost:${PORT}/api/ptt`
        });
        request.setHeader('Content-Type', 'application/json');
        request.setHeader('X-Whisper-Token', APP_TOKEN);
        let settled = false;
        const timeout = setTimeout(() => {
            if (settled) return;
            settled = true;
            request.abort();
            fail(L('Ses yakalama sunucusu 5 saniyede yanıt vermedi.'));
        }, 5000);
        request.on('error', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            fail(L('Ses yakalama sunucusuna ulaşılamadı.'));
        });
        request.on('response', response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(Buffer.from(chunk)));
            // Backend yanit akarken coker/baglantiyi keserse IncomingMessage
            // 'error' yayar; dinleyicisiz 'error' ana sureci uncaughtException
            // ile tamamen kapatirdi.
            response.on('error', () => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                fail(L('PTT yanıtı yarıda kesildi.'));
            });
            response.on('end', () => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                try {
                    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                    if (!data.success) fail(data.error || L('PTT isteği uygulanamadı.'));
                } catch (_) { fail(L('PTT yanıtı okunamadı.')); }
            });
        });
        request.end(JSON.stringify({ active, source: 'global', sequence: serial }));
    } catch (err) {
        console.error('Global PTT istegi gonderilemedi:', err);
        fail(L('PTT isteği gönderilemedi.'));
    }
}

function toggleGlobalPtt() {
    globalPttActive = !globalPttActive;
    sendPttRequest(globalPttActive);
    if (tray) {
        tray.setToolTip(trayToolTip());
    }
}

function setGlobalPttEnabled(enabled) {
    if (enabled === globalPttEnabled) return;
    if (enabled) {
        const ok = globalShortcut.register(GLOBAL_PTT_ACCELERATOR, toggleGlobalPtt);
        if (!ok) {
            dialog.showErrorBox(L('Kısayol Kaydedilemedi'),
                L('{0} kısayolu başka bir uygulama tarafından kullanılıyor olabilir.', GLOBAL_PTT_ACCELERATOR));
            return;
        }
        globalPttEnabled = true;
    } else {
        globalShortcut.unregister(GLOBAL_PTT_ACCELERATOR);
        globalPttEnabled = false;
        if (globalPttActive) {
            globalPttActive = false;
            sendPttRequest(false); // acik kalmis bir PTT'yi kapatarak birak
        }
    }
}

function startPythonServer() {
    // Crash backoff zamanlayicisi kapanis basladiktan sonra tetiklenebilir.
    if (isQuitting) return;
    // Port 5000'i işgal eden eski yetim süreçleri temizle
    serverReady = false;
    serverReadyRetries = 0;
    const backendNonce = crypto.randomBytes(24).toString('hex');
    activeBackendNonce = backendNonce;
    if (!killOrphanedPythonProcesses()) {
        isQuitting = true;
        dialog.showErrorBox(
            L('Port Kullanımda'),
            L('Port {0} başka bir uygulama tarafından kullanılıyor. Whisper Pro güvenlik nedeniyle o uygulamaya bağlanmadı.', PORT)
        );
        app.quit();
        return;
    }

    const cmd = getPythonCommand();
    if (!cmd) {
        isQuitting = true;
        dialog.showErrorBox(
            L('Python Bağımlılıkları Bulunamadı'),
            L('Whisper Pro için gerekli Python ortamı bulunamadı. Proje içindeki .venv klasörünü koruyun veya WHISPER_PYTHON ile doğru python.exe yolunu belirtin.')
        );
        app.quit();
        return;
    }
    console.log(`Starting Python: ${cmd} buyedektir.py`);

    // Paketli modda kisisel veriler (dokum, durum, konusmaci, kalip deposu,
    // log) userData'ya, modeller yerel klasore gider; build/dist paylasimi
    // onlari silmez/sizdirmaz. Gelistirme modunda bos: proje koku korunur.
    // Eski paket ici dosyalar backend baslamadan once bir kez tasinir.
    const dataEnv = backendDataEnv({
        isPackaged: app.isPackaged,
        dataDir: app.isPackaged ? app.getPath('userData') : '',
        modelsDir: app.isPackaged
            ? resolveModelsDir({appDir: __dirname, localAppData: process.env.LOCALAPPDATA}) : '',
        env: process.env,
        readEnv: readDotEnvValue,
    });
    migrateLegacyDataFiles({
        isPackaged: app.isPackaged, appDir: __dirname, overrides: dataEnv,
        warn: (msg) => console.warn(msg),
    });

    pythonProcess = spawn(cmd, [path.join(__dirname, 'buyedektir.py'), '--whisper-electron-child'], {
        cwd: __dirname,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: false,
        // Electron'un kontrol ettigi port ile Flask'in dinledigi port kesin
        // ayni olsun; .env/process.env oncelik farki sessiz startup asmasin.
        env: {
            ...process.env,
            ...dataEnv,
            PORT: String(PORT),
            // Backend yalniz yerelde dinler; ortam/.env HOST'u disari acamaz.
            HOST: '127.0.0.1',
            WHISPER_APP_TOKEN: APP_TOKEN,
            WHISPER_BACKEND_NONCE: backendNonce,
        }
    });

    if (!pythonProcess.pid) {
        isQuitting = true;  // async 'error' eventi cift dialog/quit yapmasin (asagi bak)
        dialog.showErrorBox(L('Error'), L('Failed to start Flask server. Make sure Python is installed.'));
        app.quit();
        return;
    }

    pythonProcess.stdout.on('data', (data) => {
        if (isDev) console.log(`[Flask] ${data.toString().trim()}`);
    });

    pythonProcess.stderr.on('data', (data) => {
        console.error(`[Flask Error] ${data.toString().trim()}`);
    });

    pythonProcess.on('error', (err) => {
        if (isQuitting) return;  // !pid dali zaten ele aldiysa tekrar dialog/quit yapma
        console.error('Failed to start Python process:', err);
        isQuitting = true;
        dialog.showErrorBox(L('Error'), L('Failed to start server: {0}', err.message));
        app.quit();
    });

    pythonProcess.on('close', (code) => {
        // Hazirliktan once cokmusse ortam yeniden kontrol edilmeli.
        if (!serverReady) cachedPythonCommand = null;
        console.log(`Python process exited with code ${code}`);
        pythonProcess = null;
        serverReady = false;
        activeBackendNonce = null;
        if (backendStableTimer) {
            clearTimeout(backendStableTimer);
            backendStableTimer = null;
        }
        // Backend cokunce onun PTT durumu da sifirlanir. Main-process bayragi acik
        // kalirsa yeniden baslatilan backend'e ilk kisayol ters komut gonderirdi.
        globalPttActive = false;
        if (tray) tray.setToolTip(trayToolTip());
        if (!isQuitting && mainWindow) {
            if (pythonRestartCount < 3) {
                pythonRestartCount++;
                console.warn(`Flask kapandi (code ${code}); yeniden baslatiliyor (${pythonRestartCount}/3)...`);
                // Artan gecikme (backoff): tight crash-restart dongusunu onler
                setTimeout(startPythonServer, 1500 * pythonRestartCount);
            } else {
                dialog.showErrorBox(L('Server Error'),
                    L('Flask sunucusu tekrar tekrar cokuyor (3 deneme asildi). Python kurulumu/bagimliliklarini kontrol edin.'));
                isQuitting = true;
                app.quit();
            }
        }
    });

    // Ilk acilista oldugu gibi crash sonrasi spawn'da da hazirligi izle.
    checkServerReady(backendNonce);
}

// Backend hazir: arayuz yeni backend'e yeniden yuklenir. Pencere yalniz ILK
// acilista gosterilir; crash-restart sonrasi tepsideki/arkadaki pencere one
// firlayip oyunu tam ekrandan dusurmesin.
function reloadMainWindowAfterReady() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.loadURL(`http://localhost:${PORT}`);
    if (!mainWindowShownOnce || showMainWhenReady) mainWindow.show();
    showMainWhenReady = false;
}

function checkServerReady(expectedNonce, deadline = Date.now() + 60000) {
    if (isQuitting || expectedNonce !== activeBackendNonce) return;
    const { net } = require('electron');
    const request = net.request(`http://localhost:${PORT}/api/check_models`);
    request.setHeader('X-Whisper-Token', APP_TOKEN);
    // Deneme sayisina ek olarak duvar saati siniri var; askida HTTP de sinirli.
    // Soguk acilista
    // backend importlari (torch/faster-whisper) 40-50sn surebiliyor; eski 15sn
    // siniri bu durumda uygulamayi "baglanilamadi" deyip kapatiyordu.
    const maxRetries = 120;
    let settled = false;
    const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        request.abort();
        retryOrFail(L('Flask hazirlik istegi zaman asimina ugradi (60 sn).'));
    }, Math.max(1, Math.min(5000, deadline - Date.now())));

    const retryOrFail = (message) => {
        if (isQuitting || expectedNonce !== activeBackendNonce) return;
        serverReadyRetries++;
        if (serverReadyRetries < maxRetries && Date.now() < deadline) {
            setTimeout(() => checkServerReady(expectedNonce, deadline), 500);
        } else {
            dialog.showErrorBox(L('Connection Error'), message);
            app.quit();
        }
    };

    request.on('response', (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        // Yanit akarken backend cokerse 'error' gelir; dinleyicisiz kalirsa
        // uncaughtException tum uygulamayi kapatir, crash-restart'a hic ulasilmaz.
        response.on('error', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            retryOrFail(L('Flask hazirlik yaniti yarida kesildi.'));
        });
        response.on('end', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            if (isQuitting || expectedNonce !== activeBackendNonce) return;
            let payload = null;
            try {
                payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch (e) {
                payload = null;
            }

            if (isExpectedBackendResponse(response.statusCode, payload, expectedNonce)) {
                console.log('Flask server is ready!');
                serverReady = true;
                serverReadyRetries = 0;
                // 30sn ayakta kalan backend'i saglikli say. Boylece aralikli cokmeler
                // omur boyu birikmez, fakat hizli crash-loop yine 3 denemede kesilir.
                const readyProcess = pythonProcess;
                if (backendStableTimer) clearTimeout(backendStableTimer);
                backendStableTimer = setTimeout(() => {
                    if (pythonProcess === readyProcess && serverReady) pythonRestartCount = 0;
                    backendStableTimer = null;
                }, 30000);
                reloadMainWindowAfterReady();
            } else {
                retryOrFail(L(
                    'Port {0} beklenen Whisper backend kimliğini vermiyor (statü {1}). Başka bir uygulama bu portu tutuyor olabilir.',
                    PORT, response.statusCode
                ));
            }
        });
    });

    request.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        retryOrFail(
            L('Flask sunucusuna bağlanılamadı (60 sn). Python ve bağımlılıkları kontrol edin.')
        );
    });

    request.end();
}

function createMenu() {
    const template = [
        {
            label: L('Dosya'),
            submenu: [
                {
                    label: L('Çıkış'),
                    accelerator: 'CmdOrCtrl+Q',
                    click: () => {
                        isQuitting = true;
                        app.quit();
                    }
                }
            ]
        },
        {
            label: L('Görünüm'),
            submenu: [
                {
                    label: L('Pencereyi Göster/Gizle'),
                    accelerator: 'CmdOrCtrl+H',
                    click: () => {
                        if (!mainWindow || mainWindow.isDestroyed()) return;
                        if (mainWindow.isVisible()) {
                            mainWindow.hide();
                        } else {
                            mainWindow.show();
                        }
                    }
                },
                {
                    label: L('Oyun Çevirisi Göster/Gizle (Ctrl+Shift+O)'),
                    click: () => toggleOverlayWindow()
                },
                { type: 'separator' },
                {
                    label: L('Yenile'),
                    accelerator: 'CmdOrCtrl+R',
                    click: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload(); }
                },
                { type: 'separator' },
                {
                    label: L('Geliştirici Araçları'),
                    accelerator: isDev ? 'F12' : 'Ctrl+Shift+I',
                    click: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.toggleDevTools(); }
                }
            ]
        },
        {
            label: L('Yardım'),
            submenu: [
                {
                    label: L('Hakkında'),
                    click: () => {
                        if (!mainWindow || mainWindow.isDestroyed()) return;
                        dialog.showMessageBox(mainWindow, {
                            type: 'info',
                            title: L('About Whisper Pro'),
                            message: 'Whisper Pro',
                            detail: L('Speech-to-Text with AI\nVersion 1.0.0')
                        });
                    }
                }
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

// assets/tray-icon.ico yoksa/bozuksa kullanilan gomulu 16x16 yedek simge.
const FALLBACK_TRAY_ICON_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAPElEQVR4nGNgoAXwmnDzPzZMkWaiDCGkGa8hxGrGagipmjEMGTWACgZQHI0M1EhIxBqCVzMhQ4jSTCoAAI4bpIgyrjijAAAAAElFTkSuQmCC';

function resolveTrayIcon() {
    try {
        const image = nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray-icon.ico'));
        if (image && !image.isEmpty()) return image;
    } catch (e) {
        console.warn('Tray icon could not be read, using fallback:', e && e.message);
    }
    return nativeImage.createFromDataURL(FALLBACK_TRAY_ICON_DATA_URL);
}

function createTray() {
    try {
        tray = new Tray(resolveTrayIcon());
    } catch (e) {
        // Simge/Tray olusmazsa uygulama tepsisiz devam eder.
        tray = null;
        console.warn('Tray could not be created, continuing without tray:', e && e.message);
        return;
    }

    rebuildTrayMenu();

    tray.on('click', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
            mainWindow.hide();
        } else {
            openMainWindow();
        }
    });

    tray.setToolTip(trayToolTip());
}

function openMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
}

// Tepsi menusu sablonu SAF: yalniz verilen durum ve eylemlerden uretilir.
// Windows'ta MenuItem.label/visible yerinde degistirilince yansimayabilir;
// bu yuzden durum her degistiginde menu bastan kurulur (rebuildTrayMenu).
// t: cevirici (L); verilmezse Turkce anahtar {0} doldurularak kullanilir.
function trayMenuTemplate(state, actions, t = (key, ...args) => String(key).replace(/\{(\d+)\}/g, (m, i) => (i < args.length ? String(args[i]) : m))) {
    const failed = state.gameKeysEnabled ? state.gameKeysFailed : [];
    return [
        { label: t('Open'), click: actions.openMain },
        { label: t('Settings'), click: actions.openSettings },
        { type: 'separator' },
        {
            id: 'mini-overlay',
            label: t('Mini Overlay Göster/Gizle'),
            type: 'checkbox',
            checked: state.overlayOpen,
            click: actions.toggleOverlay
        },
        // Ctrl+Shift+O baska uygulamadaysa overlay yine ustteki satirdan acilir.
        { id: 'overlay-shortcut-status', label: t('Overlay kısayolu alınamadı (Ctrl+Shift+O)'), enabled: false, visible: !state.overlayShortcut },
        {
            id: 'overlay-lock',
            label: t('Overlay oyun kilidi (Ctrl+Shift+L)'),
            type: 'checkbox',
            checked: state.overlayOpen && state.overlayLocked,
            // Kilit kisayolu yoksa kilitleme: kullanici cikissiz kalmasin.
            enabled: state.overlayOpen && state.overlayLockShortcut,
            click: actions.toggleLock
        },
        {
            label: state.repeatEnabled === false
                ? t('Anlamadım / tekrar eder misin')
                : state.repeatPhraseShortcut
                    ? t('Anlamadım / tekrar eder misin ({0})', state.repeatAccelerator)
                    : t('Anlamadım / tekrar eder misin (kısayol alınamadı)'),
            click: actions.repeatPhrase
        },
        {
            id: 'repeat-shortcut',
            label: t('Ctrl+Shift+F1: tekrar eder misin'),
            type: 'checkbox',
            checked: state.repeatEnabled !== false,
            click: (menuItem) => actions.setRepeatShortcut(menuItem.checked)
        },
        {
            id: 'overlay-game-keys',
            label: t('Overlay oyun tuşları (Ctrl+Shift+1–4 büyüt, 5 sonraki grup, 0 cevap iste, 6 Söyledim, 7–9 sık cümle)'),
            type: 'checkbox',
            checked: state.gameKeysEnabled,
            click: (menuItem) => actions.setGameKeys(menuItem.checked)
        },
        {
            id: 'overlay-keys-status',
            label: failed.length
                ? t('Alınamayan oyun tuşları: {0}', failed.map(a => a.replace('CommandOrControl', 'Ctrl')).join(', '))
                : t('Oyun tuşları alındı'),
            enabled: false,
            visible: failed.length > 0
        },
        {
            id: 'global-ptt',
            label: t('Yakalama PTT — seçili ses kaynağı ({0})', state.pttAccelerator),
            type: 'checkbox',
            checked: state.globalPttEnabled,
            click: (menuItem) => actions.setGlobalPtt(menuItem.checked)
        },
        { type: 'separator' },
        { label: t('Quit'), click: actions.quit }
    ];
}

function rebuildTrayMenu() {
    if (!tray) return;
    const overlayOpen = Boolean(overlayWindow && !overlayWindow.isDestroyed());
    trayContextMenu = Menu.buildFromTemplate(trayMenuTemplate({
        overlayOpen,
        overlayLocked,
        overlayLockShortcut,
        overlayShortcut: overlayToggleShortcut,
        repeatPhraseShortcut,
        repeatEnabled: isRepeatPhraseEnabled(),
        repeatAccelerator: REPEAT_PHRASE_ACCELERATOR,
        gameKeysEnabled: isOverlayGameKeysEnabled(),
        gameKeysFailed: overlayGameKeysFailed,
        globalPttEnabled,
        pttAccelerator: GLOBAL_PTT_ACCELERATOR,
    }, {
        openMain: openMainWindow,
        openSettings: () => {
            openMainWindow();
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('open-settings');
        },
        toggleOverlay: () => {
            toggleOverlayWindow();
            syncOverlayTrayState();
        },
        toggleLock: () => {
            setOverlayLocked(!overlayLocked);
            rebuildTrayMenu(); // basarisizsa yerel checkbox'i geri al
        },
        repeatPhrase: () => showRepeatPhrase(),
        setRepeatShortcut: (enabled) => {
            setRepeatPhraseEnabled(enabled);
            rebuildTrayMenu();
        },
        setGameKeys: (enabled) => {
            setOverlayGameKeysEnabled(enabled);
            rebuildTrayMenu();
        },
        setGlobalPtt: (enabled) => {
            setGlobalPttEnabled(enabled);
            rebuildTrayMenu(); // kayit basarisiz olursa isaret geri gelir
        },
        quit: () => {
            isQuitting = true;
            app.quit();
        },
    }, L));
    tray.setContextMenu(trayContextMenu);
}

function trayToolTip() {
    return globalPttActive ? L('Whisper Pro — Yakalama PTT AKTİF') : L('Whisper Pro');
}

// Tek instance: ayni anda yalnizca bir kopya calissin. Ikinci kez acilirsa
// yeni kopya kapanir ve mevcut pencere one getirilir (port/pencere cakismasini onler).
singleInstanceLockHeld = app.requestSingleInstanceLock();
if (!singleInstanceLockHeld) {
    app.quit();
} else {
    app.on('second-instance', () => {
        // Backend hazir degilken bos pencere gosterilmez; hazir olunca acilir.
        if (!serverReady) {
            showMainWhenReady = true;
            return;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            if (!mainWindow.isVisible()) mainWindow.show();
            mainWindow.focus();
        }
    });
    app.on('ready', () => {
        // Tepsi etiketi kisayolun alinip alinmadigini gosterir; tepsi
        // createWindow icinde kuruldugu icin kayit ondan once yapilir.
        if (isRepeatPhraseEnabled()) registerRepeatPhraseShortcut();
        // Tepsi alinamayan kisayolu gosterebilsin diye kayit createWindow'dan once.
        overlayToggleShortcut = globalShortcut.register('CommandOrControl+Shift+O', toggleOverlayWindow);
        if (!overlayToggleShortcut) {
            console.warn('CommandOrControl+Shift+O kisayolu alinamadi; overlay tepsi menusunden acilabilir.');
        }
        createWindow();
    });
}

app.on('window-all-closed', () => {
    if (!isMac) {
        isQuitting = true;
        app.quit();
    }
});

app.on('activate', () => {
    if (mainWindow === null) {
        createWindow();
    }
});

app.on('before-quit', () => {
    isQuitting = true;
});

app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    killChildPython();
});
