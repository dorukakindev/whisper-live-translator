'use strict';

const path = require('path');

function restoreWindowBounds(savedState, displays, primaryDisplay, defaults) {
    const state = savedState && typeof savedState === 'object' && !Array.isArray(savedState)
        ? savedState : {};
    const dimension = (value, fallback) => Number.isFinite(value) && value > 0
        ? Math.round(value) : fallback;
    const savedWidth = dimension(state.width, defaults.width);
    const savedHeight = dimension(state.height, defaults.height);
    const hasPosition = Number.isFinite(state.x) && Number.isFinite(state.y);
    let area = primaryDisplay.workArea;
    let overlap = 0;
    // Negatif koordinatli ikinci ekran da gecerlidir. Ekran ayrildiysa ana
    // ekrana don; kismen gorunen pencereyi en cok kesistigi alana sigdir.
    if (hasPosition) {
        for (const display of displays) {
            const workArea = display.workArea;
            const width = Math.max(0, Math.min(state.x + savedWidth, workArea.x + workArea.width)
                - Math.max(state.x, workArea.x));
            const height = Math.max(0, Math.min(state.y + savedHeight, workArea.y + workArea.height)
                - Math.max(state.y, workArea.y));
            if (width * height > overlap) {
                area = workArea;
                overlap = width * height;
            }
        }
    }
    const width = Math.min(area.width, Math.max(defaults.minWidth, savedWidth));
    const height = Math.min(area.height, Math.max(defaults.minHeight, savedHeight));
    const defaultX = area.x + Math.round((area.width - width) / 2);
    const defaultY = Number.isFinite(defaults.bottomMargin)
        ? area.y + area.height - height - defaults.bottomMargin
        : area.y + Math.round((area.height - height) / 2);
    const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));
    return {
        width, height,
        x: clamp(overlap > 0 ? state.x : defaultX, area.x, area.x + area.width - width),
        y: clamp(overlap > 0 ? state.y : defaultY, area.y, area.y + area.height - height),
        minWidth: Math.min(defaults.minWidth, area.width),
        minHeight: Math.min(defaults.minHeight, area.height),
    };
}

function normalizeCommandLine(value) {
    return String(value || '').replace(/\\/g, '/').toLowerCase();
}

function isOwnedWhisperBackend(commandLine, appDir) {
    const normalized = normalizeCommandLine(commandLine);
    const expectedScript = normalizeCommandLine(path.resolve(appDir, 'buyedektir.py'));
    // Baska kurulumdaki ayni adli backend'i bu uygulamanin yetimi sanma.
    // ps ciktisi bosluklu yolu tirnaksiz gosterebilir; arguman sinirlarini
    // denetleyerek tam yolu eslestir, dosya adi benzerligini yeterli sayma.
    const escapedScript = expectedScript.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const scriptArg = new RegExp(`(?:^|[\\s"'])${escapedScript}(?=$|[\\s"'])`);
    return normalized.includes('--whisper-electron-child') && scriptArg.test(normalized);
}

function isExpectedBackendResponse(statusCode, payload, expectedNonce) {
    return statusCode === 200
        && Boolean(payload)
        && payload.backend_nonce === expectedNonce;
}

function listeningPidFromNetstat(line, port) {
    const parts = line.trim().split(/\s+/);
    // Durum etiketi Windows diline baglidir; TCP dinleyicinin uzak ucu sifirdir.
    if (parts.length !== 5 || parts[0].toUpperCase() !== 'TCP'
        || !parts[1].endsWith(`:${port}`)
        || !['0.0.0.0:0', '[::]:0'].includes(parts[2])
        || !/^[1-9]\d*$/.test(parts[4])) return null;
    return parts[4];
}

function portListenCheckCommand(platform, port) {
    // Linux/macOS: yalniz LISTEN soketleri — '-i :port' filtresiz istemci
    // (or. eski oturumdan kalan acik tarayici baglantisi) 'port dolu' sanilip
    // uygulamayi yanlislikla kapattiriyordu.
    return platform === 'win32'
        ? `netstat -ano | findstr :${port}`
        : `lsof -i :${port} -sTCP:LISTEN -t`;
}

// Arayuzdeki target=_blank yardim linkleri (HF token sayfasi, pyannote
// sartlari, DeepL anahtari). Pencere acma her zaman reddedildigi icin bu
// linkler sessizce olu kaliyordu; yalniz bu https adresleri sistem
// tarayicisina verilir, gerisi yine reddedilir.
const EXTERNAL_LINK_HOSTS = new Set(['huggingface.co', 'www.deepl.com']);

function isAllowedExternalUrl(url) {
    try {
        const target = new URL(url);
        return target.protocol === 'https:' && !target.username && !target.password
            && !target.port && EXTERNAL_LINK_HOSTS.has(target.hostname);
    } catch (_) {
        return false;
    }
}

function restrictWindowNavigation(contents, appUrl, openExternal) {
    const origin = new URL(appUrl).origin;
    const guard = (event, url) => {
        try {
            const target = new URL(url);
            if (target.origin === origin && !target.username && !target.password) return;
        } catch (_) { /* Gecersiz adres de engellenir. */ }
        event.preventDefault();
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.setWindowOpenHandler(({ url }) => {
        // Uygulama icinde yeni pencere hic acilmaz; izinli yardim linki
        // varsayilan tarayicida acilir.
        if (openExternal && isAllowedExternalUrl(url)) {
            Promise.resolve()
                .then(() => openExternal(url))
                .catch(() => { /* tarayici acilamazsa sessiz gec */ });
        }
        return { action: 'deny' };
    });
}

const MAX_CORRUPT_BACKUPS = 5;

function isCorruptJson(fs, file) {
    try {
        JSON.parse(fs.readFileSync(file, 'utf8'));
        return false;
    } catch (error) {
        // Okunamayan (izin/kilit) dosya bozuk sayilmaz.
        return error instanceof SyntaxError;
    }
}

function pruneCorruptBackups(fs, cfg) {
    const prefix = path.basename(cfg) + '.corrupt-';
    const names = fs.readdirSync(path.dirname(cfg)).filter(n => n.startsWith(prefix)).sort();
    for (const name of names.slice(0, Math.max(0, names.length - MAX_CORRUPT_BACKUPS))) {
        try { fs.rmSync(path.join(path.dirname(cfg), name), { force: true }); } catch (_) { /* kalsin */ }
    }
}

function createStoreWithRecovery(makeStore, configFilePath, warn) {
    // Bozuk config.json (yarim yazim/crash/truncate) conf'un JSON.parse'ini
    // SyntaxError'a dusurur; store=null kalirsa tum kalici ayarlar sessizce
    // olur. YALNIZ dosya gercekten ayristirilamiyorsa zaman damgali yedege
    // tasinip bir kez yeniden denenir. Izin/dosya sistemi hatalarinda saglam
    // olabilecek dosya yerinden kaldirilmaz.
    try {
        return makeStore();
    } catch (firstError) {
        try {
            const fs = require('fs');
            const cfg = firstError && firstError.name === 'SyntaxError'
                && configFilePath && configFilePath();
            if (cfg && fs.existsSync(cfg) && isCorruptJson(fs, cfg)) {
                const stamp = new Date().toISOString().replace(/[^0-9]/g, '');
                let backup = `${cfg}.corrupt-${stamp}`;
                for (let n = 1; fs.existsSync(backup); n += 1) backup = `${cfg}.corrupt-${stamp}-${n}`;
                fs.renameSync(cfg, backup);
                pruneCorruptBackups(fs, cfg);
                if (warn) warn(`Bozuk ayar dosyasi korundu (${path.basename(backup)}); varsayilanlarla devam.`);
                return makeStore();
            }
        } catch (_) { /* kurtarma da basarisiz */ }
        if (warn) warn(`electron-store kullanilamiyor: ${firstError && firstError.message}`);
        return null;
    }
}

module.exports = {
    restoreWindowBounds,
    isOwnedWhisperBackend,
    isExpectedBackendResponse,
    listeningPidFromNetstat,
    portListenCheckCommand,
    restrictWindowNavigation,
    isAllowedExternalUrl,
    createStoreWithRecovery,
};
