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
    // Kaynak (system/mic) yalniz ipucunda; karsi taraf disindaki satiri ayirt eder.
    const source = String(data.source || '').trim() === 'mic' ? 'mikrofon' : '';
    const detail = [language, source, reason ? `neden: ${reason}` : ''].filter(Boolean).join(' · ');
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
        // 404/400 kalici: kayit artik yok ya da gecersiz; satir kalirsa her
        // tiklama yine ayni hatayi verirdi. Satir kalkar, neden gosterilir.
        if (response.status === 404 || response.status === 400) {
            row?.remove();
            if (typeof showAlert === 'function') {
                showAlert(`Süzülen metin geri alınamadı: ${data.error || (response.status === 404 ? 'kayıt artık yok' : 'geçersiz istek')}`, 'warning');
            }
            return;
        }
        // 409 (yakalama durmus): gecici; satir kalir, dugme yeniden acilir.
        if (response.status === 409) {
            if (button) { button.disabled = false; button.textContent = '↩ geri al'; }
            if (typeof showAlert === 'function') {
                showAlert(`Süzülen metin şimdi geri alınamıyor: ${data.error || 'yakalama durmuş'}`, 'warning');
            }
            return;
        }
        if (!response.ok || data.success === false) throw new Error(data.error || 'Geri alınamadı');
        // Metin 'transcription_restored' olarak gelir; soluk satir kalkar.
        row?.remove();
    } catch (error) {
        if (button) { button.disabled = false; button.textContent = '↩ geri al'; }
        if (typeof showAlert === 'function') showAlert(`Süzülen metin geri alınamadı: ${error.message}`, 'error');
    }
}

// transcription_filter_resolved / transcription_restored: ilgili soluk satir kalkar.
function resolveFilteredTranscript(filterId) {
    const id = String(filterId ?? '').trim();
    if (!id) return;
    Array.from(document.querySelectorAll('#transcriptionList .transcription-filtered'))
        .filter(row => row.dataset.filterId === id).forEach(row => row.remove());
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
    // Backend AI cevirisine gectiyse ceviriler gelmeye devam eder.
    const aiFallback = data.fallback === 'ai';
    if (state === 'quota_exceeded' || state === 'invalid_key') {
        box.dataset.state = state;
        box.dataset.fallback = aiFallback ? 'ai' : '';
        box.textContent = state === 'quota_exceeded'
            ? (aiFallback ? `${name} kotası doldu; AI çevirisine geçildi.`
                : `${name} kotası doldu; çeviriler kota yenilenene ya da servis değişene kadar gelmeyecek.`)
            : (aiFallback ? `${name} anahtarı geçersiz; AI çevirisine geçildi. Anahtarı Ayarlar → Çeviri Servisi'nden kontrol et.`
                : `${name} anahtarı geçersiz; Ayarlar → Çeviri Servisi'nden anahtarı kontrol et.`);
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
    // Turkce kullanicinin kendi dili: karsi tarafin dilini kilitleme onerisi olmaz.
    if (!lang || lang === 'tr') return;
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
    lang = String(lang || '').trim().toLowerCase();
    // Turkce kullanicinin kendi dili: kilit/karsi taraf dili olarak uygulanmaz.
    if (!lang || lang === 'tr') return;
    // Mevcut dil secme yolu: radyo + change handler (localStorage, backend POST).
    // Tek uyari bu yoldan gelir; hizli kurulumun ikinci uyarisi ustune binmez.
    const radio = document.querySelector(`input[name="whisperLang"][value="${CSS.escape(lang)}"]`);
    if (radio && !radio.checked) {
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
    }
    // "Karşı taraf" secicisi giris diliyle tutarli kalsin.
    const quick = document.getElementById('otherPartyLang');
    if (quick && Array.from(quick.options || []).some(o => o.value === lang)) {
        quick.value = lang;
        if (typeof whisperStorage !== 'undefined') whisperStorage.setItem('otherPartyLang', lang);
    }
    // Cevap dili yalniz 'auto' iken degisir; kullanicinin bilincli secimi ezilmez.
    const answer = document.getElementById('aiTargetLang');
    if (answer && answer.value === 'auto' && typeof syncAutoTranslateTargetLang === 'function'
            && Array.from(answer.options || []).some(o => o.value === lang)) {
        syncAutoTranslateTargetLang(lang);
    }
}

function dismissLanguageLock() {
    _langLockDismissed = true;
    hideLanguageLockSuggestion();
}

// --- Saglik paneli: "neden calismiyor?" sorusunu kullanici kendisi yanitlasin.
// Yalniz /api/stats alanlari (ek API yok); alan yoksa satir gosterilmez.
const PROVIDER_STATE_LABELS = {
    ok: 'Çalışıyor', quota_exceeded: 'Kota doldu', invalid_key: 'Anahtar geçersiz', rate_limited: 'Hız sınırında',
};
function healthCount(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}
function renderHealthPanel(stats) {
    const body = document.getElementById('healthPanelBody');
    if (!body || !stats || typeof stats !== 'object') return;
    const rows = [];
    const providerSelect = document.getElementById('translationProvider');
    const activeProvider = providerSelect?.options?.[providerSelect.selectedIndex]?.textContent;
    if (activeProvider) rows.push(['Çeviri servisi', activeProvider.trim()]);
    const provider = stats.translation_provider;
    if (provider && typeof provider === 'object') {
        const state = String(provider.state || '');
        let text = PROVIDER_STATE_LABELS[state] || 'Bilinmiyor';
        const retry = Number(provider.retry_in_s);
        if (state === 'rate_limited' && Number.isFinite(retry) && retry > 0) text += ` (≈${Math.ceil(retry)} sn)`;
        if (provider.fallback === 'ai') text += ' · AI çevirisine geçildi';
        else if (state && state !== 'ok' && provider.fallback !== undefined) text += ' · AI yedeği yok';
        rows.push(['DeepL', text]);
    }
    const endpoint = stats.ai_endpoint;
    if (endpoint && typeof endpoint.stream === 'boolean') {
        const retryS = Number(endpoint.stream_retry_in_s);
        rows.push(['AI akışı', endpoint.stream ? 'Açık'
            : 'Kapalı' + (Number.isFinite(retryS) && retryS > 0 ? ` (≈${Math.max(1, Math.ceil(retryS / 60))} dk sonra yeniden denenecek)` : '')]);
    }
    const filter = stats.hallucination_filter;
    if (filter && typeof filter === 'object' && !Array.isArray(filter)) {
        const entries = Object.entries(filter).map(([rule, value]) => [rule, healthCount(value)]).filter(([, v]) => v > 0);
        const total = entries.reduce((sum, [, v]) => sum + v, 0);
        rows.push(['Halüsinasyon filtresi', total
            ? `${total} süzüldü (${entries.sort((a, b) => b[1] - a[1]).map(([rule, v]) => `${rule}: ${v}`).join(', ')})`
            : 'Henüz metin süzülmedi']);
    }
    const perf = stats.performance;
    if (perf && perf.early_cuts != null) {
        rows.push(['Erken kesim', `${healthCount(perf.early_cuts)}`
            + (typeof perf.early_cut_enabled === 'boolean' ? (perf.early_cut_enabled ? ' (açık)' : ' (kapalı)') : '')]);
    }
    const usage = stats.ai_usage;
    if (usage && typeof usage === 'object') {
        rows.push(['AI çağrıları', `${healthCount(usage.requests)} ücretli · ${healthCount(usage.cache_hits) + healthCount(usage.reused)} ücretsiz`]);
    }
    if (Object.prototype.hasOwnProperty.call(stats, 'last_error')) {
        const err = stats.last_error;
        rows.push(['Son hata', err && err.code ? `${err.code}${err.at ? ' · ' + err.at : ''}` : 'Yok']);
    }
    body.innerHTML = rows.length
        ? `<dl class="health-panel-list">${rows.map(([label, value]) =>
            `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`
        : 'Durum bilgisi alınamadı.';
}
// Panel acilinca guncel durumu cek (updateStats paneli de cizer).
function refreshHealthPanel(details) {
    if (details && details.open === false) return;
    if (typeof updateStats === 'function') updateStats();
}

// Sayfa ayarlar paneli acik yuklendiyse DeepL kotasi bir kez sorgulanir
// (betik govdenin sonunda yuklenir; DOM hazir). Sahte ortamda body yoksa atla.
if (typeof document !== 'undefined' && document.body?.classList
        && !document.body.classList.contains('controls-collapsed')) {
    refreshDeeplUsage();
}
