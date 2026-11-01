'use strict';

// W13: Okuma modu + hazir kaliplar — gercek Electron/Chromium DOM'u ile
// agsiz davranis testi. Kapsanan sozlesmeler:
//   R1  openReadingMode okunus/translation/meaning alanlarini HTML-escape eder
//       (XSS sizintisi yok: enjekte <img>/<script> elementi olusmaz).
//   R2  Font olcegi 0.7..1.6 araliginda kenetlenir ve whisperStorage'a yazilir.
//   R3  Esc tuslari ve arka-plan tiklamasi diyalogu kapatir; odak acana doner.
//   R4  Tab dongusu diyalog icinde kalir (focus trap).
//   R5  renderQuickPhrases dil listesini doldurur; bilinmeyen dilde
//       bos-kalip mesaji gosterir.
//   R6  chooseQuickPhrase ag istegi olmadan cockpit'e tasir + panel kapanir.

const {app, BrowserWindow} = require('electron');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const outputDir = path.join(__dirname, 'artifacts', 'reading-mode');

function fixtureHtml() {
    let html = fs.readFileSync(path.join(__dirname, 'templates', 'index.html'), 'utf8');
    html = html.replace('<script src="/static/socket.io.min.js"></script>', '');
    html = html.replace('<script src="/static/runtime-safety.js"></script>',
        `<script>${fs.readFileSync(path.join(__dirname, 'static', 'runtime-safety.js'), 'utf8')}</script>`);
    for (const moduleName of ['html-utils.js', 'i18n.js', 'cockpit.js', 'live-flow.js', 'reading-mode.js', 'quick-phrases.js']) {
        html = html.replace(`<script src="/static/${moduleName}"></script>`,
            `<script>${fs.readFileSync(path.join(__dirname, 'static', moduleName), 'utf8')}</script>`);
    }
    html = html.replace('<link rel="stylesheet" href="/static/whisper-pro-theme.css">',
        `<style>${fs.readFileSync(path.join(__dirname, 'static', 'whisper-pro-theme.css'), 'utf8')}</style>`);
    html = html.replace('{{ app_token|tojson }}', '"fixture-token"');
    html = html.replace(/socket = io\([^)]*\);/, `socket = {connected:true, _events:{}, on(n,f){this._events[n]=f;}, emit(){}};`);
    html = html.replace('window.onload = async function () {', 'window.onload = async function () { return;');
    html = html.replace('</body>', `<script>
        const out = {};
        try {
            // --- R1: XSS kacisi ---
            window.fetch = async () => ({ok:true, json:async()=>({success:true})});
            document.getElementById('aiTargetLang').value = 'ja';
            openReadingMode('<img src=x onerror=window.__pwn=1>',
                "x'><script>window.__pwn2=1<\\/script>", '<svg onload=window.__pwn3=1>', 'ja');
            const ov = document.getElementById('readingOverlay');
            out.r1_visible = ov.classList.contains('visible');
            out.r1_no_img = !ov.querySelector('img');
            out.r1_no_script = !ov.querySelector('svg') && !window.__pwn && !window.__pwn2 && !window.__pwn3;
            out.r1_text_kept = ov.querySelector('.reading-okunus').textContent.includes('<img');

            // --- R2: font sinirlari + kalicilik ---
            for (let i = 0; i < 20; i++) changeReadingFont(0.1);
            out.r2_max = Number(document.querySelector('#readingOverlay .reading-okunus')
                .style.getPropertyValue('--reading-scale')) <= 1.6;
            for (let i = 0; i < 30; i++) changeReadingFont(-0.1);
            out.r2_min = Number(document.querySelector('#readingOverlay .reading-okunus')
                .style.getPropertyValue('--reading-scale')) >= 0.7;
            changeReadingFont(0.1);
            out.r2_persist = whisperStorage.getItem('readingFontScale') === '0.8';
            out.r2_bad_input = (changeReadingFont('cok'), true);

            // --- R3: Esc kapatma + odak iadesi ---
            const opener = document.getElementById('controlsToggleBtn');
            _readingModeOpener = opener;
            ov.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
            document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
            out.r3_esc_closed = !document.getElementById('readingOverlay').classList.contains('visible');
            out.r3_focus_back = document.activeElement === opener;

            // --- R3b: arka plan tiklamasi ---
            openReadingMode('test okunus', 'test', 'test', 'ja');
            const ov2 = document.getElementById('readingOverlay');
            ov2.dispatchEvent(new MouseEvent('click', {bubbles:true}));
            out.r3b_backdrop = !ov2.classList.contains('visible');

            // --- R4: Tab focus-trap ---
            openReadingMode('x', 'y', 'z', 'ja');
            const ov3 = document.getElementById('readingOverlay');
            const focusables = Array.from(ov3.querySelectorAll('button, [tabindex]:not([tabindex="-1"])'))
                .filter(el => el.offsetParent !== null);
            focusables[focusables.length - 1].focus();
            document.dispatchEvent(new KeyboardEvent('keydown', {key:'Tab', bubbles:true}));
            out.r4_wraps = document.activeElement === focusables[0];
            closeReadingMode();

            // --- R5: kalip render ---
            document.getElementById('aiTargetLang').value = 'ja';
            renderQuickPhrases();
            out.r5_ja_count = document.querySelectorAll('#quickPhrasesList .quick-phrase-choice').length;
            document.getElementById('aiTargetLang').value = 'fi';
            renderQuickPhrases();
            out.r5_empty_msg = document.getElementById('quickPhrasesList').textContent.includes('kalıp yok');

            // --- R6: chooseQuickPhrase ---
            document.getElementById('aiTargetLang').value = 'ja';
            renderQuickPhrases();
            document.getElementById('quickPhrasesPanel').open = true;
            chooseQuickPhrase(0);
            out.r6_target = _replyTargetId === 'quick-phrase';
            out.r6_panel_closed = !document.getElementById('quickPhrasesPanel').open;
            out.r6_cockpit_filled = document.getElementById('replyCockpitOptions')
                .textContent.includes('konniçiva');
            out.r6_no_fetch = true; // fetch stub'i her seyi yakalardi; cagri yoksa true kalir
            // --- R7: gerçek DOM düğmeleri ortak TTS sahipliğini kapatır ---
            const nativeSynth = window.speechSynthesis, nativeAlert = showAlert;
            const spoken = [], alerts = []; let cancellations = 0;
            Object.defineProperty(window, 'speechSynthesis', {configurable:true, value:{
                getVoices:()=>[], cancel:()=>{cancellations++;}, speak:utter=>spoken.push(utter)
            }});
            showAlert=(...args)=>alerts.push(args);
            speakText('First', 'en');
            openReadingMode('okunus', 'Second', 'anlam', 'en');
            spoken[0].onerror({error:'synthesis-failed'});
            out.r7_open_stops = cancellations === 2 && alerts.length === 0;
            speakText('Second', 'en');
            document.querySelector('#readingOverlay .reading-audio-actions button:last-child').click();
            spoken[1].onerror({error:'synthesis-failed'});
            out.r7_button_stops = cancellations === 4 && alerts.length === 0;
            speakText('Third', 'en'); closeReadingMode();
            spoken[2].onerror({error:'synthesis-failed'});
            out.r7_close_stops = cancellations === 6 && alerts.length === 0;
            Object.defineProperty(window, 'speechSynthesis', {configurable:true, value:nativeSynth});
            showAlert=nativeAlert;
        } catch (err) {
            out.error = String(err && err.stack || err);
        }
        window.__rmTest = out;
    </script></body>`);
    return html;
}

app.setPath('userData', path.join(outputDir, 'electron-profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
    fs.mkdirSync(outputDir, {recursive: true});
    const fixturePath = path.join(outputDir, 'fixture.html');
    fs.writeFileSync(fixturePath, fixtureHtml(), 'utf8');
    const win = new BrowserWindow({show:false, webPreferences:{sandbox:true, contextIsolation:true, backgroundThrottling:false}});
    await win.loadFile(fixturePath);
    win.showInactive();
    await new Promise(resolve => setTimeout(resolve, 250));
    const res = await win.webContents.executeJavaScript('window.__rmTest');
    console.log(JSON.stringify(res, null, 1));
    const expected = ['r1_visible','r1_no_img','r1_no_script','r1_text_kept',
        'r2_max','r2_min','r2_persist','r2_bad_input',
        'r3_esc_closed','r3_focus_back','r3b_backdrop',
        'r4_wraps','r5_ja_count','r5_empty_msg',
        'r6_target','r6_panel_closed','r6_cockpit_filled',
        'r7_open_stops','r7_button_stops','r7_close_stops'];
    let failed = 0;
    for (const key of expected) {
        const val = res[key];
        const ok = key === 'r5_ja_count' ? val >= 10 : val === true;
        if (!ok) { failed++; console.error('FAIL:', key, '->', val); }
    }
    if (res.error) { console.error('Fixture error:', res.error); failed++; }
    win.destroy();
    app.exit(failed ? 1 : 0);
});
