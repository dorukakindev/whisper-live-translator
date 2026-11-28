'use strict';

// Gercek Electron/Chromium DOM'u ile agsiz Cockpit v2 davranis ve goruntu testi.
const {app, BrowserWindow} = require('electron');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const outputDir = path.join(__dirname, 'artifacts', 'cockpit-v2');
const sizes = [[1440, 900], [1280, 720], [900, 700], [600, 800], [380, 260]];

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
        window.fetch = async url => ({ok:true, json:async()=> url.includes('stats')
            ? {total_transcriptions:2, latency:{asr:{p95_ms:420},translation:{p95_ms:710}},performance:{audio_queue_size:0}}
            : {success:true, transcriptions:[]}});
        _socketConnected = true;
        updateCockpitStatus();
        const setupStepCount = document.querySelectorAll('.setup-step').length;
        document.getElementById('setupModel').click();
        const setupTargetFocused = document.activeElement?.id === 'modelLoadBtn';
        addTranscription({id:1,text:'会議のあと、駅で会えますか？',translation:'Toplantıdan sonra istasyonda buluşabilir miyiz?',target_lang:'TR',timestamp:'14:32',model_language:'JA',source_lang:'ja',confidence:.96});
        selectReplyTarget(1, transcriptionTexts[1], true);
        renderAiResult(1,'answer',{success:true,detected_lang:'ja',options:[
          {translation:'はい、会議のあと駅で会いましょう。',turkish:'Evet, toplantıdan sonra istasyonda buluşalım.',romanized:'Hay, kaigi-no ato eki-de aymaşo.',language:'ja'},
          {translation:'もちろんです。何時がいいですか？',turkish:'Elbette. Saat kaç uygun?',romanized:'Moçiron-des. Nan-ci ga ii-des-ka?',language:'ja'},
          {translation:'少し遅れるかもしれません。',turkish:'Biraz gecikebilirim.',romanized:'Sukoşi okureru kamo şiremasen.',language:'ja'},
          {translation:'駅の北口で待っています。',turkish:'İstasyonun kuzey çıkışında bekliyorum.',romanized:'Eki-no kita-guçi-de matteymas.',language:'ja'}
        ]},'auto','Japonca',false);
        document.getElementById('otherPartyLang').value = 'ja';
        document.getElementById('aiTargetLang').value = 'ja';
        renderQuickPhrases();
        updateCockpitStatus();
        updateStats();
        const firstReading = document.querySelector('.reply-read-button');
        document.getElementById('cockpitLatencyState').click();
        const latencyDetailsVisible = !document.getElementById('cockpitLatencyDetails').hidden;
        firstReading.click();
        const readingBefore = document.querySelector('.reading-okunus').textContent;
        renderReplyCockpit(99,[{translation:'Gecikmiş',turkish:'Eski',romanized:'Eski-okunuş'}],'ja','Japonca',false);
        const staleIgnored = !document.getElementById('replyCockpitOptions').textContent.includes('Gecikmiş');
        const readingPreserved = document.querySelector('.reading-okunus').textContent === readingBefore;
        closeReadingMode();
        window.__cockpitSelfTest = {staleIgnored, readingPreserved, latencyDetailsVisible,
            setupStepCount, setupTargetFocused,
            duplicateIds:[...document.querySelectorAll('[id]')].map(x=>x.id).filter((x,i,a)=>a.indexOf(x)!==i)};
    </script></body>`);
    return html;
}

if (process.argv.includes('--generate')) {
    fs.mkdirSync(outputDir, {recursive: true});
    fs.writeFileSync(path.join(outputDir, 'fixture.html'), fixtureHtml(), 'utf8');
    console.log('Fixture hazirlandi');
    process.exit(0);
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
    await new Promise(resolve => setTimeout(resolve, 150));
    const initial = await win.webContents.executeJavaScript(`({
        cards: document.querySelectorAll('.reply-option-card').length,
        duplicateIds: [...document.querySelectorAll('[id]')].map(x=>x.id).filter((x,i,a)=>a.indexOf(x)!==i),
        listenerBound: socket._whisperListenersBound || false
    })`);
    assert.strictEqual(initial.cards, 4);
    assert.deepStrictEqual(initial.duplicateIds, []);
    const localization = await win.webContents.executeJavaScript(`(async()=>{
        whisperI18n.setLanguage('en');
        const originalTranscript = document.querySelector('.transcription-original')?.textContent;
        const originalTranslation = document.querySelector('.translation-text')?.textContent;
        const english = {
            lang: document.documentElement.lang,
            selector: document.getElementById('uiLanguage')?.value,
            brand: document.querySelector('.brand-subtitle')?.textContent,
            game: document.getElementById('gameModeBtn')?.textContent,
            settings: document.querySelector('#controlsToggleBtn .header-action-label')?.textContent
        };
        whisperI18n.setLanguage('tr');
        const turkish = {
            lang: document.documentElement.lang,
            selector: document.getElementById('uiLanguage')?.value,
            brand: document.querySelector('.brand-subtitle')?.textContent,
            game: document.getElementById('gameModeBtn')?.textContent
        };
        whisperI18n.setLanguage('en');
        const dynamic = document.createElement('div');
        dynamic.id = 'i18nDynamicProbe';
        dynamic.textContent = 'Çeviri hazırlanıyor…';
        document.body.appendChild(dynamic);
        await new Promise(resolve=>setTimeout(resolve,0));
        const dynamicEnglish = dynamic.textContent;
        const contentPreserved = originalTranscript === document.querySelector('.transcription-original')?.textContent
            && originalTranslation === document.querySelector('.translation-text')?.textContent;
        return {english,turkish,dynamicEnglish,contentPreserved,
            stored:whisperStorage.getItem('whisperUiLanguage')};
    })()`);
    assert.deepStrictEqual(localization, {
        english:{lang:'en',selector:'en',brand:'Live translation and conversation assistant',game:'Game Mode',settings:'Settings'},
        turkish:{lang:'tr',selector:'tr',brand:'Canlı çeviri ve konuşma asistanı',game:'Oyun modu'},
        dynamicEnglish:'Preparing translation…',contentPreserved:true,stored:'en'
    });
    await win.webContents.executeJavaScript("whisperI18n.setLanguage('tr')");
    const ownership = await win.webContents.executeJavaScript('window.__cockpitSelfTest');
    assert.deepStrictEqual(ownership, {staleIgnored:true, readingPreserved:true,
        latencyDetailsVisible:true, setupStepCount:4, setupTargetFocused:true,
        duplicateIds:[]});
    const readingChecks = await win.webContents.executeJavaScript(`(() => {
        const opener = document.querySelector('.reply-read-button');
        opener.focus(); opener.click();
        changeReadingFont(0.3);
        document.dispatchEvent(new KeyboardEvent('keydown', {key:'2',bubbles:true}));
        const remembered = _readingFontScale === 1.3;
        changeReadingFont(NaN);
        const finite = Number.isFinite(_readingFontScale);
        let generated = false;
        const answer = document.querySelector('.ai-answer-btn');
        const original = answer.onclick;
        answer.onclick = () => {generated = true;};
        document.dispatchEvent(new KeyboardEvent('keydown', {key:'c',bubbles:true}));
        answer.onclick = original;
        closeReadingMode();
        const focusRestored = document.activeElement === opener;
        whisperStorage.removeItem('readingFontScale');
        return {remembered,finite,focusRestored,blocked:!generated};
    })()`);
    assert.deepStrictEqual(readingChecks, {remembered:true,finite:true,focusRestored:true,blocked:true});
    const selectionChecks = await win.webContents.executeJavaScript(`(() => {
        const host = document.getElementById('replyCockpitOptions');
        const buttons = [...host.querySelectorAll('.reply-choice')];
        buttons[2].focus(); buttons[2].click();
        const selectedText = host.querySelector('.reply-option-card:not([hidden]) .reply-option-pronunciation').textContent;
        const onlyOne = host.querySelectorAll('.reply-option-card:not([hidden])').length === 1;
        const pressed = buttons[2].getAttribute('aria-pressed') === 'true';
        const selectedKey = host.dataset.selectedKey;
        const data = [{translation:'少し遅れるかもしれません。',turkish:'Biraz gecikebilirim.',romanized:'Sukoşi okureru kamo şiremasen.',language:'ja'},
          {translation:'はい、会議のあと駅で会いましょう。',turkish:'Evet, toplantıdan sonra istasyonda buluşalım.',romanized:'Hay, kaigi-no ato eki-de aymaşo.',language:'ja'}];
        renderReplyCockpit(1, data, 'ja', 'Japonca', false);
        const preserved = host.dataset.selectedKey === selectedKey && host.querySelector('.reply-option-card:not([hidden]) .reply-option-pronunciation').textContent === selectedText;
        const choiceFocus = document.activeElement.classList.contains('reply-choice') && document.activeElement.getAttribute('aria-pressed') === 'true';
        return {onlyOne,pressed,preserved,choiceFocus};
    })()`);
    assert.deepStrictEqual(selectionChecks, {onlyOne:true,pressed:true,preserved:true,choiceFocus:true});
    // Sonraki ekran kontrolleri dört seçenekli ilk durumu kullanır.
    await win.loadFile(fixturePath);
    await new Promise(resolve => setTimeout(resolve, 150));
    const designChecks = await win.webContents.executeJavaScript(`(() => {
        document.body.classList.add('controls-collapsed');
        const main = document.querySelector('.transcription-area').getBoundingClientRect();
        toggleControlPanel();
        const stableWidth = main.width === document.querySelector('.transcription-area').getBoundingClientRect().width;
        const close = document.querySelector('.settings-heading button');
        const closeBox = close.getBoundingClientRect();
        const closeVisible = closeBox.top >= 0 && closeBox.bottom <= innerHeight;
        close.focus(); close.click();
        const returned = document.activeElement.id === 'controlsToggleBtn';
        const box = document.querySelector('.ai-suggestion-box');
        const header = box.querySelector('.suggestion-toggle');
        const headerFits = header.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom;
        toggleSuggestionBox(box.id);
        const expanded = getComputedStyle(box.querySelector('.suggestion-content')).display !== 'none';
        toggleSuggestionBox(box.id);
        const details = document.querySelector('.history-disclosure');
        details.open = true;
        const filters = details.querySelector('.transcript-history-filters');
        const filtersVisible = filters.getBoundingClientRect().height > 0;
        details.open = false;
        return {stableWidth,returned,headerFits,expanded,filtersVisible,closeVisible};
    })()`);
    assert.deepStrictEqual(designChecks, {stableWidth:true,returned:true,headerFits:true,expanded:true,filtersVisible:true,closeVisible:true});
    const searchClear = await win.webContents.executeJavaScript(`(async () => {
        const input = document.getElementById('transcriptSearchInput');
        const originalFetch = window.fetch;
        let finish;
        window.fetch = () => new Promise(resolve => { finish = resolve; });
        input.value = 'önceki sorgu';
        input.dispatchEvent(new Event('input', {bubbles:true}));
        const clearVisible = !document.getElementById('transcriptSearchClear').hidden;
        const pending = searchFullTranscriptHistory(input.value);
        document.getElementById('transcriptSearchClear').click();
        finish({ok:true,json:async()=>({transcriptions:[{id:1,text:'Eski sonuç'}]})});
        await pending;
        window.fetch = originalFetch;
        return {clearVisible,empty:input.value === '',focused:document.activeElement === input,
            staleHidden:document.getElementById('transcriptSearchResults').style.display === 'none'};
    })()`);
    assert.deepStrictEqual(searchClear, {clearVisible:true,empty:true,focused:true,staleHidden:true});
    await win.webContents.executeJavaScript(`toggleLatencyDetails(); window.scrollTo(0, 0); document.querySelector('.control-panel').scrollTop = 0;`);

    for (const [width, height] of sizes) {
        win.setSize(width, height);
        await win.webContents.executeJavaScript(`document.body.classList.remove('controls-collapsed'); window.scrollTo(0, 0);`);
        await new Promise(resolve => setTimeout(resolve, 250));
        const geometry = await win.webContents.executeJavaScript(`({
            overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            transcript: !!document.querySelector('.transcription-area'),
            cockpit: !!document.querySelector('.reply-cockpit'),
            buttons: [...document.querySelectorAll('#replyCockpitOptions .reply-option-card:not([hidden]) button, #replyCockpitOptions .reply-choice')].every(b=>b.getBoundingClientRect().width>0)
        })`);
        assert.strictEqual(geometry.overflow, false, width + 'px yatay tasma');
        assert(geometry.transcript && geometry.cockpit && geometry.buttons);
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(outputDir, `${width}x${height}-dark.png`), image.toPNG());
        // Gizlenen ayarlar dar ekranda ikinci bir sütun bırakmamalı.
        await win.webContents.executeJavaScript(`document.body.classList.add('controls-collapsed')`);
        const layout = await win.webContents.executeJavaScript(`(() => {
            const panel = document.querySelector('.transcription-area').getBoundingClientRect();
            const reply = document.querySelector('.reply-cockpit').getBoundingClientRect();
            const transcriptList = document.querySelector('.transcription-list').getBoundingClientRect();
            const filters = document.querySelector('.transcript-history-filters');
            return {width: innerWidth, right: Math.max(panel.right, reply.right),
                stacked: reply.top >= panel.bottom,
                replyBeforeTranscript: reply.right <= panel.left,
                transcriptWider: panel.width >= reply.width * 1.45,
                panelHeight: panel.height,
                replyHeight: reply.height,
                transcriptListHeight: transcriptList.height,
                filtersFit: filters.scrollWidth <= filters.clientWidth};
        })()`);
        assert(layout.right <= layout.width, width + 'px kapalı ayarlarda taşma');
        assert(layout.filtersFit, width + 'px arama filtrelerinde taşma');
        assert(layout.transcriptListHeight >= 300,
            width + 'px konusma listesi uzun metinler icin en az 300px olmali');
        if (layout.width <= 980) assert(layout.stacked, width + 'px tek sütun düzeni');
        if (layout.width > 980) {
            assert(layout.replyBeforeTranscript, width + 'px cevap alani solda olmali');
            assert(layout.transcriptWider, width + 'px konusma alani cevap alanindan belirgin genis olmali');
            assert(layout.panelHeight >= layout.replyHeight + 75,
                width + 'px konusma alani cevap alanindan asagi dogru daha uzun olmali');
        }
        await win.webContents.executeJavaScript(`window.scrollTo(0, 0)`);
        await new Promise(resolve => setTimeout(resolve, 250));
        fs.writeFileSync(path.join(outputDir, `${width}x${height}-focused.png`),
            (await win.webContents.capturePage()).toPNG());
        await win.webContents.executeJavaScript(`document.body.classList.remove('controls-collapsed')`);
    }

    win.setSize(1440, 900);
    await win.webContents.executeJavaScript(`document.body.classList.add('light-mode', 'controls-collapsed'); updateThemeButton(true)`);
    await new Promise(resolve => setTimeout(resolve, 500));
    fs.writeFileSync(path.join(outputDir, '1440x900-light.png'), (await win.webContents.capturePage()).toPNG());
    await win.webContents.executeJavaScript(`document.body.classList.add('light-mode'); openReadingMode(
        'Sukoşi okureru kamo şiremasen. Çok uzun bir okunuş satırı taşmadan devam etmeli.',
        '少し遅れるかもしれません。','Biraz gecikebilirim.','ja')`);
    win.setSize(600, 800);
    await new Promise(resolve => setTimeout(resolve, 80));
    const modal = await win.webContents.executeJavaScript(`({
        role: document.getElementById('readingOverlay').getAttribute('role'),
        visible: document.getElementById('readingOverlay').classList.contains('visible'),
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        focused: document.activeElement.className
    })`);
    assert.strictEqual(modal.role, 'dialog'); assert(modal.visible); assert.strictEqual(modal.overflow, false);
    assert(modal.focused.includes('reading-close-btn'));
    fs.writeFileSync(path.join(outputDir, '600x800-light-reading.png'), (await win.webContents.capturePage()).toPNG());
    const readingFooter = await win.webContents.executeJavaScript(`(() => {
        const dialog = document.querySelector('.reading-dialog');
        dialog.scrollTop = dialog.scrollHeight;
        const close = dialog.querySelector('.reading-close-btn').getBoundingClientRect();
        const controls = dialog.querySelectorAll('.reading-audio-actions button');
        let slowRate = null;
        const originalSpeak = speakText;
        speakText = (_text, _lang, rate) => {slowRate = rate;};
        controls[1].click();
        speakText = originalSpeak;
        return {slowRate,closeVisible:close.top >= 0 && close.bottom <= innerHeight,
            audioVisible:controls[2].getBoundingClientRect().bottom <= innerHeight};
    })()`);
    assert.deepStrictEqual(readingFooter, {slowRate:0.65,closeVisible:true,audioVisible:true});
    const favoriteChecks = await win.webContents.executeJavaScript(`(() => {
        closeReadingMode();
        whisperStorage.setItem(FAVORITES_KEY, JSON.stringify([null, 3, {translation:7},
            {translation:'Merhaba',turkish:{bad:true}},
            {translation:'こんにちは',turkish:'İyi günler',romanized:'Konniçiva',lang:'ja'}]));
        renderFavorites();
        const sanitized = loadFavorites().length === 2 && loadFavorites()[0].turkish === '';
        document.getElementById('favoritesSearch').value = 'İYİ';
        renderFavorites();
        const filtered = document.querySelectorAll('#favoritesList .mini-card').length === 1;
        const deleteButton = document.querySelector('#favoritesList button[title="Kalıplardan sil"]');
        saveFavorite('Yeni kayıt','','','tr');
        // Eski dugme listeden kopti; olay yonlendirme icin sayfaya geri eklenir.
        document.body.append(deleteButton);
        deleteButton.click();
        deleteButton.remove();
        const correctDelete = loadFavorites().map(f=>f.translation).join('|') === 'Yeni kayıt|Merhaba';
        deleteFavorite(-1);
        const invalidDeleteIgnored = loadFavorites().length === 2;
        document.getElementById('favoritesSearch').value = '';
        const options = [{translation:'こんにちは',turkish:'Merhaba',romanized:'Konniçiva',language:'ja'}];
        selectReplyTarget('regression','Odak testi',true);
        renderReplyCockpit('regression',options,'ja','Japonca',true);
        document.querySelector('[data-reply-action="save"]').click();
        const savedFromCard = loadFavorites()[0].romanized === 'Konniçiva';
        document.querySelector('[data-reply-action="listen"]').focus();
        renderReplyCockpit('regression',options,'ja','Japonca',false);
        const actionPreserved = document.activeElement.dataset.replyAction === 'listen';
        const opener = document.querySelector('.reply-read-button');
        opener.focus(); opener.click();
        renderReplyCockpit('regression',options,'ja','Japonca',false);
        closeReadingMode();
        const replacedFocus = !opener.isConnected && document.activeElement.classList.contains('reply-read-button');
        whisperStorage.removeItem(FAVORITES_KEY);
        return {sanitized,filtered,correctDelete,invalidDeleteIgnored,savedFromCard,actionPreserved,replacedFocus};
    })()`);
    assert.deepStrictEqual(favoriteChecks, {sanitized:true,filtered:true,correctDelete:true,
        invalidDeleteIgnored:true,savedFromCard:true,actionPreserved:true,replacedFocus:true});
    const translationChecks = await win.webContents.executeJavaScript(`(() => {
        addTranscription({id:999,text:'Translation status test',translation_status:'pending'},true);
        const item = document.querySelector('[data-transcription-id="999"]');
        const pending = item.querySelector('.translation-status-note')?.textContent.includes('sırada');
        addTranscription({id:999,text:'Translation status test',translation_status:'failed'},true);
        const failed = item.querySelector('.translation-status-note')?.textContent.includes('yeniden');
        updateTranscriptTranslationStatus(item,'skipped');
        const skipped = item.querySelector('.translation-status-note')?.textContent.includes('atlandı');
        appendInlineTranslationToItem(item,'Çeviri sonucu','TR');
        updateTranscriptTranslationStatus(item,'failed');
        const completed = !item.querySelector('.translation-status-note');
        return {pending,failed,skipped,completed};
    })()`);
    assert.deepStrictEqual(translationChecks, {pending:true,failed:true,skipped:true,completed:true});
    const liveChecks = await win.webContents.executeJavaScript(`(async () => {
        const originalFetch = window.fetch;
        setupSocketListeners();
        showPartialPreview({text:'Hello world',stable_text:'Hello',draft_text:'world'});
        const stableNode = document.querySelector('.partial-stable');
        showPartialPreview({text:'Hello world again',stable_text:'Hello',draft_text:'world again'});
        const stableDom = stableNode === document.querySelector('.partial-stable') && stableNode.textContent === 'Hello ';
        clearPartialPreview();
        for(let id=1000;id<1020;id++) addTranscription({id,text:'Uzun test konuşması '+id+' — '.repeat(20),source:'system'},true);
        const list = document.getElementById('transcriptionList');
        list.scrollTop=450; updateTranscriptFollow();
        const anchor=[...list.children].find(el=>el.getBoundingClientRect().bottom>list.getBoundingClientRect().top+1);
        const top=anchor.getBoundingClientRect().top;
        addTranscription({id:1021,text:'Yeni konuşma geldi. '.repeat(12),source:'system'},true);
        const anchored = Math.abs(anchor.getBoundingClientRect().top-top)<2 && !document.getElementById('backToLive').hidden;
        backToLiveTranscript();
        const follows = list.scrollTop===0 && document.getElementById('backToLive').hidden;
        const id=1010;
        _replyTargetId=null;
        transcriptNode(id).dataset.instanceId='original-backend';
        openTranscriptEditor(id);
        let editor=transcriptNode(id).querySelector('.transcript-editor');
        editor.querySelector('textarea').value='Düzeltilmiş cümle';
        let finish, count=0;
        let correctionInstance;
        window.fetch=(url, options)=>{correctionInstance=JSON.parse(options.body).instance_id;count++;return new Promise(resolve=>{finish=resolve;});};
        const save=saveTranscriptCorrection(id); await saveTranscriptCorrection(id);
        const duplicateBlocked=count===1 && editor.dataset.busy==='true' && correctionInstance==='original-backend';
        finish({ok:false,status:503,json:async()=>({success:false,error:'Bağlantı yok'})}); await save;
        const draftKept=editor.querySelector('textarea').value==='Düzeltilmiş cümle' && editor.dataset.busy==='false';
        window.fetch=async()=>({ok:false,status:409,json:async()=>({success:false,record:{id,text:'Başka penceredeki düzeltme',revision:1,translation_status:'pending'}})});
        await saveTranscriptCorrection(id);
        const conflict=editor.querySelector('textarea').value==='Düzeltilmiş cümle' && editor.dataset.revision==='1' && transcriptionTexts[id]==='Başka penceredeki düzeltme';
        let regenerated=0;
        const originalGet=getAIResponseById;
        getAIResponseById=()=>{regenerated++;};
        editor.dataset.refreshAnswer='true';
        window.fetch=async()=>({ok:true,status:200,json:async()=>({success:true,record:{id,text:'Düzeltilmiş cümle',revision:2,translation_status:'pending'}})});
        await saveTranscriptCorrection(id);
        getAIResponseById=originalGet;
        const saved=transcriptionTexts[id]==='Düzeltilmiş cümle' && !transcriptNode(id).querySelector('.transcript-editor') && regenerated===1;
        socket._events.transcription_translation({id,revision:0,translation:'ESKİ ÇEVİRİ',target_lang:'TR'});
        const oldSocketIgnored=!transcriptNode(id).textContent.includes('ESKİ ÇEVİRİ');
        const btn=transcriptNode(1011).querySelector('.ai-translate-btn');
        window.fetch=()=>new Promise(resolve=>{finish=resolve;});
        const ai=getAIResponse(1011,transcriptionTexts[1011],'translate',btn);
        applyTranscriptCorrection({id:1011,text:'Yeni kaynak',revision:1,translation_status:'pending'});
        finish({ok:true,json:async()=>({success:true,translation:'GECİKEN YANIT',romanized:'eski'})}); await ai;
        const oldHttpIgnored=!transcriptNode(1011).textContent.includes('GECİKEN YANIT');
        renderPipelineStages({capturing:true,capture_phase:'waiting_silence',silence_seconds:.9,asr_active:false,audio_queue:0,translation_active:0,translation_waiting:0});
        const stages=document.getElementById('pipelineSummary').textContent.includes('bitmesi');
        document.getElementById('deviceSelect').innerHTML='<option value="0">Test cihazı</option>';
        window.fetch=async()=>({ok:true,json:async()=>({success:true,live:false,measurement:{status:'quiet',rms_dbfs:-45}})});
        await runAudioTest();
        const audio=document.getElementById('audioTestStatus').textContent.includes('çok düşük') && !document.getElementById('audioTestButton').disabled;
        showAudioDiagnostic({status:'disconnected'});
        const disconnect=document.getElementById('liveAudioState').textContent.includes('kesildi');
        window.fetch=originalFetch;
        return {stableDom,anchored,follows,duplicateBlocked,draftKept,conflict,saved,oldSocketIgnored,oldHttpIgnored,stages,audio,disconnect};
    })()`);
    assert(Object.values(liveChecks).every(Boolean), JSON.stringify(liveChecks));
    win.setSize(1440, 900);
    await win.loadFile(fixturePath);
    await win.webContents.executeJavaScript(`window.scrollTo(0,0); backToLiveTranscript(); openTranscriptEditor(1); document.querySelector('.pipeline-details').open=true; renderPipelineStages({capturing:true,capture_phase:'waiting_silence',silence_seconds:.9,asr_active:false,audio_queue:0,translation_active:0,translation_waiting:0}); showAudioDiagnostic({status:'ok',rms_dbfs:-22});`);
    await new Promise(resolve => setTimeout(resolve, 250));
    fs.writeFileSync(path.join(outputDir, '1440x900-live-edit.png'), (await win.webContents.capturePage()).toPNG());
    await win.loadFile(fixturePath);
    const toolsChecks = await win.webContents.executeJavaScript(`(async () => {
        const oldFetch = window.fetch;
        const input = document.getElementById('ownReplyText');
        const button = document.getElementById('ownReplyTranslate');
        document.getElementById('aiTargetLang').value = 'ja';
        document.getElementById('replyComposerPanel').open = true;
        input.value = ' ';
        await translateOwnReply();
        const validation = input.getAttribute('aria-invalid') === 'true' && document.activeElement === input;
        input.value = 'Biraz gecikeceğim.';
        let finish, requestBody, count = 0;
        window.fetch = (url, init) => { count++; requestBody = JSON.parse(init.body); return new Promise(resolve => {finish=resolve;}); };
        const pending = translateOwnReply();
        await translateOwnReply();
        const busy = button.disabled && count === 1 && requestBody.mode === 'translate_dual' && requestBody.target_lang === 'ja';
        finish({ok:true,json:async()=>({success:true,native:'少し遅れます。',turkish:input.value,romanized:'Sukoşi okuremas.'})});
        await pending;
        const success = document.querySelector('.reply-option-pronunciation').textContent === 'Sukoşi okuremas.' && !button.disabled && input.value === 'Biraz gecikeceğim.';
        window.fetch = async()=>{throw new Error('Bağlantı hatası');};
        await translateOwnReply();
        const failure = !button.disabled && input.value === 'Biraz gecikeceğim.' && document.getElementById('ownReplyStatus').textContent.includes('Bağlantı');
        window.fetch = () => new Promise(resolve => {finish=resolve;});
        const stale = translateOwnReply();
        selectReplyTarget('new-choice','Yeni seçim',true);
        renderReplyCockpit('new-choice',[{translation:'New',turkish:'Yeni',romanized:'Nyu'}],'en','İngilizce',false);
        finish({ok:true,json:async()=>({success:true,native:'Old',romanized:'Eski',turkish:'Eski'})});
        await stale;
        const staleIgnored = document.querySelector('.reply-option-pronunciation').textContent === 'Nyu';
        const beforeQuick = count;
        renderQuickPhrases();
        document.querySelector('.quick-phrase-choice').click();
        const quick = count === beforeQuick && document.querySelector('.reply-option-pronunciation').textContent === QUICK_PHRASES.ja[0].o;
        document.getElementById('aiTargetLang').value = 'fi'; renderQuickPhrases();
        const unavailable = !document.querySelector('.quick-phrase-choice') && document.getElementById('quickPhrasesList').textContent.includes('hazır kalıp yok');
        document.getElementById('aiTargetLang').value = 'ja'; renderQuickPhrases();
        const micCalls = [];
        window.fetch = async (url, init) => {micCalls.push(JSON.parse(init.body)); return {ok:true,json:async()=>({success:true,processing:micCalls.length>1})};};
        toggleOwnReplyMic(); await altPttCommandChain;
        const micActive = altPttHeld && document.getElementById('ownReplyMic').getAttribute('aria-pressed') === 'true';
        toggleOwnReplyMic(); await altPttCommandChain;
        const micStops = !altPttHeld && micCalls.length === 2 && micCalls[0].active && !micCalls[1].active && micCalls[0].recording_id === micCalls[1].recording_id;
        showOwnMicResult({success:true,recording_id:altPttRecordingId,id:123,original:'Merhaba',translation:'こんにちは',romanized:'Konniçiva',target_lang:'JA'});
        const micResult = document.querySelector('.reply-option-pronunciation').textContent === 'Konniçiva';
        document.getElementById('deviceSelect').innerHTML = '<option value="0">Test ses cihazı</option>';
        updateReadiness({model_loaded:true,model_name:'tiny',ai_key_status:'unverified'});
        const unverified = document.getElementById('readyAi').textContent.includes('Henüz doğrulanmadı') && document.getElementById('readinessSummary').textContent === '2/3 hazır';
        updateReadiness({ai_key_status:'valid'});
        const ready = document.getElementById('readinessSummary').textContent === '3/3 hazır';
        window.fetch = async()=>{throw new Error('offline');};
        await refreshReadiness();
        const offline = document.getElementById('readinessSummary').textContent.includes('başarısız') && !document.getElementById('readinessRefresh').disabled;
        window.fetch = oldFetch;
        return {validation,busy,success,failure,staleIgnored,quick,unavailable,micActive,micStops,micResult,unverified,ready,offline};
    })()`);
    assert(Object.values(toolsChecks).every(Boolean), JSON.stringify(toolsChecks));
    await win.loadFile(fixturePath);
    win.setSize(1440, 900);
    await win.webContents.executeJavaScript(`document.body.classList.add('controls-collapsed'); document.getElementById('cockpitLatencyDetails').hidden=true; document.getElementById('replyComposerPanel').open=true; document.getElementById('ownReplyText').value='Biraz gecikeceğim, beni bekler misin?'; renderQuickPhrases();`);
    await new Promise(resolve => setTimeout(resolve, 800));
    fs.writeFileSync(path.join(outputDir,'1440x900-composer.png'), (await win.webContents.capturePage()).toPNG());
    win.setSize(600, 800);
    await win.webContents.executeJavaScript(`document.body.classList.add('light-mode'); document.getElementById('replyCockpit').scrollIntoView();`);
    await new Promise(resolve => setTimeout(resolve, 800));
    const composerColors = await win.webContents.executeJavaScript(`({surface:getComputedStyle(document.getElementById('ownReplyText')).backgroundColor, text:getComputedStyle(document.getElementById('ownReplyText')).color})`);
    assert.strictEqual(composerColors.surface, 'rgb(245, 247, 250)');
    assert.strictEqual(composerColors.text, 'rgb(23, 27, 30)');
    fs.writeFileSync(path.join(outputDir,'600x800-composer-light.png'), (await win.webContents.capturePage()).toPNG());
    win.setSize(1440, 900);
    await win.webContents.executeJavaScript(`document.body.classList.remove('light-mode'); document.getElementById('replyComposerPanel').open=false; document.getElementById('quickPhrasesPanel').open=true; document.getElementById('readinessPanel').open=true; window.scrollTo(0,0);`);
    await new Promise(resolve => setTimeout(resolve, 800));
    fs.writeFileSync(path.join(outputDir,'1440x900-tools.png'), (await win.webContents.capturePage()).toPNG());
    const emptyHtml = fixtureHtml().replace(/<script>\s*window.fetch = async url[\s\S]*?<\/script><\/body>/, '</body>');
    const emptyPath = path.join(outputDir, 'empty.html');
    fs.writeFileSync(emptyPath, emptyHtml, 'utf8');
    await win.loadFile(emptyPath);
    win.setSize(1440, 900);
    await win.webContents.executeJavaScript(`whisperStorage.removeItem('controlsCollapsed'); document.body.classList.add('controls-collapsed'); document.body.classList.remove('light-mode'); window.scrollTo(0,0);`);
    await new Promise(resolve => setTimeout(resolve, 800));
    fs.writeFileSync(path.join(outputDir, '1440x900-empty.png'), (await win.webContents.capturePage()).toPNG());
    const readinessChecks = await win.webContents.executeJavaScript(`(async () => {
        updateSetupChecklist({model_loaded:true});
        updateSetupChecklist({ai_key_status:'valid'});
        updateSetupChecklist();
        const partial = document.getElementById('setupModel').dataset.ready === 'true';
        updateSetupChecklist({model_loaded:false});
        const cleared = document.getElementById('setupModel').dataset.ready === 'false';
        const oldFetch = window.fetch;
        try {
            window.fetch = async () => ({ok:true,json:async()=>({model_loaded:true,model_name:'tiny'})});
            await refreshReadiness();
            return {partial,cleared,refreshed:document.getElementById('setupModel').dataset.ready === 'true'};
        } finally {window.fetch = oldFetch;}
    })()`);
    assert(Object.values(readinessChecks).every(Boolean), JSON.stringify(readinessChecks));
    const setupOpens = await win.webContents.executeJavaScript(`(() => {
        document.getElementById('setupModel').click();
        return !document.body.classList.contains('controls-collapsed') && document.activeElement.id === 'modelLoadBtn';
    })()`);
    assert(setupOpens, 'Kurulum adımı kapalı ayarları açmalı ve hedefe odaklanmalı');
    await win.webContents.executeJavaScript(`document.querySelector('.control-panel').scrollTop = 0`);
    await new Promise(resolve => setTimeout(resolve, 250));
    fs.writeFileSync(path.join(outputDir, '1440x900-settings.png'), (await win.webContents.capturePage()).toPNG());
    // Dar ekranda cevap alanını da görünür konumda kaydet.
    await win.loadFile(fixturePath);
    win.setSize(600, 800);
    await win.webContents.executeJavaScript(`document.body.classList.add('controls-collapsed'); document.getElementById('replyCockpit').scrollIntoView();`);
    await new Promise(resolve => setTimeout(resolve, 300));
    fs.writeFileSync(path.join(outputDir, '600x800-reply.png'), (await win.webContents.capturePage()).toPNG());
    // Yardımcı pencere aynı renk tokenlarını kullanır; kapanış platform işidir.
    const modeChecks = await win.webContents.executeJavaScript(`(async () => {
        const oldFetch=window.fetch, oldApi=window.electronAPI;
        const commands=[];
        window.electronAPI={overlayControl:async action=>{commands.push(action);return {success:true};}};
        window.fetch=async (_url,options)=>({ok:true,json:async()=>({success:true,settings:{game_mode:JSON.parse(options.body).enabled}})});
        renderGameMode({game_mode:false});
        await toggleGameMode();
        const on=document.getElementById('gameModeBtn').getAttribute('aria-pressed')==='true' && commands.includes('open');
        await toggleGameMode();
        const off=document.getElementById('gameModeBtn').getAttribute('aria-pressed')==='false' && commands.includes('close');
        window.fetch=oldFetch;window.electronAPI=oldApi;
        return {on,off};
    })()`);
    assert(modeChecks.on && modeChecks.off, JSON.stringify(modeChecks));
    const discordChecks = await win.webContents.executeJavaScript(`(async () => {
        const oldFetch=window.fetch, oldApi=window.electronAPI;
        const mode=document.getElementById('captureModeSelect'); const previousMode=mode.value;
        try {
            window.electronAPI=undefined;
            window.fetch=async (_url,options)=>({ok:true,json:async()=>({success:true,settings:{discord_mode:JSON.parse(options.body).enabled}})});
            renderDiscordMode({discord_mode:false});
            mode.value='system'; await toggleDiscordMode();
            const on=document.getElementById('discordModeBtn').getAttribute('aria-pressed')==='true';
            syncSilenceSlider(); const fixed=document.getElementById('silenceDuration').disabled;
            mode.value='mic'; syncSilenceSlider();
            const inactive=!document.getElementById('silenceDuration').disabled && /mikrofonda etkin değil|inactive for microphone/.test(document.getElementById('discordModeStatus').textContent);
            renderAudioPressure({queued_audio_seconds:2.3,asr_rtf:1.4,dropped_audio_count:2,dropped_audio_seconds:3,overloaded:true});
            const pressure=document.getElementById('audioPressureMetrics').textContent.includes('1.40') && !document.getElementById('audioPressureAdvice').hidden;
            await toggleDiscordMode();
            const off=document.getElementById('discordModeBtn').getAttribute('aria-pressed')==='false';
            return {on,fixed,inactive,pressure,off};
        } finally {window.fetch=oldFetch;window.electronAPI=oldApi;mode.value=previousMode;syncSilenceSlider();}
    })()`);
    assert(Object.values(discordChecks).every(Boolean), JSON.stringify(discordChecks));
    const settingsChecks = await win.webContents.executeJavaScript(`(async () => {
        const oldFetch = window.fetch, oldConfirm = window.confirm, oldAlert = showAlert;
        const wasCapturing = isCapturing;
        const alerts = [];
        showAlert = (message, type) => alerts.push({message, type});
        window.confirm = () => true;
        try {
            speakers = {'1': {name:'Test speaker', count:1, color:1}};
            speakerColors = {'1':1};
            renderSpeakerSummary();
            window.fetch = async () => ({ok:false, json:async()=>({success:true})});
            await resetSpeakers();
            const failedResetPreserved = Boolean(speakers['1'])
                && document.querySelector('#speakersList .speaker-name-input')?.value === 'Test speaker'
                && alerts.at(-1).type === 'error';
            let finishName;
            window.fetch = () => new Promise(resolve => {finishName = resolve;});
            const savingName = updateSpeakerName('1','  New speaker  ');
            const nameInputBusy = document.querySelector('#speakersList .speaker-name-input').disabled
                && document.querySelector('#speakersList .speaker-name-input').value === 'New speaker'
                && speakers['1'].name === 'Test speaker';
            finishName({ok:false,status:500,json:async()=>({success:true})});
            await savingName;
            const nameRollback = document.querySelector('#speakersList .speaker-name-input').value === 'Test speaker'
                && !document.querySelector('#speakersList .speaker-name-input').disabled;
            window.fetch = async () => ({ok:true,json:async()=>({success:true})});
            await updateSpeakerName('1','  New speaker  ');
            const nameConfirmed = speakers['1'].name === 'New speaker'
                && document.querySelector('#speakersList .speaker-name-input').value === 'New speaker';
            let finishReset, calls = 0;
            window.fetch = () => {calls++; return new Promise(resolve => {finishReset = resolve;});};
            const pendingReset = resetSpeakers();
            const buttonBusy = document.getElementById('resetSpeakersBtn').disabled;
            await resetSpeakers();
            finishReset({ok:true, json:async()=>({success:true})});
            await pendingReset;
            const successfulReset = Object.keys(speakers).length === 0
                && !document.getElementById('resetSpeakersBtn').disabled && calls === 1;
            let finishLoad, loadCalls = 0;
            selectModel('medium');
            window.fetch = () => {loadCalls++; return new Promise(resolve => {finishLoad = resolve;});};
            const loading = loadSelectedModel();
            const loadBusy = document.getElementById('modelLoadBtn').disabled;
            selectModel('tiny');
            await loadSelectedModel();
            finishLoad({ok:true,json:async()=>({success:true,device:'cpu'})});
            await loading;
            const loadOwnership = loadBusy && loadCalls === 1 && selectedModel === 'tiny'
                && document.getElementById('statusText').textContent.includes('medium')
                && document.getElementById('readyModel').textContent.includes('medium');
            window.fetch = async () => ({ok:false,status:500,json:async()=>({success:true})});
            await loadSelectedModel();
            const loadRecovery = !document.getElementById('modelLoadBtn').disabled
                && !document.getElementById('downloadProgress').classList.contains('active')
                && alerts.at(-1).type === 'error';
            isCapturing = true;
            document.getElementById('startBtn').disabled = true;
            document.getElementById('statusText').textContent = 'Dinleniyor';
            window.fetch = async () => ({ok:true, json:async()=>({installed:['tiny'], current_model:'tiny'})});
            await checkInstalledModels();
            const capturePreserved = document.getElementById('startBtn').disabled
                && document.getElementById('statusText').textContent === 'Dinleniyor';
            isCapturing = false;
            await checkInstalledModels();
            const modelReady = selectedModel === 'tiny' && !document.getElementById('startBtn').disabled
                && !document.querySelector('[data-model="medium"]').classList.contains('installed');
            window.fetch = async () => ({ok:true, json:async()=>({installed:[], current_model:null})});
            await checkInstalledModels();
            const modelMissing = document.getElementById('startBtn').disabled;
            window.fetch = async () => {throw Error('fixture offline');};
            await checkInstalledModels();
            const modelErrorVisible = alerts.at(-1).type === 'error';
            return {nameInputBusy, nameRollback, nameConfirmed, loadOwnership, loadRecovery, failedResetPreserved, buttonBusy, successfulReset, capturePreserved,
                modelReady, modelMissing, modelErrorVisible};
        } finally {
            window.fetch = oldFetch; window.confirm = oldConfirm; showAlert = oldAlert;
            isCapturing = wasCapturing;
        }
    })()`);
    assert(Object.values(settingsChecks).every(Boolean), JSON.stringify(settingsChecks));
    const exportChecks = await win.webContents.executeJavaScript(`(async () => {
        const oldFetch=window.fetch, oldAlert=showAlert, oldCreate=document.createElement;
        const oldUrl=URL.createObjectURL;
        let lastBlob, filename='', clicks=0;
        const alerts=[];
        showAlert=(message,type)=>alerts.push({message,type});
        URL.createObjectURL=blob=>{lastBlob=blob;return oldUrl.call(URL,blob);};
        document.createElement=function(tag,...args){
            const el=oldCreate.call(document,tag,...args);
            if(tag==='a') el.click=()=>{clicks++;filename=el.download;};
            return el;
        };
        try {
            window.fetch=async()=>({ok:false,status:500,json:async()=>({transcriptions:[{text:'fixture'}]})});
            await downloadTranscriptions();
            const rejected=clicks===0 && alerts.at(-1).type==='error'
                && !alerts.at(-1).message.includes('İndirilecek kayıt yok');
            document.getElementById('exportFormat').value='srt';
            // B07: olcumsuz kayit uydurma zamanla yazilmaz; olculmus kayit kendi zamaniyla yazilir.
            window.fetch=async()=>({ok:true,json:async()=>({transcriptions:[
                {text:'Bir'}, {text:'İkinci kayıt',start_seconds:3,end_seconds:5.5,timeline_id:'i:1'}]})});
            await downloadTranscriptions();
            const srtText=await lastBlob.text();
            const validSrt=srtText.includes('00:00:03,000 --> 00:00:05,500') && !srtText.includes('Bir');
            let finish;
            window.fetch=()=>new Promise(resolve=>{finish=resolve;});
            document.getElementById('exportFormat').value='txt';
            const pending=downloadTranscriptions();
            document.getElementById('exportFormat').value='json';
            finish({ok:true,json:async()=>({transcriptions:[{text:'Türkçe ı ş ğ'}]})});
            await pending;
            const formatPreserved=filename.endsWith('.txt') && (await lastBlob.text()).includes('Türkçe ı ş ğ');
            return {rejected,validSrt,formatPreserved};
        } finally {
            window.fetch=oldFetch;showAlert=oldAlert;document.createElement=oldCreate;URL.createObjectURL=oldUrl;
        }
    })()`);
    assert(Object.values(exportChecks).every(Boolean),JSON.stringify(exportChecks));
    await win.loadFile(fixturePath);
    win.setSize(1280, 720);
    const speakerTurnChecks = await win.webContents.executeJavaScript(`(async () => {
        speakerDiarizationEnabled = true;
        const turns = [
            {start:0,end:1,text:'Açık',speaker_id:'11',speaker_name:'Ada'},
            {start:1,end:2,text:'Selam!',speaker_id:'22',speaker_name:'Bora'},
            {start:2,end:3,text:'Tamam.',speaker_id:null,speaker_name:null},
            {start:3,end:4,text:'Görüşürüz.',speaker_id:'11',speaker_name:'Ada'}
        ];
        const text = turns.map(turn => turn.text).join(' ');
        const record = {id:8000,revision:0,text,speaker_id:null,speaker_turns:turns,timestamp:'12:00',model_language:'TR'};
        const before = document.getElementById('totalCount').textContent;
        addTranscription({...record, speaker_turns:undefined}, true);
        const row = transcriptNode(8000);
        const missingBeforeReconnect = !row.querySelector('.speaker-turns');
        addTranscription(record, true);
        addTranscription(record, true);
        whisperI18n.setLanguage('en');
        await new Promise(resolve => setTimeout(resolve,0));
        const hydrated = row.querySelectorAll('.speaker-turn').length === 4
            && getComputedStyle(row.querySelector('.transcription-original')).display === 'none'
            && document.getElementById('totalCount').textContent === before
            && transcriptionTexts[8000] === text && speakers['11'].count === 1;
        const localized = row.querySelector('.speaker-unknown-label').textContent === 'Speaker unclear'
            && row.querySelector('.speaker-turn-text').textContent === 'Açık';
        const renamedTurns = turns.map(turn => turn.speaker_id === '11'
            ? {...turn, speaker_name:'<img src=x onerror=alert(1)>'} : turn);
        addTranscription({...record, speaker_turns:renamedTurns}, true);
        const renamed = [...row.querySelectorAll('[data-speaker-id]')].filter(n => n.dataset.speakerId === '11')
            .every(n => n.querySelector('.speaker-label').textContent === '<img src=x onerror=alert(1)>')
            && !row.querySelector('img');
        const previousFetch = window.fetch;
        let snapshotNameOwnership = false;
        try {
            let finishSnapshot;
            window.fetch = () => new Promise(resolve => {finishSnapshot = resolve;});
            const pendingSnapshot = hydrateTranscriptions();
            applySpeakerName('11','En yeni ad');
            const snapshotTurns = turns.map(turn => turn.speaker_id === '22'
                ? {...turn, speaker_name:'Kaçırılmış ad'} : turn);
            finishSnapshot({ok:true,json:async()=>({transcriptions:[{...record,speaker_turns:snapshotTurns}]})});
            await pendingSnapshot;
            snapshotNameOwnership = speakers['11'].name === 'En yeni ad' && speakers['22'].name === 'Kaçırılmış ad'
                && [...row.querySelectorAll('[data-speaker-id]')].filter(n => n.dataset.speakerId === '11')
                    .every(n => n.querySelector('.speaker-label').textContent === 'En yeni ad')
                && speakers['11'].count === 1;
        } finally {window.fetch = previousFetch;}
        return {missingBeforeReconnect,hydrated,localized,renamed,snapshotNameOwnership};
    })()`);
    assert(Object.values(speakerTurnChecks).every(Boolean),JSON.stringify(speakerTurnChecks));
    fs.writeFileSync(path.join(outputDir, '1280x720-speaker-turns.png'), (await win.webContents.capturePage()).toPNG());
    const manualSpeakerChecks = await win.webContents.executeJavaScript(`(async () => {
        const row = transcriptNode(8000), originalFetch = window.fetch;
        const beforeText = transcriptionTexts[8000];
        const prior = {...row._speakerAssignment};
        let requestBody;
        try {
            openSpeakerCorrection(row, 1);
            const editor = row.querySelector('.speaker-correction-editor');
            const select = editor.querySelector('select');
            const focused = document.activeElement === select;
            select.value = '11';
            window.fetch = async (_url, options) => {
                requestBody = JSON.parse(options.body);
                return {ok:true,json:async()=>({success:true,record:{...prior,id:8000,revision:0,
                    speaker_version:1,speaker_undo:{speaker_id:null},
                    speaker_turns:prior.speaker_turns.map((t,i)=>i===1?{...t,speaker_id:'11',speaker_name:'En yeni ad'}:t)}})};
            };
            await saveSpeakerCorrection(row,{speaker_id:'11',turn_index:1},editor);
            const changed = row.dataset.speakerVersion === '1'
                && row.querySelectorAll('.speaker-turn')[1].dataset.speakerId === '11'
                && requestBody.turn_index === 1 && requestBody.speaker_version === 0
                && transcriptionTexts[8000] === beforeText && !row.querySelector('.speaker-correction-editor');
            window.fetch = async (_url, options) => {
                requestBody = JSON.parse(options.body);
                return {ok:true,json:async()=>({success:true,record:{...prior,id:8000,revision:0,speaker_version:2}})};
            };
            await saveSpeakerCorrection(row,{undo:true},row.querySelector('.speaker-correction-tools'));
            const undone = requestBody.undo === true && row.dataset.speakerVersion === '2'
                && row.querySelectorAll('.speaker-turn')[1].dataset.speakerId === '22';
            applySpeakerIdentification({...prior,id:8000,revision:0,speaker_version:1,speaker_id:'11'});
            return {focused,changed,undone,staleRejected:row.dataset.speakerVersion === '2'};
        } finally {window.fetch = originalFetch;}
    })()`);
    assert(Object.values(manualSpeakerChecks).every(Boolean),JSON.stringify(manualSpeakerChecks));
    const speakerCorrection = await win.webContents.executeJavaScript(`(() => {
        addTranscription({id:8000,text:'Düzeltilmiş metin',revision:1}, true);
        addTranscription({id:8000,text:'Eski metin',translation:'Eski çeviri',revision:0,speaker_id:'11'}, true);
        applySpeakerIdentification({id:8000,revision:0,speaker_id:'11',speaker_name:'Eski ses'});
        const row = transcriptNode(8000);
        return !row.querySelector('.speaker-turns') && !row.querySelector('.transcription-original').hidden
            && row.querySelector('.transcription-original').textContent === 'Düzeltilmiş metin'
            && transcriptionTexts[8000] === 'Düzeltilmiş metin';
    })()`);
    assert(speakerCorrection, 'Düzeltme eski ses hizalamasını geri göstermemeli');
    let overlay = fs.readFileSync(path.join(__dirname, 'templates', 'overlay.html'), 'utf8');
    overlay = overlay.replace('<script src="/static/socket.io.min.js"></script>', '<script>window.overlayEvents={};function io(){return {on(name,fn){overlayEvents[name]=fn;}};}</script>');
    for (const name of ['runtime-safety.js', 'html-utils.js', 'i18n.js']) overlay = overlay.replace(`<script src="/static/${name}"></script>`, `<script>${fs.readFileSync(path.join(__dirname,'static',name),'utf8')}</script>`);
    overlay = overlay.replace('<link rel="stylesheet" href="/static/whisper-pro-theme.css">', `<style>${fs.readFileSync(path.join(__dirname,'static','whisper-pro-theme.css'),'utf8')}</style>`).replace('{{ app_token|tojson }}','"fixture-token"');
    const overlayPath = path.join(outputDir, 'overlay.html');
    fs.writeFileSync(overlayPath, overlay);
    await win.loadFile(overlayPath);
    win.setSize(480, 520);
    await win.webContents.executeJavaScript(`document.body.classList.remove('light-mode'); renderTranscript({id:1,text:'会議のあと、駅で会えますか？',translation:'Toplantıdan sonra istasyonda buluşabilir miyiz?'});`);
    const overlayColor = await win.webContents.executeJavaScript(`getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()`);
    assert.strictEqual(overlayColor, '#7296ff');
    await new Promise(resolve => setTimeout(resolve, 250));
    fs.writeFileSync(path.join(outputDir, '480x520-overlay.png'), (await win.webContents.capturePage()).toPNG());
    const gameChecks = await win.webContents.executeJavaScript(`(() => {
        renderTranscript({id:2,source:'system',instance_id:'game',revision:0,text:'Watch the left flank!',translation:'Sol kanada dikkat et!'});
        overlayEvents.new_transcription({id:3,source:'ptt',text:'Kendi mikrofonum'});
        const ownIgnored=lastTranscriptId===2;
        overlayEvents.transcription_corrected({id:2,instance_id:'game',revision:1,text:'Watch the right flank!',translation_status:'pending'});
        overlayEvents.transcription_translation({id:2,revision:0,translation:'ESKİ'});
        const staleIgnored=!document.getElementById('body').textContent.includes('ESKİ');
        overlayEvents.transcription_translation_status({id:2,revision:1,status:'failed'});
        const failedVisible=document.querySelector('.translation-text').textContent.includes('alınamadı');
        overlayEvents.transcription_translation({id:2,revision:1,translation:'Sağ kanada dikkat et! Siper alın, arkadan geliyorlar.'});
        const translated=document.querySelector('.translation-text').textContent.includes('Sağ kanada');
        applyGameLock({locked:true});
        const locked=document.body.classList.contains('game-locked') && document.getElementById('hudMode').textContent.includes('oyuna');
        applyGameLock({locked:false});
        document.getElementById('hudOriginal').checked=false;saveHudAppearance();
        const originalHidden=getComputedStyle(document.querySelector('.transcript-text')).display==='none';
        document.getElementById('hudOriginal').checked=true;saveHudAppearance();
        overlayEvents.transcriptions_cleared({});
        const cleared=lastTranscriptId===null && !!document.getElementById('emptyHint');
        renderTranscript({id:4,source:'system',instance_id:'game',text:'Watch the right flank! Take cover, they are coming from behind.',translation:'Sağ kanada dikkat et! Siper alın, arkadan geliyorlar.'});
        setConnected(true);
        return {ownIgnored,staleIgnored,failedVisible,translated,locked,originalHidden,cleared};
    })()`);
    assert(Object.values(gameChecks).every(Boolean), JSON.stringify(gameChecks));
    win.setSize(520, 300);
    await new Promise(resolve => setTimeout(resolve, 250));
    fs.writeFileSync(path.join(outputDir, '520x300-game-overlay.png'), (await win.webContents.capturePage()).toPNG());
    win.setSize(320, 220);
    await win.webContents.executeJavaScript(`applyGameLock({locked:true});`);
    await new Promise(resolve => setTimeout(resolve, 250));
    fs.writeFileSync(path.join(outputDir, '320x220-game-locked.png'), (await win.webContents.capturePage()).toPNG());
    const fitsGameBox = await win.webContents.executeJavaScript(`(() => {
        const text=document.querySelector('.translation-text').getBoundingClientRect();
        const body=document.getElementById('body').getBoundingClientRect();
        return text.top >= body.top && text.bottom <= body.bottom;
    })()`);
    assert(fitsGameBox, 'Küçük kilitli kutuda örnek çeviri kesildi');
    win.setSize(520, 360);
    await win.webContents.executeJavaScript(`applyGameLock({locked:false});document.body.classList.add('light-mode');document.getElementById('hudSettings').open=true;`);
    assert.strictEqual(await win.webContents.executeJavaScript(`getComputedStyle(document.getElementById('hudConnection')).color`), 'rgb(70, 81, 87)');
    await new Promise(resolve => setTimeout(resolve, 250));
    fs.writeFileSync(path.join(outputDir, '520x360-game-settings-light.png'), (await win.webContents.capturePage()).toPNG());
    win.close();
    console.log('Gercek Chromium Cockpit davranis ve gorsel testleri gecti:', outputDir);
    app.quit();
}).catch(error => { console.error(error); app.exit(1); });
