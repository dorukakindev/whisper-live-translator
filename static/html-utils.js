"use strict";

// Ana pencere ve overlay icin tek HTML metin kacis otoritesi.
function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// ── Olay yonlendirme ────────────────────────────────────────────────────────
// CSP satir ici olay ozniteliklerini engeller. Ogeler data-on-<olay>="ad(arg)"
// tasir; yalniz izinli eylemler, yalniz sabit argumanlarla cagrilir (kod
// degerlendirilmez). data-stop: ust ogelere tirmanma; data-prevent: varsayilani iptal.
const UI_ACTIONS = new Set([
    'activateOnKey', 'addSaidPhrase', 'askQuestion', 'askQuestionOnEnter', 'autoSizeReplyInput',
    'backToLiveTranscript', 'changeAIModel', 'changeAIProvider', 'changeAITranslationModel',
    'changeReadingFont', 'changeTranslationProvider', 'chooseQuickPhrase',
    'clearTranscriptSearch', 'clearTranscriptions', 'closeReadingMode', 'closeSessionSaidSummary', 'closeTranscriptEditor',
    'closeWindow', 'copyResponseText', 'copySessionSaid', 'deleteFavorite', 'dismissAiKeyWarning',
    'downloadSpeakerDiagnostics', 'downloadTranscriptions', 'exportSessionSaid', 'exportUserPhrases', 'flushNow', 'focusSetupTarget', 'forgetAllSaidPhrases', 'forgetSaidPhrase',
    'getAIResponseById', 'getSummary', 'importUserPhrases', 'invalidateTranscriptSearch', 'loadDevices',
    'loadSaidPhrasesWhenOpen', 'loadSelectedModel', 'markAsSaid', 'onCaptureModeChange', 'onTranscriptSearchInput',
    'openReadingMode', 'openTranscriptEditor', 'openUserPhrasesImport', 'quickReset', 'readingRehearse', 'readingSpeak', 'recordPronunciationFeedback',
    'readingStep', 'refreshHealthPanel', 'refreshReadiness', 'refreshReadinessWhenOpen', 'regenerateAnswer', 'removeUserPhrase', 'rephraseAnswer', 'renderFavorites',
    'requestAnswer', 'resetSpeakers', 'runAudioTest', 'saveAIConfig', 'saveConversationScenario', 'saveCpuPreference',
    'saveDeepLKey', 'saveFavorite', 'saveGlossary', 'saveHFToken', 'saveHudAppearance',
    'saveAnswerOptionCount', 'restoreFilteredTranscript', 'acceptLanguageLock', 'dismissLanguageLock', 'editPronunciation', 'saveResponseLength', 'saveResponseTone', 'saveStressMarks', 'saveUserProfileNote', 'saveTranscriptCorrection', 'sayThis',
    'searchHistoryFromInput', 'searchHistoryOnEnter', 'selectCockpitOption', 'selectModel',
    'setFlowPreference', 'setOtherPartyLanguage', 'setUiLanguage', 'speakText', 'startCapture',
    'stopCapture', 'stopSpeech', 'syncAutoTranslateTargetLang', 'toggleAIResponse',
    'toggleAIResponseSettings', 'toggleAnswerOption', 'toggleAutoAnswer', 'toggleAutoTranslate',
    'toggleCheapMode', 'toggleControlPanel', 'toggleDiscordMode', 'toggleGameLock',
    'toggleGameMode', 'toggleLatencyDetails', 'toggleOwnReplyMic', 'togglePartial', 'toggleEarlyCut', 'toggleReadingView',
    'togglePause', 'toggleSpeakerDiarization', 'toggleSuggestionBox', 'toggleTheme',
    'toggleTranslation', 'translateOwnReply', 'translateReplyOnShortcut',
    'updateLanguageSettings', 'updateSetting', 'updateSpeakerName', 'updateTranscriptFollow',
]);
const UI_EVENTS = ['click', 'change', 'input', 'keydown', 'keypress', 'submit', 'scroll', 'toggle'];
const UI_ARGUMENT = /\s*(?:'((?:[^'\\]|\\[\s\S])*)'|(-?\d+(?:\.\d+)?)|(true|false|null|this\.value|this\.checked|this|event))\s*(,|$)/y;

function parseUiAction(source) {
    const call = /^\s*([A-Za-z_]\w*)\(([\s\S]*)\)\s*$/.exec(String(source));
    if (!call || !UI_ACTIONS.has(call[1])) return null;
    const args = [];
    const body = call[2].trim();
    UI_ARGUMENT.lastIndex = 0;
    while (UI_ARGUMENT.lastIndex < body.length) {
        const match = UI_ARGUMENT.exec(body);
        if (!match) return null;
        if (match[1] !== undefined) {
            const text = match[1].replace(/\\([\s\S])/g,
                (_, c) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c));
            args.push(() => text);
        } else if (match[2] !== undefined) {
            const number = Number(match[2]);
            args.push(() => number);
        } else {
            const token = match[3];
            args.push((element, event) => ({
                true: true, false: false, null: null, this: element, event,
                'this.value': element.value, 'this.checked': element.checked,
            })[token]);
        }
        if (match[4] === ',' && UI_ARGUMENT.lastIndex >= body.length) return null;
    }
    return {name: call[1], args};
}

function dispatchUiEvent(event) {
    const attribute = 'data-on-' + event.type;
    // scroll/toggle baloncuklanmaz: yalniz hedef oge.
    const path = event.type === 'scroll' || event.type === 'toggle'
        ? [event.target] : event.composedPath();
    for (const element of path) {
        if (!element || typeof element.getAttribute !== 'function') continue;
        const source = element.getAttribute(attribute);
        if (source === null) continue;
        if (element.hasAttribute('data-prevent')) event.preventDefault();
        const action = parseUiAction(source);
        if (!action) {
            console.error('Taninmayan arayuz eylemi:', source.slice(0, 40));
        } else {
            try {
                window[action.name](...action.args.map(read => read(element, event)));
            } catch (error) {
                // Tek eylem hatasi ust ogelerin eylemini engellemez.
                console.error(error);
            }
        }
        if (element.hasAttribute('data-stop')) break;
    }
}

function closeWindow() { window.close(); }
function setUiLanguage(value) { window.whisperI18n.setLanguage(value); }
function saveResponseLength(value) { whisperStorage.setItem('responseLength', value); }
function saveCpuPreference(checked) { whisperStorage.setItem('whisper_use_cpu', checked ? '1' : '0'); }
// Konusma ortami (overlay de ayni anahtari okur); bos deger 'Yok'.
function saveConversationScenario(value) { whisperStorage.setItem('conversationScenario', String(value || '')); }
// Vurgu (buyuk harfli hece) tercihi; cevap istegine stress_marks olarak gider.
function saveStressMarks(checked) { whisperStorage.setItem('stressMarks', checked ? 'true' : 'false'); }
// Cevap secenegi sayisi (4 ya da 2 = daha hizli); overlay de ayni anahtari okur.
// Bilinmeyen/eksik deger 4 sayilir; backend yalniz 2 ya da 4 kabul eder.
function answerOptionCount() {
    try { return whisperStorage.getItem('answerOptionCount') === '2' ? 2 : 4; } catch (e) { return 4; }
}
// "1–4" ipuclarini secenek sayisina uydur (data-option-hint tasiyan ogeler).
function applyAnswerOptionCountHints() {
    const count = answerOptionCount();
    document.querySelectorAll('[data-option-hint="cockpit"]').forEach(el => {
        el.textContent = `1–${count} ile okuma modunu aç · Esc ile kapat`;
    });
}
function saveAnswerOptionCount(value) {
    whisperStorage.setItem('answerOptionCount', String(value) === '2' ? '2' : '4');
    applyAnswerOptionCountHints();
}
function searchHistoryFromInput() {
    searchFullTranscriptHistory(document.getElementById('transcriptSearchInput').value);
}
function searchHistoryOnEnter(event) {
    if (event.key === 'Enter' && !event.isComposing) searchHistoryFromInput();
}
function onTranscriptSearchInput(value) {
    filterVisibleTranscriptions(value);
    document.getElementById('transcriptSearchClear').hidden = !value;
}
function autoSizeReplyInput(element) {
    element.style.height = 'auto';
    element.style.height = Math.min(element.scrollHeight, 160) + 'px';
    element.removeAttribute('aria-invalid');
}
function translateReplyOnShortcut(event) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
        event.preventDefault();
        translateOwnReply();
    }
}
function askQuestionOnEnter(event) {
    if (event.key === 'Enter' && !event.isComposing) askQuestion();
}
// Enter/Space, ogenin tiklama eylemini calistirir (role=button/switch ogeleri).
function activateOnKey(event, element) {
    if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        element.click();
    }
}
function refreshReadinessWhenOpen(element) {
    if (element.open) refreshReadiness();
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    UI_EVENTS.forEach(type => document.addEventListener(type, dispatchUiEvent,
        type === 'scroll' || type === 'toggle'));
}
