"use strict";

// Büyük punto okuma diyaloğu ve erişilebilir klavye odağı.
// --- Okuma modu: okunusu buyuk puntoyla tam ekran goster ---
function openReadingMode(okunus, translation, meaning, lang) {
    let ov = document.getElementById('readingOverlay');
    if (!ov?.classList.contains('visible')) _readingModeOpener = document.activeElement;
    if (!ov) {
        ov = document.createElement('div');
        ov.id = 'readingOverlay';
        ov.className = 'reading-overlay';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        ov.setAttribute('aria-labelledby', 'readingModeTitle');
        ov.addEventListener('click', (e) => {
            if (e.target === ov) closeReadingMode();
        });
        document.body.appendChild(ov);
    }
    if (!ov.classList.contains('visible')) {
        ov.dataset.openerKey = _readingModeOpener?.closest?.('.reply-option-card')?.dataset.answerKey || '';
    }
    const savedScale = Number(whisperStorage.getItem('readingFontScale'));
    _readingFontScale = Number.isFinite(savedScale) && savedScale >= 0.7 && savedScale <= 1.6 ? savedScale : 1;
    stopReadingRehearsal();
    stopSpeech();
    clearReadingHighlight();
    _readingSpeech = {translation: String(translation || ''), lang: String(lang || '')};
    // ' / ' nefes bolmelerini ayri satirlara cevir: okumasi daha rahat
    const lines = String(okunus || '').split(/\s*\/\s*/).filter(Boolean);
    ov.innerHTML = `
        <div class="reading-dialog">
            <div class="reading-toolbar">
                <h2 id="readingModeTitle">Okuma modu</h2>
                <div>
                    <button type="button" aria-label="Okunuş yazısını küçült" data-on-click="changeReadingFont(-0.1)">A−</button>
                    <button type="button" aria-label="Okunuş yazısını büyüt" data-on-click="changeReadingFont(0.1)">A+</button>
                    <button type="button" class="reading-view-toggle" aria-pressed="false" data-on-click="toggleReadingView()">Tek grup</button>
                    <button type="button" class="reading-close-btn" aria-label="Okuma modunu kapat" data-on-click="closeReadingMode()">Kapat</button>
                </div>
            </div>
            <div class="reading-okunus" tabindex="0" style="--reading-scale: ${_readingFontScale.toFixed(1)}">${lines.map(l => `<span class="reading-group">${escapeHtml(l)}</span>`).join('<br>')}</div>
            <div class="reading-group-nav" hidden>
                <button type="button" aria-label="Önceki okunuş grubu" data-on-click="readingStep(-1)">← Önceki</button>
                <span class="reading-group-position" aria-live="polite"></span>
                <button type="button" aria-label="Sonraki okunuş grubu" data-on-click="readingStep(1)">Sonraki →</button>
            </div>
            ${translation ? `<div class="reading-translation">${escapeHtml(translation)}</div>` : ''}
            ${meaning ? `<div class="reading-meaning">${escapeHtml(meaning)}</div>` : ''}
            ${translation ? `<div class="reading-audio-actions">
                <button type="button" class="reading-speak-btn" data-on-click="readingSpeak(1)">Dinle 1×</button>
                <button type="button" class="reading-speak-btn" data-on-click="readingSpeak(0.7)">Yavaş 0,7×</button>
                <button type="button" class="reading-speak-btn" data-on-click="readingSpeak(0)">Sesi durdur</button>
            </div>` : ''}
            ${lines.length ? `<div class="reading-audio-actions">
                <button type="button" class="reading-speak-btn reading-rehearse-btn" aria-pressed="false" title="Her okunuş grubunu yavaş söyler, tekrarlaman için bekler" data-on-click="readingRehearse()">Prova</button>
            </div>` : ''}
            <div class="reading-hint">1–${typeof answerOptionCount === 'function' ? answerOptionCount() : 4} ile seçenek değiştir · Tek grupta Boşluk/→ sonraki, ← önceki · Prova sırasında Esc provayı durdurur · Esc ile kapat</div>
        </div>
    `;
    _readingGroupIndex = 0;
    applyReadingView();
    ov.classList.add('visible');
    document.body.classList.add('reading-mode-open');
    ov.querySelector('.reading-close-btn')?.focus();
}

function changeReadingFont(delta) {
    const change = Number(delta);
    if (!Number.isFinite(change)) return;
    _readingFontScale = Math.round(Math.min(1.6, Math.max(0.7, _readingFontScale + change)) * 10) / 10;
    whisperStorage.setItem('readingFontScale', _readingFontScale.toFixed(1));
    const text = document.querySelector('#readingOverlay .reading-okunus');
    if (text) text.style.setProperty('--reading-scale', _readingFontScale.toFixed(1));
}

// --- Dinlerken okunus gruplarini (' / ' bolmeleri) sirayla vurgula ---
// Konusulan metin yabanci yazidir, gruplar Turkce okunustur: ikisi arasinda
// harf eslemesi yok. Ilerleme ORANI (charIndex / metin uzunlugu) grup
// uzunluklarina gore bir gruba eslenir. boundary olayi gelmeyen seslerde
// okunus uzunluguna dayali sure tahminiyle ilerlenir.
let _readingSpeech = {translation: '', lang: ''};
let _readingHighlightToken = 0;
let _readingHighlightTimer = null;

function clearReadingHighlight() {
    _readingHighlightToken++;
    clearTimeout(_readingHighlightTimer);
    _readingHighlightTimer = null;
    document.querySelectorAll('#readingOverlay .reading-group.speaking')
        .forEach(el => el.classList.remove('speaking'));
}

// rate 0: sesi durdur (CSP'li eylem cagrisi yalniz sabit arguman tasir).
function readingSpeak(rate) {
    const ov = document.getElementById('readingOverlay');
    stopReadingRehearsal();
    clearReadingHighlight();
    if (!Number(rate) || !ov?.classList.contains('visible')) { stopSpeech(); return; }
    const text = _readingSpeech.translation;
    const utter = speakText(text, _readingSpeech.lang, Number(rate));
    const groups = Array.from(ov.querySelectorAll('.reading-group'));
    if (!utter || typeof utter.addEventListener !== 'function' || !groups.length) return;
    const token = _readingHighlightToken;
    const weights = groups.map(el => Math.max(1, el.textContent.length));
    const total = weights.reduce((sum, value) => sum + value, 0);
    const show = index => {
        if (token !== _readingHighlightToken) return;
        groups.forEach((el, i) => el.classList.toggle('speaking', i === index));
        if (readingSingleView() && index !== _readingGroupIndex) {
            _readingGroupIndex = index;
            applyReadingView();
        }
    };
    const groupAt = fraction => {
        let acc = 0;
        for (let i = 0; i < weights.length; i++) {
            acc += weights[i];
            if (fraction * total < acc) return i;
        }
        return weights.length - 1;
    };
    let sawBoundary = false;
    utter.addEventListener('boundary', event => {
        if (token !== _readingHighlightToken) return;
        sawBoundary = true;
        clearTimeout(_readingHighlightTimer);
        show(groupAt((Number(event.charIndex) || 0) / Math.max(1, text.length)));
    });
    utter.addEventListener('start', () => {
        if (token !== _readingHighlightToken) return;
        show(0);
        // Tahmin: Turkce okunusta saniyede ~13 harf (hiz carpanina gore).
        const msPerChar = 1000 / (13 * Math.max(0.5, Number(utter.rate) || 1));
        let index = 0;
        const step = () => {
            if (sawBoundary || token !== _readingHighlightToken) return;
            show(index);
            const wait = weights[index] * msPerChar;
            index++;
            if (index < weights.length) _readingHighlightTimer = setTimeout(step, wait);
        };
        step();
    });
    const finish = () => { if (token === _readingHighlightToken) clearReadingHighlight(); };
    utter.addEventListener('end', finish);
    utter.addEventListener('error', finish);
}

// --- Tek grup gorunumu: okunusun ' / ' gruplarindan yalniz biri buyuk
// gosterilir; Bosluk/→ sonraki, ← onceki gruba gecer. Tam gorunum ve
// karaoke vurgusu korunur; tercih localStorage'da saklanir. ---
let _readingGroupIndex = 0;

function readingSingleView() {
    return whisperStorage.getItem('readingSingleGroup') === 'true';
}

function applyReadingView() {
    const ov = document.getElementById('readingOverlay');
    if (!ov) return;
    const single = readingSingleView();
    const groups = Array.from(ov.querySelectorAll('.reading-group'));
    _readingGroupIndex = Math.min(Math.max(0, _readingGroupIndex), Math.max(0, groups.length - 1));
    ov.querySelector('.reading-okunus')?.classList.toggle('single-group', single);
    groups.forEach((el, i) => el.classList.toggle('current', i === _readingGroupIndex));
    const toggle = ov.querySelector('.reading-view-toggle');
    if (toggle) {
        toggle.setAttribute('aria-pressed', String(single));
        toggle.textContent = single ? 'Tam görünüm' : 'Tek grup';
    }
    const nav = ov.querySelector('.reading-group-nav');
    if (nav) nav.hidden = !single || groups.length < 2;
    const position = ov.querySelector('.reading-group-position');
    if (position) position.textContent = groups.length ? `${_readingGroupIndex + 1} / ${groups.length}` : '';
}

function toggleReadingView() {
    whisperStorage.setItem('readingSingleGroup', readingSingleView() ? 'false' : 'true');
    applyReadingView();
}

function readingStep(delta) {
    // Elle gezinme provayi keser (kullanici kendi hizinda ilerliyor).
    stopReadingRehearsal();
    _readingGroupIndex += Number(delta) || 0;
    applyReadingView();
}

// --- Okuma provasi: her okunus grubu Turkce sesle yavas (0,7×) okunur,
// kullanicinin tekrarlamasi icin grubun suresi kadar beklenir ve siradaki
// gruba gecilir; son grupta durur. Mikrofon kullanilmaz. Okunus Turkce
// harflerle yazildigi icin Turkce ses yabanci telaffuza yakin okur.
// Sesi durdur / Esc / gezinme / okuma modunun kapanmasi provayi keser. ---
const REHEARSAL_RATE = 0.7;
let _rehearsalToken = 0;
let _rehearsalTimer = null;
let _rehearsalActive = false;

function renderRehearsalButton() {
    const button = document.querySelector('#readingOverlay .reading-rehearse-btn');
    if (!button) return;
    button.textContent = _rehearsalActive ? 'Provayı durdur' : 'Prova';
    button.setAttribute('aria-pressed', String(_rehearsalActive));
}

function stopReadingRehearsal() {
    _rehearsalToken++;
    clearTimeout(_rehearsalTimer);
    _rehearsalTimer = null;
    if (!_rehearsalActive) return;
    _rehearsalActive = false;
    stopSpeech();
    document.querySelectorAll('#readingOverlay .reading-group.speaking')
        .forEach(el => el.classList.remove('speaking'));
    renderRehearsalButton();
}

// Prova okunusu Turkce sesle okur. Ses listesi doluysa ve Turkce ses yoksa
// (ya da tarayici TTS desteklemiyorsa) her grupta uyari basmak yerine tek
// uyariyla baslamadan kapanir. Liste henuz bossa (asenkron dolar) engelleme.
function rehearsalHasTurkishVoice() {
    const synth = (typeof window !== 'undefined' && window) ? window.speechSynthesis : null;
    if (!synth) return false;
    const voices = typeof synth.getVoices === 'function' ? (synth.getVoices() || []) : [];
    if (!voices.length) return true;
    return voices.some(v => String(v.lang || '').toLowerCase().replace(/_/g, '-').split('-')[0] === 'tr');
}

// Ekranda vurgu buyuk harfle ("graSİas") kalir; ses motoru buyuk harfi harf
// harf okuyabilecegi icin seslendirmeden once Turkce kurala gore kucultulur.
function rehearsalSpeechText(text) {
    return String(text || '').toLocaleLowerCase('tr-TR');
}

function readingRehearse() {
    if (_rehearsalActive) { stopReadingRehearsal(); return; }
    const ov = document.getElementById('readingOverlay');
    const groups = Array.from(ov?.querySelectorAll('.reading-group') || []);
    if (!ov?.classList.contains('visible') || !groups.length) return;
    if (!rehearsalHasTurkishVoice()) {
        if (typeof showAlert === 'function') {
            showAlert("Prova için Türkçe ses bulunamadı (Windows Ayarlar → Zaman ve Dil → Konuşma'dan Türkçe ses ekleyin)", 'warning');
        }
        return;
    }
    clearReadingHighlight();
    stopReadingRehearsal();
    const token = _rehearsalToken;
    _rehearsalActive = true;
    renderRehearsalButton();
    // Tek grup gorunumunde gecerli gruptan, tam gorunumde bastan baslar.
    const startIndex = readingSingleView() ? _readingGroupIndex : 0;
    const step = index => {
        if (token !== _rehearsalToken) return;
        if (index >= groups.length) { stopReadingRehearsal(); return; }
        _readingGroupIndex = index;
        applyReadingView();
        groups.forEach((el, i) => el.classList.toggle('speaking', i === index));
        const text = groups[index].textContent.trim();
        // Tahmini soyleme suresi (Turkce ~13 harf/sn, yavas hizla); tekrar
        // payi da bu sure kadar, en az 1,5 sn, en fazla 6 sn.
        const spokenMs = Math.round(text.length * 1000 / (13 * REHEARSAL_RATE));
        const pauseMs = Math.min(6000, Math.max(1500, spokenMs));
        let finished = false;
        const afterSpeech = () => {
            if (finished || token !== _rehearsalToken) return;
            finished = true;
            clearTimeout(_rehearsalTimer);
            _rehearsalTimer = setTimeout(() => step(index + 1), pauseMs);
        };
        const utter = speakText(rehearsalSpeechText(text), 'tr', REHEARSAL_RATE);
        if (utter && typeof utter.addEventListener === 'function') {
            utter.addEventListener('end', afterSpeech);
            utter.addEventListener('error', afterSpeech);
        }
        // 'end' gelmeyen seslerde ya da TTS yoksa tahmini sureyle ilerle.
        _rehearsalTimer = setTimeout(afterSpeech, spokenMs + 2000);
    };
    step(startIndex);
}

function closeReadingMode() {
    const ov = document.getElementById('readingOverlay');
    if (!ov || !ov.classList.contains('visible')) return;
    stopReadingRehearsal();
    stopSpeech();
    clearReadingHighlight();
    ov.classList.remove('visible');
    document.body.classList.remove('reading-mode-open');
    if (_readingModeOpener && _readingModeOpener.isConnected && typeof _readingModeOpener.focus === 'function') {
        _readingModeOpener.focus();
    } else {
        // Kısmi cevap akışı kartı yeniden oluşturmuş olabilir.
        const replacement = ov.dataset.openerKey
            ? document.querySelector(`[data-answer-key="${CSS.escape(ov.dataset.openerKey)}"] .reply-read-button`)
            : null;
        (replacement || document.getElementById('controlsToggleBtn'))?.focus();
    }
    _readingModeOpener = null;
}

document.addEventListener('keydown', (e) => {
    const ov = document.getElementById('readingOverlay');
    if (!ov?.classList.contains('visible')) return;
    if (e.key === 'Escape') {
        e.preventDefault();
        // Prova suruyorsa ilk Esc yalniz provayi keser; ikincisi kapatir.
        if (_rehearsalActive) stopReadingRehearsal();
        else closeReadingMode();
        return;
    }
    // Tek grup gorunumunde Bosluk/→ sonraki, ← onceki grup (dugme etkinlestirmesi yerine).
    if (readingSingleView() && !e.ctrlKey && !e.altKey && !e.metaKey
            && (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault();
        readingStep(e.key === 'ArrowLeft' ? -1 : 1);
        return;
    }
    if (e.key !== 'Tab') return;
    const focusable = Array.from(ov.querySelectorAll('button, [tabindex]:not([tabindex="-1"])'))
        .filter(el => !el.disabled && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
    }
});

// --- Okunus zorlugu (kolay/orta/zor): AI yok, saf istemci hesabi. Uzunluk
// seviyeye GIRMEZ (her normal cumle "Zor" cikmasin); kelime basina olculur:
// puan = 0,4 × (ortalama hece/kelime − 1) + 3 × zor unsuz kumesi orani
// (art arda 3+ unsuz) + 3 × uzun kelime orani (5+ hece ya da 11+ harf).
// Hece = her unlu ayri; yalniz ayni unlunun tekrari (uzun unlu: "saat",
// "arigatoo") tek hece. Bos okunusta null doner (rozet gosterilmez). ---
const READING_VOWEL_SET = 'aeıioöuüâîû';
function readingSyllables(word) {
    let count = 0, prev = '';
    for (const ch of word) {
        if (READING_VOWEL_SET.includes(ch) && ch !== prev) count++;
        prev = ch;
    }
    return count || 1;
}
function readingDifficulty(romanized) {
    const words = String(romanized || '').toLocaleLowerCase('tr-TR')
        .replace(/[\/\-]/g, ' ').split(/\s+/)
        .map(word => word.replace(/[^\p{L}]/gu, '')).filter(Boolean);
    if (!words.length) return null;
    let syllables = 0, clusters = 0, longWords = 0;
    for (const word of words) {
        const wordSyllables = readingSyllables(word);
        syllables += wordSyllables;
        // Ikiz unsuz ("nn", "tt") tek ses sayilir; kume degildir.
        clusters += (word.replace(/(.)\1+/gu, '$1').match(/[^aeıioöuüâîû]{3,}/gu) || []).length;
        if (wordSyllables >= 5 || word.length >= 11) longWords++;
    }
    const n = words.length;
    const score = Math.round((0.4 * (syllables / n - 1) + 3 * clusters / n + 3 * longWords / n) * 100) / 100;
    const level = score <= 1.2 ? 'easy' : (score <= 2 ? 'medium' : 'hard');
    return {level, score, syllables, words: n, clusters, longWords,
        label: {easy: 'Kolay', medium: 'Orta', hard: 'Zor'}[level]};
}

function readingDifficultyBadge(romanized) {
    const result = readingDifficulty(romanized);
    if (!result) return '';
    const detail = `${result.syllables} hece, ${result.words} kelime`
        + (result.clusters ? `, ${result.clusters} zor ünsüz kümesi` : '');
    return `<span class="difficulty-badge" data-level="${result.level}" role="img" aria-label="${escapeHtml(`Okuma zorluğu: ${result.label} (${detail})`)}" title="${escapeHtml(detail)}">${result.label}</span>`;
}
