// Canli akis bildirimleri: suzulen (halusinasyon filtresi) metinler + geri al,
// suzulen sayaci, ceviri saglayici (DeepL) durumu/kotasi ve giris dili kilidi
// onerisi. Klasik global betik; index.html'deki socket dinleyicileri ve
// updateStats bu fonksiyonlari typeof korumasiyla cagirir.

// --- Suzulen metin satirlari ---
const FILTERED_ROWS_MAX = 5;

function showFilteredTranscript(data) {
    const list = document.getElementById('transcriptionList');
    const filterId = String(data?.filter_id ?? '').trim();
    const text = String(data?.text ?? '').trim();
    if (!list || !filterId || !text) return;
    if (Array.from(list.querySelectorAll('.transcription-filtered'))
        .some(row => row.dataset.filterId === filterId)) return;
    const row = document.createElement('div');
    row.className = 'transcription-filtered';
    row.dataset.filterId = filterId;
    const reason = String(data.reason || '').trim();
    const language = String(data.language || '').trim().toUpperCase();
    const detail = [language, reason ? `neden: ${reason}` : ''].filter(Boolean).join(' · ');
    row.innerHTML = `<span class="transcription-filtered-text"${detail ? ` title="${escapeHtml(detail)}"` : ''}>süzüldü: ${escapeHtml(text)}</span>
        <button type="button" class="copy-btn transcription-filtered-restore" aria-label="Süzülen metni geri al: ${escapeHtml(text)}" data-on-click="restoreFilteredTranscript('${escapeJsString(filterId)}',this)">↩ geri al</button>`;
    // En yeni ustte (transkript listesiyle ayni sira). Satir listenin cocugu
    // oldugu icin MAX_DOM_ITEMS budamasina da girer (transkript kimligi yok).
    list.prepend(row);
    const rows = Array.from(list.querySelectorAll('.transcription-filtered'));
    rows.slice(FILTERED_ROWS_MAX).forEach(old => old.remove());
}

async function restoreFilteredTranscript(filterId, button) {
    const row = button?.closest?.('.transcription-filtered');
    if (button) { button.disabled = true; button.textContent = 'Geri alınıyor…'; }
    try {
        const response = await fetch('/api/restore_filtered', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({filter_id: filterId})
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success === false) throw new Error(data.error || 'Geri alınamadı');
        // Metin normal 'new_transcription' olarak gelir; soluk satir kalkar.
        row?.remove();
    } catch (error) {
        if (button) { button.disabled = false; button.textContent = '↩ geri al'; }
        if (typeof showAlert === 'function') showAlert(`Süzülen metin geri alınamadı: ${error.message}`, 'error');
    }
}

function clearFilteredTranscripts() {
    document.querySelectorAll('#transcriptionList .transcription-filtered').forEach(row => row.remove());
}

// --- Suzulen sayaci (/api/stats.hallucination_filter: kural -> sayi) ---
function renderFilterCountBadge(counts) {
    const badge = document.getElementById('filterCountBadge');
    if (!badge) return;
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) { badge.hidden = true; return; }
    const entries = Object.entries(counts)
        .map(([rule, value]) => [rule, Math.max(0, Math.round(Number(value) || 0))])
        .filter(([, value]) => value > 0);
    const total = entries.reduce((sum, [, value]) => sum + value, 0);
    badge.textContent = `Süzülen: ${total}`;
    badge.title = entries.length
        ? 'Halüsinasyon filtresi · ' + entries.sort((a, b) => b[1] - a[1]).map(([rule, value]) => `${rule}: ${value}`).join(' · ')
        : 'Halüsinasyon filtresi henüz metin süzmedi';
    badge.setAttribute('aria-label', badge.textContent + '. ' + badge.title);
    badge.hidden = false;
}

// --- Ceviri saglayici durumu (translation_provider_status) ---
let _providerInfoTimer = null;
function renderTranslationProviderStatus(data) {
    const box = document.getElementById('translationProviderAlert');
    if (!box || !data) return;
    const name = String(data.provider || '').toLowerCase() === 'deepl' ? 'DeepL' : (data.provider ? String(data.provider) : 'Çeviri servisi');
    clearTimeout(_providerInfoTimer);
    _providerInfoTimer = null;
    const state = String(data.state || '');
    if (state === 'quota_exceeded' || state === 'invalid_key') {
        box.dataset.state = state;
        box.textContent = state === 'quota_exceeded'
            ? `${name} kotası doldu; çeviriler kota yenilenene ya da servis değişene kadar gelmeyecek.`
            : `${name} anahtarı geçersiz; Ayarlar → Çeviri Servisi'nden anahtarı kontrol et.`;
        box.hidden = false;
        return;
    }
    if (state === 'rate_limited') {
        const retry = Number(data.retry_in_s);
        box.dataset.state = state;
        box.textContent = `${name} kısa süreliğine hız sınırında`
            + (Number.isFinite(retry) && retry > 0 ? `; ≈${Math.ceil(retry)} sn sonra yeniden denenecek.` : '; biraz sonra yeniden denenecek.');
        box.hidden = false;
        // Kisa bilgi: kalici uyari degil, kendiliginden kalkar.
        _providerInfoTimer = setTimeout(() => {
            if (box.dataset.state === 'rate_limited') { box.hidden = true; box.dataset.state = ''; }
        }, Math.min(30000, Math.max(5000, (Number.isFinite(retry) ? retry : 8) * 1000)));
        return;
    }
    if (state === 'ok') { box.hidden = true; box.dataset.state = ''; }
}

// --- DeepL kalan kota (/api/deepl_usage); ayarlar acilinca bir kez ---
let _deeplUsageBusy = false;
async function refreshDeeplUsage() {
    const line = document.getElementById('deeplUsage');
    if (!line || _deeplUsageBusy) return;
    const provider = document.getElementById('translationProvider')?.value;
    if (provider && provider !== 'deepl') { line.hidden = true; return; }
    _deeplUsageBusy = true;
    try {
        const response = await fetch('/api/deepl_usage', typeof AbortSignal !== 'undefined' && AbortSignal.timeout
            ? {signal: AbortSignal.timeout(8000)} : {});
        const data = await response.json().catch(() => ({}));
        const used = Number(data.character_count), limit = Number(data.character_limit);
        if (!response.ok || !data.success || !Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
            line.hidden = true;
            return;
        }
        const left = Math.max(0, limit - used);
        const pct = Math.round(left * 100 / limit);
        line.textContent = `Kalan kota: ${left.toLocaleString('tr-TR')} / ${limit.toLocaleString('tr-TR')} karakter (%${pct})`;
        line.dataset.state = pct <= 5 ? 'low' : '';
        line.hidden = false;
    } catch (error) {
        line.hidden = true;
    } finally {
        _deeplUsageBusy = false;
    }
}

// --- Giris dili kilidi onerisi ---
// Giris dili "Dil Algıla" iken art arda LANG_LOCK_STREAK final transkript ayni
// dilde gelirse kucuk, kapatilabilir bir oneri gosterilir. Reddedilirse bu
// sayfa oturumunda bir daha sorulmaz.
const LANG_LOCK_STREAK = 4;
let _langLockStreak = {lang: '', count: 0};
let _langLockDismissed = false;

function noteTranscriptLanguage(data) {
    if (_langLockDismissed || !data || data.source === 'mic' || data.source === 'ptt') return;
    const current = typeof getCurrentInputLang === 'function' ? getCurrentInputLang() : '';
    if (current !== 'auto') { _langLockStreak = {lang: '', count: 0}; hideLanguageLockSuggestion(); return; }
    const lang = String(data.model_language || '').trim().toLowerCase();
    if (!lang) return;
    _langLockStreak = _langLockStreak.lang === lang
        ? {lang, count: _langLockStreak.count + 1} : {lang, count: 1};
    if (_langLockStreak.count >= LANG_LOCK_STREAK) showLanguageLockSuggestion(lang);
}

function showLanguageLockSuggestion(lang) {
    const box = document.getElementById('langLockSuggestion');
    const radio = document.querySelector(`input[name="whisperLang"][value="${CSS.escape(lang)}"]`);
    if (!box || !radio || (!box.hidden && box.dataset.lang === lang)) return;
    const label = (document.querySelector(`label[for="${CSS.escape(radio.id)}"]`)?.textContent || lang.toUpperCase()).trim();
    box.dataset.lang = lang;
    box.innerHTML = `<span>Giriş dilini ${escapeHtml(label)} olarak kilitle (daha hızlı ve isabetli)</span>
        <button type="button" class="copy-btn" data-on-click="acceptLanguageLock('${escapeJsString(lang)}')">Kilitle</button>
        <button type="button" class="copy-btn" aria-label="Dil kilidi önerisini kapat" data-on-click="dismissLanguageLock()">Hayır</button>`;
    box.hidden = false;
}

function hideLanguageLockSuggestion() {
    const box = document.getElementById('langLockSuggestion');
    if (box) { box.hidden = true; box.innerHTML = ''; box.dataset.lang = ''; }
}

function acceptLanguageLock(lang) {
    hideLanguageLockSuggestion();
    _langLockStreak = {lang: '', count: 0};
    // Mevcut dil secme yolu: radyo + change handler (localStorage, backend POST).
    const radio = document.querySelector(`input[name="whisperLang"][value="${CSS.escape(String(lang))}"]`);
    if (radio && !radio.checked) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
    }
}

function dismissLanguageLock() {
    _langLockDismissed = true;
    hideLanguageLockSuggestion();
}

// Sayfa ayarlar paneli acik yuklendiyse DeepL kotasi bir kez sorgulanir
// (betik govdenin sonunda yuklenir; DOM hazir). Sahte ortamda body yoksa atla.
if (typeof document !== 'undefined' && document.body?.classList
        && !document.body.classList.contains('controls-collapsed')) {
    refreshDeeplUsage();
}
