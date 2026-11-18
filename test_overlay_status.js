'use strict';
// Overlay ceviri durumu (B21) ve cevap uzunlugu (B24) regresyonu.
// B21: backend yeni kaydi translation_status OLMADAN yayinlar; pending/
// translating/failed/skipped/done ayri 'transcription_translation_status'
// olaylariyla ({id, status, revision}) gelir. Overlay durum alanini ilk olayda
// olusturmali, ayni revision snapshot'inda da uygulamali, ceviri kapali kayitta
// sahte bekleme gostermemeli ve bayat id/revision olaylarini reddetmeli.
// B24: overlay cevap istegi ana pencerenin sakladigi 'responseLength'
// tercihini dogrulayip response_length olarak gondermeli.
// Gercek DOM gerekiyor (insertAdjacentElement, querySelector, i18n gozlemcisi);
// bu yuzden diger overlay testleri gibi gizli Electron penceresinde calisir.
// Calistirma: .\node_modules\.bin\electron.cmd test_overlay_status.js
const {app, BrowserWindow} = require('electron');
const fs = require('fs');
const path = require('path');

const outputDir = path.join(__dirname, 'artifacts', 'overlay-status');

function fixtureHtml() {
    let html = fs.readFileSync(path.join(__dirname, 'templates', 'overlay.html'), 'utf8');
    for (const moduleName of ['socket.io.min.js', 'runtime-safety.js', 'html-utils.js', 'i18n.js']) {
        html = html.replace(`<script src="/static/${moduleName}"></script>`,
            `<script>${fs.readFileSync(path.join(__dirname, 'static', moduleName), 'utf8')}</script>`);
    }
    html = html.replace('<link rel="stylesheet" href="/static/whisper-pro-theme.css">',
        `<style>${fs.readFileSync(path.join(__dirname, 'static', 'whisper-pro-theme.css'), 'utf8')}</style>`);
    html = html.replace('{{ app_token|tojson }}', '"fixture-token"');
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

    // Sayfa icinde ortak yardimcilar: durum elemaninin gorunur hali.
    await run(`(()=>{
        window.__st = () => {
            const el = document.querySelector('#body .translation-pending');
            return el ? {status: el.dataset.status || null, role: el.getAttribute('role'),
                text: el.textContent} : null;
        };
        window.__tr = () => {
            const el = document.querySelector('#body .translation-text:not(.translation-pending)');
            return el ? el.textContent : null;
        };
        // Uretimdeki ilk canli payload: translation_status alani YOK.
        window.__newRec = (id, text, extra) => socket._events.new_transcription(Object.assign(
            {id, text, source:'system', revision:0, instance_id:'inst-S'}, extra || {}));
        window.__status = (id, status, revision) =>
            socket._events.transcription_translation_status({id, status, revision: revision || 0});
    })()`);

    // 1) Gercek sira: new (status yok) -> pending -> translating -> failed
    let s = await run(`(()=>{
        __newRec(1, 'bir satir');
        const afterNew = __st();
        __status(1, 'pending');
        const afterPending = __st();
        __status(1, 'translating');
        const afterTranslating = __st();
        __status(1, 'failed');
        const afterFailed = __st();
        return {afterNew, afterPending, afterTranslating, afterFailed,
            count: document.querySelectorAll('#body .translation-text').length};
    })()`);
    step('new without status shows no indicator', s.afterNew === null, s);
    step('pending event creates accessible status element',
        s.afterPending && s.afterPending.status === 'pending' && s.afterPending.role === 'status'
            && s.afterPending.text.length > 0, s);
    step('translating updates status element', s.afterTranslating?.status === 'translating', s);
    step('failed is visible to the user',
        s.afterFailed?.status === 'failed' && s.afterFailed.text.length > 0 && s.count === 1, s);

    // 2) new -> pending -> skipped
    s = await run(`(()=>{
        __newRec(2, 'iki satir');
        __status(2, 'pending');
        __status(2, 'skipped');
        return __st();
    })()`);
    step('skipped is visible after pending', s?.status === 'skipped', s);

    // 3) new -> pending -> translating -> ceviri -> done: ceviri kalir, etiket yok
    s = await run(`(()=>{
        __newRec(3, 'uc satir');
        __status(3, 'pending');
        __status(3, 'translating');
        socket._events.transcription_translation({id:3, revision:0, translation:'ceviri uc'});
        __status(3, 'done');
        const el = document.querySelector('#body .translation-text');
        return {st: __st(), tr: __tr(), role: el?.getAttribute('role') ?? null,
            count: document.querySelectorAll('#body .translation-text').length};
    })()`);
    step('done after translation leaves translation only',
        s.st === null && s.tr === 'ceviri uc' && s.role === null && s.count === 1, s);

    // 3b) 'done' ceviri olayindan once gelirse etiket kalkar, ceviri sonra eklenir
    s = await run(`(()=>{
        __newRec(4, 'dort satir');
        __status(4, 'pending');
        __status(4, 'done');
        const mid = __st();
        socket._events.transcription_translation({id:4, revision:0, translation:'ceviri dort'});
        return {mid, st: __st(), tr: __tr()};
    })()`);
    step('done before translation event removes indicator, translation still lands',
        s.mid === null && s.st === null && s.tr === 'ceviri dort', s);

    // 4) Ceviri kapali kayit: hic status olayi gelmez -> sahte bekleme yok
    s = await run(`(async()=>{
        __newRec(5, 'ceviri kapali satir');
        await new Promise(r=>setTimeout(r,60));
        return {st: __st(), any: document.querySelectorAll('#body .translation-text').length};
    })()`);
    step('translation-disabled record shows no pending indicator', s.st === null && s.any === 0, s);

    // 5) Ayni id/revision hydrate snapshot'i durumu uygular (status olayi kacirilmis)
    s = await run(`(async()=>{
        __newRec(6, 'alti satir');
        const before = __st();
        window.fetch = async (u) => ({ok:true, json: async () => String(u).includes('/api/status')
            ? {capturing:true}
            : {instance_id:'inst-S', transcriptions:[{id:6, text:'alti satir', source:'system',
                revision:0, instance_id:'inst-S', translation_status:'failed'}]}});
        await hydrateLatestTranscript();
        const afterFailed = __st();
        window.fetch = async (u) => ({ok:true, json: async () => String(u).includes('/api/status')
            ? {capturing:true}
            : {instance_id:'inst-S', transcriptions:[{id:6, text:'alti satir', source:'system',
                revision:0, instance_id:'inst-S', translation_status:'done', translation:'ceviri alti'}]}});
        await hydrateLatestTranscript();
        return {before, afterFailed, st: __st(), tr: __tr()};
    })()`);
    step('same-revision hydration applies status',
        s.before === null && s.afterFailed?.status === 'failed', s);
    step('same-revision hydration applies translation over status',
        s.st === null && s.tr === 'ceviri alti', s);

    // 6) Bayat id/revision durum olaylari reddedilir
    s = await run(`(()=>{
        __newRec(7, 'yedi satir');
        __status(6, 'failed');          // onceki kayit
        __status(99, 'pending');        // yabanci id
        __status(7, 'pending', 3);      // ileri/yabanci revision
        const none = __st();
        __status(7, 'pending');
        __status(6, 'skipped');         // eski kayit gecerli etiketi bozamaz
        return {none, st: __st()};
    })()`);
    step('stale id/revision status events rejected',
        s.none === null && s.st?.status === 'pending', s);

    // 7) Duzeltme sonrasi: corrected payload (revision 1, pending) -> eski
    //    revision olaylari reddedilir, yeni revision olaylari uygulanir.
    s = await run(`(()=>{
        __newRec(8, 'sekiz satir');
        __status(8, 'pending');
        socket._events.transcription_translation({id:8, revision:0, translation:'eski ceviri'});
        socket._events.transcription_corrected({id:8, text:'sekiz duzeltildi', source:'system',
            revision:1, instance_id:'inst-S', corrected:true, translation_status:'pending'});
        const afterCorrect = {st: __st(), tr: __tr(),
            text: document.querySelector('#body .transcript-text')?.textContent};
        __status(8, 'failed', 0);       // eski revision: reddedilmeli
        const afterStale = __st();
        __status(8, 'translating', 1);
        const afterTranslating = __st();
        __status(8, 'failed', 1);
        return {afterCorrect, afterStale, afterTranslating, afterFailed: __st()};
    })()`);
    step('correction renders pending and drops old translation',
        s.afterCorrect.st?.status === 'pending' && s.afterCorrect.tr === null
            && s.afterCorrect.text === 'sekiz duzeltildi', s);
    step('old-revision status after correction rejected', s.afterStale?.status === 'pending', s);
    step('new-revision status after correction applied',
        s.afterTranslating?.status === 'translating' && s.afterFailed?.status === 'failed', s);

    // 7b) Duzeltme status'suz gelirse de ilk revision-1 olayi etiketi olusturur
    s = await run(`(()=>{
        __newRec(9, 'dokuz satir');
        socket._events.transcription_corrected({id:9, text:'dokuz duzeltildi', source:'system',
            revision:1, instance_id:'inst-S'});
        const none = __st();
        __status(9, 'translating', 1);
        return {none, st: __st()};
    })()`);
    step('post-correction event creates status element',
        s.none === null && s.st?.status === 'translating', s);

    // 8) B24: response_length istek govdesinde, dogrulanmis tercih
    const lengthCases = [
        ['short', 'short'], ['normal', 'normal'], ['detailed', 'detailed'],
        [null, 'normal'], ['huge', 'normal'], ['', 'normal'],
    ];
    for (const [stored, expected] of lengthCases) {
        s = await run(`(async()=>{
            const stored = ${JSON.stringify(stored)};
            if (stored === null) whisperStorage.removeItem('responseLength');
            else whisperStorage.setItem('responseLength', stored);
            whisperStorage.setItem('aiTargetLang', 'ja');
            whisperStorage.setItem('aiResponseTone', 'resmi');
            __newRec(${100 + lengthCases.findIndex(c => c[0] === stored)}, 'cevap isteyen satir');
            let body = null;
            window.fetch = async (url, init) => {
                body = JSON.parse(init.body);
                return {ok:true, json: async () => ({success:true, options:[]})};
            };
            requestAnswer();
            await new Promise(r=>setTimeout(r,40));
            return body;
        })()`);
        step(`response_length stored=${JSON.stringify(stored)} -> ${expected}`,
            s && s.response_length === expected && s.target_lang === 'ja' && s.tone === 'resmi', s);
    }

    await win.webContents.executeJavaScript('void 0');
    if (failures.length) {
        console.error('BASARISIZ:', failures.join(' | '));
        app.exit(1);
    } else {
        console.log('TUM OVERLAY-STATUS TESTLERI GECTI');
        app.exit(0);
    }
});
