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

function restrictWindowNavigation(contents, appUrl) {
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
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createStoreWithRecovery(makeStore, configFilePath, warn) {
    // Bozuk config.json (yarim yazim/crash/truncate) conf'un JSON.parse'ini
    // SyntaxError'a dusurur; store=null kalirsa tum kalici ayarlar sessizce
    // olur. Dosyayi .corrupt olarak koruyup bir kez yeniden dener — kullanici
    // kaydini kaybetmeden yazabilir duruma geri doner. Hala olmuyorsa null
    // dondurur (cagiran 'if (store)' guard'iyla devam eder).
    try {
        return makeStore();
    } catch (firstError) {
        try {
            const fs = require('fs');
            const cfg = configFilePath && configFilePath();
            if (cfg && fs.existsSync(cfg)) {
                const backup = cfg + '.corrupt';
                try { fs.rmSync(backup, { force: true }); } catch (_) { /* eski kopya */ }
                fs.renameSync(cfg, backup);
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
    createStoreWithRecovery,
};
