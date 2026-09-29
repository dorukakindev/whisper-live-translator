'use strict';
// Overlay capture-durumu senkronu: socket yeniden baglanirken yakalama
// kapaliysa HUD 'Canli ceviri' iddia edemez; gercek durum /api/status'ten
// hydrate edilir. Xvfb altinda DOM sozlesmesi dogrulanir — gercek Windows
// oyun/overlay davranisini kanitlamaz.
const {app, BrowserWindow} = require('electron');
const fs = require('fs');
const path = require('path');

const outputDir = path.join(__dirname, 'artifacts', 'overlay-capture-sync');

function fixtureHtml() {
    let html = fs.readFileSync(path.join(__dirname, 'templates', 'overlay.html'), 'utf8');
    for (const moduleName of ['socket.io.min.js', 'runtime-safety.js', 'html-utils.js', 'i18n.js']) {
        html = html.replace(`<script src="/static/${moduleName}"></script>`,
            `<script>${fs.readFileSync(path.join(__dirname, 'static', moduleName), 'utf8')}</script>`);
    }
    html = html.replace('<link rel="stylesheet" href="/static/whisper-pro-theme.css">',
        `<style>${fs.readFileSync(path.join(__dirname, 'static', 'whisper-pro-theme.css'), 'utf8')}</style>`);
    html = html.replace('{{ app_token|tojson }}', '"fixture-token"');
    // fetch stub: /api/transcriptions ve /api/status fixture cevaplari
    // window.__fixtureStatus/.__fixtureTranscriptions ile test kontrolunde.
    html = html.replace('{{ app_token|tojson }}',
        '"fixture-token"');
    html = html.replace('<div id="dragHeader">',
        `<script>
        window.__fixtureStatus = {capturing: false};
        window.__fixtureTranscriptions = {transcriptions: [], instance_id: 'inst-A'};
        window.__fixtureFetchCalls = [];
        window.fetch = (input) => {
            window.__fixtureFetchCalls.push(String(input));
            const payload = String(input).includes('/api/status')
                ? window.__fixtureStatus : window.__fixtureTranscriptions;
            return Promise.resolve({ok: true, status: 200, json: () => Promise.resolve(payload)});
        };
        </script>
    <div id="dragHeader">`);
    html = html.replace(/socket = io\([^)]*\);/,
        `socket = {connected:true, _events:{}, on(n,f){this._events[n]=f;}, emit(){}};`);
    return html;
}

app.setPath('userData', path.join(outputDir, 'electron-profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
    fs.mkdirSync(outputDir, {recursive: true});
    const fixturePath = path.join(outputDir, 'overlay-fixture.html');
    fs.writeFileSync(fixturePath, fixtureHtml(), 'utf8');
    const win = new BrowserWindow({show:false, webPreferences:{sandbox:true, contextIsolation:true, backgroundThrottling:false}});
    await win.loadFile(fixturePath);
    await new Promise(resolve => setTimeout(resolve, 150));
    const failures = [];
    const step = (name, ok, extra) => {
        if (!ok) failures.push(`${name}: ${JSON.stringify(extra)}`);
        console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
    };
    const run = js => win.webContents.executeJavaScript(js);
    const label = async () => await run(`document.getElementById('hudConnection').textContent`);
    const settle = () => new Promise(r => setTimeout(r, 120));

    // 1) Capture kapaliyken connect: etiket 'Canli ceviri' iddia edemez;
    //    /api/status capturing=false → 'Listening stopped' (eski kod 'Canli ceviri'
    //    yaziyordu — FAIL kaniti).
    let s = await run(`(async()=>{
        socket._events.connect();
        await new Promise(r=>setTimeout(r,60));
        return document.getElementById('hudConnection').textContent;
    })()`);
    step('reconnect while capture off shows Dinleme durdu', s === 'Listening stopped', s);

    // 2) capture_started → 'Canli ceviri'; capture_stopped → 'Listening stopped'.
    s = await run(`(async()=>{
        socket._events.capture_started();
        await new Promise(r=>setTimeout(r,60));
        return document.getElementById('hudConnection').textContent;
    })()`);
    step('capture_started shows Canli ceviri', s === 'Live translation', s);
    s = await run(`(async()=>{
        socket._events.capture_stopped();
        await new Promise(r=>setTimeout(r,60));
        return document.getElementById('hudConnection').textContent;
    })()`);
    step('capture_stopped shows Dinleme durdu', s === 'Listening stopped', s);

    // 3) Backend capturing=true iken reconnect: hydrate durumu dogrulayip
    //    'Canli ceviri' yazar (yanlis pozitif degil, gercek durum).
    s = await run(`(async()=>{
        window.__fixtureStatus = {capturing: true};
        socket._events.connect();
        await new Promise(r=>setTimeout(r,60));
        return document.getElementById('hudConnection').textContent;
    })()`);
    step('reconnect while capturing shows Canli ceviri', s === 'Live translation', s);

    // 4) disconnect → 'Baglanti kesildi' (captureActive bayraği etikete hakim degil).
    s = await run(`(async()=>{
        socket._events.disconnect();
        await new Promise(r=>setTimeout(r,60));
        return document.getElementById('hudConnection').textContent;
    })()`);
    step('disconnect dominates label', s === 'Disconnected', s);

    // 5) Capture acikken disconnect → reconnect capturing=false'a inmisse
    //    hydrate yeni gercekle esitler.
    s = await run(`(async()=>{
        window.__fixtureStatus = {capturing: false};
        socket._events.connect();
        await new Promise(r=>setTimeout(r,60));
        return document.getElementById('hudConnection').textContent;
    })()`);
    step('reconnect after capture ended shows Dinleme durdu', s === 'Listening stopped', s);

    await settle();
    win.destroy();
    app.quit();
    if (failures.length) {
        console.error('OVERLAY-CAPTURE-SYNC FAILURES:', failures);
        process.exit(1);
    }
    console.log('OVERLAY-CAPTURE-SYNC TUM TESTLER GECTI');
});
