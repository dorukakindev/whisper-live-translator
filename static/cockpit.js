"use strict";

let _gameModeEnabled = false;
let _gameModeBusy = false;
function renderGameMode(snapshot) {
    if (!snapshot || typeof snapshot.game_mode !== 'boolean') return;
    _gameModeEnabled = snapshot.game_mode;
    const button = document.getElementById('gameModeBtn');
    if (!button) return;
    button.setAttribute('aria-pressed', String(_gameModeEnabled));
    button.textContent = _gameModeEnabled ? 'Oyun modu açık' : 'Oyun modu';
    button.title = _gameModeEnabled ? 'Sistem sesi: 0,9 sn uyarlanabilir bekleme, 10 sn konuşma sınırı. Kapatınca normal ayarlar geçerli.' : 'Dengeli hızlı diyalog profili ve çeviri kutusu';
}
async function toggleGameMode() {
    if (_gameModeBusy) return;
    if (!window.electronAPI?.overlayControl) {
        showAlert('Oyun modunu masaüstü uygulamasından açabilirsin.', 'info'); return;
    }
    const enabled = !_gameModeEnabled;
    const button = document.getElementById('gameModeBtn');
    _gameModeBusy = true; button.disabled = true; button.setAttribute('aria-busy', 'true');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        if (enabled) {
            const opened = await window.electronAPI.overlayControl('open');
            if (!opened.success) throw new Error('Çeviri kutusu açılamadı; bağlantının hazır olmasını bekle.');
        }
        const response = await fetch('/api/game_mode', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({enabled}), signal:controller.signal});
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || 'Oyun modu değiştirilemedi.');
        applyRuntimeSettings(data.settings);
        if (!enabled) await window.electronAPI.overlayControl('close');
        showAlert(enabled ? 'Oyun modu açık: dengeli hızlı diyalog profili. Sistem sesi ve çeviri açıkken Başlat’ı kullan.' : 'Oyun modu kapalı; normal ses ayarların geçerli.', 'info');
    } catch (error) {
        showAlert(error.name === 'AbortError' ? 'İstek zaman aşımına uğradı; modu kontrol edip tekrar dene.' : error.message, 'error');
        hydrateRuntimeSettings();
    } finally {
        clearTimeout(timeout); _gameModeBusy = false; button.disabled = false; button.removeAttribute('aria-busy');
    }
}

// Discord profili yalnız sunucunun onayladığı durumdan çizilir.
let _discordModeEnabled = false;
let _discordModeBusy = false;
let _discordRevision = -1;
let _discordInstance = null;
const _discordRetiredInstances = new Set();
let _discordCapture = null;
function discordCaptureMode() {
    return _discordCapture?.capturing ? _discordCapture.capture_mode
        : document.getElementById('captureModeSelect')?.value || 'system';
}
function renderDiscordCaptureState(state) {
    if (!state || typeof state.capturing !== 'boolean') return;
    if (state.capturing && !['system', 'mic'].includes(state.capture_mode)) return;
    _discordCapture = {capturing:state.capturing, capture_mode:state.capture_mode};
    renderDiscordMode();
}

function renderDiscordMode(snapshot) {
    if (typeof snapshot?.discord_mode === 'boolean') {
        const instance = snapshot.instance_id;
        const revision = snapshot.discord_revision;
        // Eski HTTP/socket yanıtı aynı süreçte yeni tercihi, eski süreç de
        // yeniden başlatılmış backend'in sıfırlanan sayacını ezemez.
        const versioned = typeof instance === 'string' && Number.isInteger(revision) && revision >= 0;
        const knownInstance = typeof _backendInstanceId !== 'undefined' ? _backendInstanceId : null;
        if (versioned && (!knownInstance || knownInstance === instance) && !_discordRetiredInstances.has(instance)) {
            if (instance !== _discordInstance) {
                if (_discordInstance) _discordRetiredInstances.add(_discordInstance);
                _discordInstance = instance; _discordRevision = -1;
            }
            if (revision >= _discordRevision) {
                _discordRevision = revision; _discordModeEnabled = snapshot.discord_mode;
            }
        } else if (!versioned && !_discordInstance) _discordModeEnabled = snapshot.discord_mode;
    }
    const button = document.getElementById('discordModeBtn');
    if (!button) return;
    button.setAttribute('aria-pressed', String(_discordModeEnabled));
    button.textContent = _discordModeEnabled ? 'Discord modu açık' : 'Discord modu';
    const mic = discordCaptureMode() === 'mic';
    const status = document.getElementById('discordModeStatus');
    if (status) status.textContent = !_discordModeEnabled
        ? 'Botsuz sistem sesi profili; normal ayarların korunur.'
        : mic ? 'Discord modu açık; mikrofonda etkin değil.'
        : _discordCapture?.capturing
        ? 'Sistem sesi: 0,45 sn sabit bekleme, en fazla 4 sn konuşma. Oyun profilinden önceliklidir.'
        : 'Sonraki sistem sesi kaydı: 0,45 sn sabit bekleme, en fazla 4 sn konuşma. Oyun profilinden önceliklidir.';
}
async function toggleDiscordMode() {
    if (_discordModeBusy) return;
    const button = document.getElementById('discordModeBtn');
    if (!button) return;
    _discordModeBusy = true;
    button.disabled = true; button.setAttribute('aria-busy', 'true');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch('/api/discord_mode', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({enabled:!_discordModeEnabled}), signal:controller.signal});
        const data = await response.json();
        if (!response.ok || !data.success || typeof data.settings?.discord_mode !== 'boolean') throw new Error('Discord modu değiştirilemedi.');
        applyRuntimeSettings(data.settings);
    } catch (error) {
        showAlert(error.name === 'AbortError' ? 'İstek zaman aşımına uğradı; modu kontrol edip tekrar dene.' : 'Discord modu değiştirilemedi.', 'error');
        void hydrateRuntimeSettings();
    } finally {
        clearTimeout(timeout); _discordModeBusy = false;
        button.disabled = false; button.removeAttribute('aria-busy');
    }
}

async function openGameOverlay() {
    if (!window.electronAPI?.overlayControl) {
        showAlert('Oyun çeviri kutusunu masaüstü uygulamasından açabilirsin.', 'info');
        return;
    }
    try {
        const result = await window.electronAPI.overlayControl('open');
        if (!result.success) showAlert('Önce ana pencerenin bağlantısının hazır olmasını bekle.', 'warning');
    } catch (_) { showAlert('Çeviri kutusu açılamadı. Tekrar dene.', 'error'); }
}

// Kullanıcının yazdığı metin yalnız açık sayfada tutulur; yerel depoya kaydedilmez.
let _ownMicGeneration = null;
let _readinessSnapshot = {};
let _readinessBusy = false;

// "Söylemek istediğim şu": tek satır Türkçe cümle /api/say_this ile çevrilir;
// sonuç cevap kokpitine tek seçenek olarak çizilir (büyük okunuş, okuma modu, TTS).
let _sayThisBusy = false;
const SAY_THIS_MAX_CHARS = 500;
async function sayThis() {
    if (_sayThisBusy) return;
    const input = document.getElementById('sayThisText');
    const text = input.value.trim();
    const lang = document.getElementById('aiTargetLang').value;
    // Sunucu /api/say_this 1-500 karakter kabul eder.
    if (!text || text.length > SAY_THIS_MAX_CHARS) {
        setCockpitValue('sayThisStatus', `1–${SAY_THIS_MAX_CHARS} karakter arasında Türkçe bir cümle yaz.`);
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
    }
    input.removeAttribute('aria-invalid');
    _sayThisBusy = true;
    const button = document.getElementById('sayThisBtn');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    const id = 'say-' + crypto.randomUUID();
    selectReplyTarget(id, text, true);
    const generation = _replyGeneration;
    const label = getSelectedTargetLanguageLabel();
    setCockpitValue('sayThisStatus', 'Çevriliyor…');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
        const response = await fetch('/api/say_this', {
            method:'POST', headers:{'Content-Type':'application/json'}, signal:controller.signal,
            body:JSON.stringify({text, target_lang:lang,
                // Vurgu ayari; backend yalniz bool kabul eder.
                stress_marks: document.getElementById('stressMarksToggle')?.checked === true})
        });
        // JSON olmayan hata sayfasi kullaniciya ham ayristirma hatasi gostermesin.
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.error || 'Çeviri alınamadı. Tekrar dene.');
        if (!String(data.translation || '').trim()) throw new Error('Çeviri alınamadı. Tekrar dene.');
        if (generation !== _replyGeneration) {
            setCockpitValue('sayThisStatus', 'Seçim değiştiği için sonuç gösterilmedi. Yeniden gönderebilirsin.');
            return;
        }
        // Taslak hafizaya kendiliginden girmez: kartin 'Söyledim' dugmesi
        // /api/mark_said'e text=ceviri, turkish=girdi gonderir.
        renderReplyCockpit(id, [{translation:data.translation, turkish:text,
            romanized:data.romanized || ''}], data.target_lang || lang, label, false);
        input.value = '';
        // Okunus uretilemediyse (AI saglayicisi/anahtari yok) kartta acik uyari;
        // kural tabanli yaklasik okunusta (approximate) kucuk bir not.
        const romanizationFailed = ['missing', 'failed'].includes(data.romanization_status);
        const romanizationApproximate = data.romanization_status === 'approximate';
        if (romanizationFailed || romanizationApproximate) {
            const card = document.querySelector('#replyCockpitOptions .reply-option-card');
            if (card && !card.querySelector('.say-this-romanization-warning')) {
                const warning = document.createElement('div');
                warning.className = 'say-this-romanization-warning';
                if (romanizationApproximate) warning.classList.add('is-approximate');
                warning.setAttribute('role', 'status');
                warning.dataset.state = 'warn';
                warning.textContent = romanizationFailed
                    ? 'Okunuş üretilemedi (AI sağlayıcısı/anahtarı gerekli)'
                    : 'Okunuş yaklaşık (AI anahtarı yok)';
                const topline = card.querySelector('.reply-option-topline');
                if (topline) topline.after(warning);
                else card.prepend(warning);
            }
        }
        setCockpitValue('sayThisStatus', romanizationFailed
            ? 'Çeviri hazır, okunuş üretilemedi (AI sağlayıcısı/anahtarı gerekli).'
            : 'Hazır. Okunuşu sesli oku; 1 ile okuma modunu aç.', romanizationFailed ? 'warn' : '');
    } catch (error) {
        const message = error.name === 'AbortError' ? 'İstek zaman aşımına uğradı. Tekrar dene.' : error.message;
        setCockpitValue('sayThisStatus', message, 'error');
        if (generation === _replyGeneration) failReplyCockpit(id, message);
    } finally {
        clearTimeout(timer);
        _sayThisBusy = false;
        button.disabled = false;
        button.removeAttribute('aria-busy');
    }
}

// Kimlik notu: localStorage kalici kaynaktir; backend'e acilista, her
// degisiklikte (debounce) ve backend kimligi degisince gonderilir.
const USER_PROFILE_KEY = 'userProfileNote';
let _userProfileTimer = null;
let _userProfileSeq = 0;

function saveUserProfileNote(value) {
    whisperStorage.setItem(USER_PROFILE_KEY, String(value || '').slice(0, 300));
    clearTimeout(_userProfileTimer);
    _userProfileTimer = setTimeout(syncUserProfileNote, 800);
}

async function syncUserProfileNote() {
    clearTimeout(_userProfileTimer);
    _userProfileTimer = null;
    const seq = ++_userProfileSeq;
    const note = String(whisperStorage.getItem(USER_PROFILE_KEY) || '').slice(0, 300);
    // Backend yanit vermezse durum yazisi takili kalmasin: ~8 sn sonra iptal.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch('/api/user_profile', {
            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({note}),
            signal: controller.signal
        });
        const data = await response.json().catch(() => ({}));
        if (seq !== _userProfileSeq) return;
        if (!response.ok || !data.success) throw new Error(data.error || 'Not kaydedilemedi.');
        setCockpitValue('userProfileStatus', note ? 'Not kaydedildi.' : '');
    } catch (error) {
        if (seq === _userProfileSeq) setCockpitValue('userProfileStatus', error.name === 'AbortError'
            ? 'Not gönderilemedi (sunucu yanıt vermedi); bu cihazda saklandı.'
            : 'Not sunucuya gönderilemedi; bu cihazda saklandı.', 'error');
    } finally {
        clearTimeout(timer);
    }
}

function toggleOwnReplyMic() {
    // Bayat birakma korumasi kaydi az once bitirdiyse (ayni pointerdown /
    // Enter / Space'in click'i) yeni kayit acma: bitir -> ac dongusu olmasin.
    if (!altPttHeld && typeof altPttAutoFinishedAt !== 'undefined'
            && Date.now() - altPttAutoFinishedAt < 700) return;
    if (altPttHeld) finishAltPtt();
    else startOwnReplyMic('button');
}

function updateOwnMicButton() {
    const button = document.getElementById('ownReplyMic');
    if (!button) return;
    button.textContent = altPttHeld ? 'Bitir ve çevir' : 'Mikrofonla söyle';
    button.setAttribute('aria-pressed', String(altPttHeld));
    // Kayit kaynagi gostergesi: nasil bitecegi acikca yazilir.
    const keyHold = typeof altPttSource !== 'undefined' && altPttSource === 'alt';
    setCockpitValue('ownReplyStatus', !altPttHeld ? 'Ses işleniyor; sonuç konuşma akışında da görünür.'
        : keyHold ? 'Kayıt: Alt basılı — bırakınca biter. Türkçe konuş.'
            : 'Kayıt: Düğmeyle — tekrar basınca biter. Türkçe konuş.');
}

function showOwnMicResult(data, restore = false) {
    if (data?.recording_id !== altPttRecordingId || _ownMicGeneration === null) return;
    if (!data?.success) {
        setCockpitValue('ownReplyStatus', data?.error || 'Ses işlenemedi. Tekrar dene.');
        return;
    }
    // Durum mesaji ciktinin gercek durumundan kurulur: ASR basarili olsa da
    // ceviri veya okunus eksikse 'cevrildi' denmez. Turkce hedefte okunus
    // gerekmez; yabanci dilde eksik okunus ayrica belirtilir.
    const translationOk = Boolean(String(data.translation || '').trim())
        && data.translation_status !== 'failed';
    if (!translationOk) {
        setCockpitValue('ownReplyStatus', `Sesin anlaşıldı ("${String(data.original || '').slice(0, 80)}") ama çeviri alınamadı. Metni yazarak çevirmeyi yeniden deneyebilirsin.`, 'error');
        // Ozgun metin korunur: kullanici "Söylemek istediğim şu" kutusundan
        // Enter ile yalniz ceviri asamasini tekrar calistirabilir.
        const composer = document.getElementById('sayThisText');
        if (composer && !composer.value.trim()) composer.value = String(data.original || '').slice(0, SAY_THIS_MAX_CHARS);
        return;
    }
    const romanizationMissing = data.romanization_status === 'missing'
        || (data.romanization_status !== 'not_needed'
            && String(data.target_lang || '').toLowerCase() !== 'tr'
            && !String(data.romanized || '').trim());
    // Kural tabanli okunus (en/fr/pt) yaklasiktir; kullanici bilsin.
    const romanizationApproximate = !romanizationMissing && data.romanization_status === 'approximate';
    setCockpitValue('ownReplyStatus', romanizationMissing
        ? 'Çeviri hazır ama Türkçe okunuş alınamadı. Yabancı metni okuma; tekrar dene veya yazarak çevir.'
        : romanizationApproximate
            ? 'Taslak hazır. Okunuş yaklaşık; karşı tarafa söyleyince “Söyledim” ile onayla.'
            : 'Taslak hazır. Karşı tarafa söyleyince “Söyledim” ile onayla.',
        romanizationMissing || romanizationApproximate ? 'warn' : '');
    if (_ownMicGeneration !== _replyGeneration) {
        // Soket kopmasi reply panelini 'yeniden kuruluyor' diye sifirlar ve
        // nesli arttirir; kaydin sahipligi hala bu sayfada oldugundan hydrate
        // yolu guncel nesli sahiplenir. Canli emit'te bayat nesil hala reddedilir.
        if (!restore) return;
        // Kullanici kopma sirasinda baska bir transkript/cevap sectiyse
        // paneli ezme: hedef baska bir kimlikteyse bu mic sonucu sahipsizdir.
        const micTargetId = 'mic-' + data.id;
        if (_replyTargetId && _replyTargetId !== micTargetId) return;
        _ownMicGeneration = _replyGeneration;
    }
    const lang = String(data.target_lang || '').toLowerCase();
    if (lang !== document.getElementById('aiTargetLang').value) return;
    _ownMicGeneration = null;
    document.getElementById('replyComposerPanel').open = false;
    const id = 'mic-' + data.id;
    selectReplyTarget(id, data.original, true);
    renderReplyCockpit(id, [{translation:data.translation, turkish:data.original, romanized:data.romanized}], lang, getSelectedTargetLanguageLabel(), false);
}

function updateReadiness(status = {}) {
    _readinessSnapshot = {..._readinessSnapshot, ...status};
    const state = _readinessSnapshot;
    const model = state.model_loaded === true;
    const device = document.getElementById('deviceSelect');
    const hasDevice = Boolean(device?.value) && Number.isInteger(Number(device.value));
    const aiState = state.ai_key_status || 'unknown';
    const aiLabels = {valid:'Doğrulandı', missing:'Anahtar ekle', checking:'Doğrulanıyor', invalid:'Anahtarı düzelt', unverified:'Henüz doğrulanmadı', unavailable:'Hizmete ulaşılamıyor', model_access_denied:'Model erişimi yok', request_invalid:'Deneme reddedildi'};
    setCockpitValue('readyModel', model ? `Model · ${state.model_name || 'Yüklü'}` : 'Model · Seç ve yükle', model ? 'active' : 'warn');
    setCockpitValue('readyDevice', hasDevice ? `Ses · ${device.selectedOptions[0]?.textContent}` : 'Ses · Cihaz seç', hasDevice ? 'active' : 'warn');
    setCockpitValue('readyAi', 'AI · ' + (aiLabels[aiState] || 'Kontrol edilmedi'), aiState === 'valid' ? 'active' : 'warn');
    const count = Number(model) + Number(hasDevice) + Number(aiState === 'valid');
    setCockpitValue('readinessSummary', _socketConnected ? `${count}/3 hazır` : 'Bağlantı yok');
}

async function refreshReadiness() {
    if (_readinessBusy) return;
    _readinessBusy = true;
    const button = document.getElementById('readinessRefresh');
    button.disabled = true;
    setCockpitValue('readinessStatus', 'Kontrol ediliyor…');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch('/api/status', {signal:controller.signal});
        if (!response.ok) throw new Error('Durum alınamadı');
        updateSetupChecklist(await response.json());
        setCockpitValue('readinessStatus', 'Eksik adımı açmak için ilgili düğmeye bas. Ses cihazının seçili olması ses sinyali alındığını doğrulamaz.');
    } catch (error) {
        _readinessSnapshot = {};
        updateReadiness();
        setCockpitValue('readinessSummary', 'Kontrol başarısız');
        setCockpitValue('readinessStatus', 'Sunucuya ulaşılamadı. Yeniden kontrol et.');
    } finally {
        clearTimeout(timeout);
        button.disabled = false;
        _readinessBusy = false;
    }
}

// Cevap kokpiti ve klavye akışı; index.html global durum sözleşmesini kullanır.
function setCockpitValue(id, text, state = '') {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
    if (el.dataset.state !== state) el.dataset.state = state;
}

// Karar, kullaniciya gosterilen metni ayrıştırmaz; socket ve runtime
// durumunun kendisini kullanir. Boylece "Baglaniyor" yanlislikla yesil olmaz.
function updateCockpitStatus() {
    if (typeof updateReadiness === 'function') updateReadiness();
    const backend = document.getElementById('statusText');
    const backendText = String(backend?.textContent || 'Hazır').trim();
    const active = Boolean(isCapturing);
    const mode = document.getElementById('captureModeSelect')?.value === 'mic' ? 'Mikrofon' : 'Sistem sesi';
    setCockpitValue('cockpitConnectionState', _socketConnected ? 'Bağlı' : 'Bağlı değil', _socketConnected ? 'active' : 'error');
    setCockpitValue('cockpitCaptureState', active ? `${mode} · ${isPaused ? 'bekletildi' : 'dinleniyor'}` : `${mode} · kapalı`, active && !isPaused ? 'active' : (isPaused ? 'warn' : ''));
    setCockpitValue('cockpitFlowState', active ? (isPaused ? 'Akış bekletildi' : 'Konuşmayı dinliyor') : backendText, active && !isPaused ? 'active' : (isPaused ? 'warn' : ''));
    const target = document.getElementById('aiTargetLang');
    setCockpitValue('cockpitTargetLanguage', target?.selectedOptions?.[0]?.textContent?.trim() || 'Otomatik');
    const stats = _cockpitStats;
    const forcedLag = (
        typeof _laggingUntil !== 'undefined' && Date.now() < _laggingUntil
    ) || Boolean(stats?.queue > 0);
    const latencyToMs = value => {
        const text = String(value || '');
        const number = Number.parseFloat(text.replace(',', '.'));
        if (!Number.isFinite(number)) return 0;
        return /sn\b/.test(text) ? number * 1000 : number;
    };
    const measuredWorst = Number(stats?.worstMs);
    const worstMs = Number.isFinite(measuredWorst)
        ? measuredWorst
        : Math.max(latencyToMs(stats?.asr), latencyToMs(stats?.translation));
    const latencyState = !stats ? 'warn' : (forcedLag || worstMs >= 3000
        ? 'error' : (worstMs >= 1000 ? 'warn' : 'active'));
    const healthLabel = !stats ? 'Veri yok' : (latencyState === 'error'
        ? 'Yavaş' : (latencyState === 'warn' ? 'Orta' : 'Hızlı'));
    const latencyText = !stats ? healthLabel
        : `${latencyState === 'error' ? '▲' : (latencyState === 'warn' ? '◆' : '●')} ${healthLabel} · p95 ${Math.round(worstMs)} ms`;
    setCockpitValue('cockpitLatencyState', latencyText, latencyState);
    const latencyEl = document.getElementById('cockpitLatencyState');
    if (latencyEl && stats) {
        latencyEl.title = `ASR p95 ${stats.asr} · Çeviri p95 ${stats.translation} · Kuyruk ${stats.queue}`;
    }
    const details = document.getElementById('cockpitLatencyDetails');
    if (details) {
        details.textContent = stats
            ? `ASR p95: ${stats.asr}. Çeviri p95: ${stats.translation}. Bekleyen ses: ${stats.queue}.`
            : 'Henüz gecikme ölçümü yok.';
    }
}

function toggleLatencyDetails() {
    const trigger = document.getElementById('cockpitLatencyState');
    const details = document.getElementById('cockpitLatencyDetails');
    if (!trigger || !details) return;
    const opening = details.hidden;
    details.hidden = !opening;
    trigger.setAttribute('aria-expanded', String(opening));
}



function toggleControlPanel() {
    const collapsed = document.body.classList.toggle('controls-collapsed');
    const button = document.getElementById('controlsToggleBtn');
    if (button) {
        button.setAttribute('aria-expanded', String(!collapsed));
        button.title = collapsed ? 'Ayar panelini aç' : 'Ayar panelini daralt';
    }
    whisperStorage.setItem('controlsCollapsed', collapsed ? 'true' : 'false');
    if (collapsed && document.getElementById('controlPanel')?.contains(document.activeElement)) button?.focus();
    // Ayarlar acilinca DeepL kalan kotasi bir kez sorgulanir.
    if (!collapsed && typeof refreshDeeplUsage === 'function') refreshDeeplUsage();
}

// Tepsideki 'Settings': paneli kapaliysa ac ve odagi icine tasi (acikken kapatmaz).
function openSettingsPanel() {
    if (document.body.classList.contains('controls-collapsed')) toggleControlPanel();
    const panel = document.getElementById('controlPanel');
    panel?.scrollIntoView({block: 'nearest'});
    panel?.querySelector('button, select, input')?.focus();
}
window.electronAPI?.onOpenSettings?.(openSettingsPanel);

function answerStableKey(option) {
    return [option.romanized, option.translation, option.turkish]
        .map(value => String(value || '').normalize('NFC').trim().toLocaleLowerCase('tr-TR'))
        .join('|');
}

function selectReplyTarget(id, text, reset = false) {
    const nextId = String(id);
    if (reset || _replyTargetId !== nextId) {
        _replyGeneration++;
        document.getElementById('replyCockpitOptions').dataset.selectedKey = '';
        document.getElementById('replyCockpitOptions').innerHTML = '<div class="reply-cockpit-empty">Cevaplar hazırlanıyor.</div>';
    }
    _replyTargetId = nextId;
    _replyTargetText = String(text || transcriptionTexts[id] || '').trim();
    setCockpitValue('replyCockpitSource', _replyTargetText || `Transkript ${nextId}`);
    setCockpitValue('replyCockpitProgress', 'Hazırlanıyor');
}

// Kisa soket kopmasi: secili hedef ve ucustaki istekler korunur; HTTP
// yaniti gelince cizilir. Yalniz durum satiri bilgilendirilir.
function markReplyCockpitReconnecting() {
    if (_replyTargetId === null) return;
    setCockpitValue('replyCockpitProgress', Object.keys(window._activeAnswerRequests || {}).length
        ? 'Bağlantı yeniden kuruluyor; hazırlanan cevap gelince gösterilecek.'
        : 'Bağlantı yeniden kuruluyor.');
}

// --- Secenek durumu: "Söyledim" ve elle duzeltilmis okunus, kart yeniden
// cizildiginde (kismi -> nihai yanit) kaybolmasin. Anahtar: kapsam (transkript
// kimligi) + yabanci cumle. ---
const _optionState = new Map();
const OPTION_STATE_MAX = 300;
// Konusma nesli anahtarda: Temizle (conversation_generation degisimi)
// eski "Söyledim" durumlarini kendiliginden gecersiz kilar.
function optionStateKey(scope, text) {
    const generation = typeof _conversationGeneration === 'undefined' ? '' : String(_conversationGeneration ?? '');
    return `${generation}|${String(scope ?? '')}|${String(text || '').trim()}`;
}
function getOptionState(scope, text) { return _optionState.get(optionStateKey(scope, text)) || null; }
function updateOptionState(scope, text, patch) {
    const key = optionStateKey(scope, text);
    const next = {...(_optionState.get(key) || {}), ...patch};
    _optionState.delete(key);
    _optionState.set(key, next);
    while (_optionState.size > OPTION_STATE_MAX) _optionState.delete(_optionState.keys().next().value);
    return next;
}
// Elle duzeltilen okunus: cumle + dil anahtariyla (yeniden cizimde uygulanir).
const _editedPronunciations = new Map();
function editedPronunciationKey(nativeText, lang) {
    return `${String(nativeText || '').trim()}|${String(lang || '').trim().toLowerCase()}`;
}
function getEditedPronunciation(nativeText, lang) {
    return _editedPronunciations.get(editedPronunciationKey(nativeText, lang)) || '';
}
function setEditedPronunciation(nativeText, lang, value) {
    const key = editedPronunciationKey(nativeText, lang);
    _editedPronunciations.delete(key);
    _editedPronunciations.set(key, String(value || ''));
    while (_editedPronunciations.size > OPTION_STATE_MAX) _editedPronunciations.delete(_editedPronunciations.keys().next().value);
}
function optionScopeFor(el) {
    const row = el?.closest?.('[data-transcription-id]');
    if (row) return String(row.dataset.transcriptionId);
    if (el?.closest?.('#replyCockpitOptions')) return _replyTargetId === null ? '' : String(_replyTargetId);
    return '';
}

function invalidateReplyCockpit(message = 'Bir transkript seçin.') {
    _replyGeneration++;
    _replyTargetId = null;
    _replyTargetText = '';
    window._pendingAiRequests = {};
    window._activeAnswerRequests = {};
    setCockpitValue('replyCockpitSource', message);
    setCockpitValue('replyCockpitProgress', '');
    const options = document.getElementById('replyCockpitOptions');
    if (options) options.innerHTML = '<div class="reply-cockpit-empty">Henüz seçili bir konuşma yok.</div>';
}

function failReplyCockpit(id, message) {
    // Basarisiz cevap istegi dock'u sonsuza dek 'hazirlaniyor' birakmamali.
    // Dock'a ait istek baska bir transkripte/devre tasindiysa dokunma.
    if (_replyTargetId !== String(id)) return;
    const host = document.getElementById('replyCockpitOptions');
    const hasOptions = !!(host && host.querySelector('.reply-option-card'));
    setCockpitValue('replyCockpitProgress',
        hasOptions ? 'Kalan seçenekler alınamadı' : (message || 'Cevap alınamadı'), 'error');
    if (host && !hasOptions) {
        host.innerHTML = `<div class="reply-cockpit-empty">${escapeHtml(
            message || 'Cevap alınamadı. Cevap öner düğmesiyle tekrar deneyin.')}</div>`;
    }
}

function renderReplyCockpit(id, options, effectiveLang, langLabel, partial) {
    if (_replyTargetId !== String(id)) return;
    const host = document.getElementById('replyCockpitOptions');
    if (!host) return;
    const previousKey = document.activeElement?.closest?.('.reply-option-card')?.dataset.answerKey || '';
    const previousAction = document.activeElement?.dataset?.replyAction || 'read';
    const previousChoice = document.activeElement?.classList?.contains('reply-choice');
    const previousScroll = host.scrollTop;
    const unique = mergeUniqueAnswerOptions([], options || []).slice(0, 4);
    if (!unique.length) {
        host.innerHTML = '<div class="reply-cockpit-empty">Kullanılabilir cevap alınamadı.</div>';
        setCockpitValue('replyCockpitProgress', partial ? 'Bekleniyor' : 'Sonuç yok');
        return;
    }
    const selectedKey = host.dataset.selectedKey || previousKey || '';
    const selectedIndex = Math.max(0, unique.findIndex(option => answerStableKey(option) === selectedKey));
    host.dataset.selectedKey = answerStableKey(unique[selectedIndex]);
    const choices = '<div class="reply-choice-list" role="group" aria-label="Cevap seçenekleri">' + unique.map((option, index) =>
        `<button type="button" class="reply-choice" data-choice-index="${index}" aria-pressed="${index === selectedIndex}" aria-controls="reply-option-${index}" data-on-click="selectCockpitOption(${index})"><span class="reply-choice-number">${index + 1}</span><span>${escapeHtml(option.turkish || option.translation || 'Cevap ' + (index + 1))}</span></button>`
    ).join('') + '</div>';
    host.innerHTML = choices + unique.map((opt, idx) => {
        const nativeText = String(opt.translation || opt.turkish || '');
        const meaning = opt.turkish && opt.turkish.trim() !== nativeText.trim() ? opt.turkish : '';
        const lang = String(opt.language || effectiveLang || '');
        // Turkce hedefte metnin kendisi okunur; yabanci dilde bos okunus
        // yerli yazi ile DOLDURULMAZ (こんにちは 'Türkçe okunuş' olarak
        // gosterilemez). Eksik okunus acik bir durum olarak gosterilir.
        const isTurkishTarget = lang.toLowerCase() === 'tr';
        const optState = typeof getOptionState === 'function' ? getOptionState(String(id), nativeText) : null;
        const editedRomanized = typeof getEditedPronunciation === 'function' ? getEditedPronunciation(nativeText, lang) : '';
        const romanized = String(editedRomanized || opt.romanized || '').trim();
        const saidDone = Boolean(optState && optState.said === 'done');
        const pronunciation = romanized || (isTurkishTarget ? nativeText : '');
        const pronunciationMissing = !pronunciation;
        const key = answerStableKey(opt);
        const readingLabel = isTurkishTarget && !romanized
            ? 'Böyle söyle <span>Türkçe metin</span>'
            : 'Böyle söyle <span>Türkçe okunuş</span>';
        const pronunciationHtml = pronunciationMissing
            ? '<div class="reply-option-pronunciation reply-option-pronunciation-missing" data-state="warn" role="status">Okunuş alınamadı. Yabancı metni okunuş yerine kullanma; Cevap öner ile tekrar dene.</div>'
            : `<div class="reply-option-pronunciation">${escapeHtml(pronunciation)}</div>`;
        const disabledAttr = pronunciationMissing ? ' disabled aria-disabled="true"' : '';
        return `<article class="reply-option-card" id="reply-option-${idx}" data-answer-key="${escapeHtml(key)}" data-pronunciation-state="${pronunciationMissing ? 'missing' : 'ready'}" ${idx === selectedIndex ? '' : 'hidden'}>
            <div class="reply-option-topline"><span class="reply-option-number">Seçenek ${idx + 1}</span>${romanized && typeof readingDifficultyBadge === 'function' ? readingDifficultyBadge(romanized) : ''}<span class="reply-option-language">${escapeHtml(langLabel || lang)}</span></div>
            <div class="reply-reading-label">${readingLabel}</div>${pronunciationHtml}
            <div class="reply-detail-grid"><div class="reply-option-native"><span class="reply-detail-label">Orijinal cümle</span><span dir="auto">${escapeHtml(nativeText)}</span></div>
            ${meaning ? `<div class="reply-option-meaning"><span class="reply-detail-label">Türkçe anlamı</span>${escapeHtml(meaning)}</div>` : ''}
            </div><div class="reply-option-actions">
                <button type="button" class="reply-read-button" data-reply-action="read"${disabledAttr} data-on-click="openReadingMode('${escapeJsString(pronunciation)}','${escapeJsString(nativeText)}','${escapeJsString(meaning)}','${escapeJsString(lang)}')">Okuma modu</button>
                <button type="button" data-reply-action="copy"${disabledAttr} data-on-click="copyResponseText('${escapeJsString(pronunciation)}')">Okunuşu kopyala</button>
                ${romanized ? `<button type="button" data-reply-action="edit-pronunciation" aria-label="Okunuşu düzelt" title="Okunuşu elle düzelt; düzeltme terim sözlüğüne eklenir" data-on-click="editPronunciation('${escapeJsString(nativeText)}','${escapeJsString(romanized)}','${escapeJsString(lang)}',this)">✎ düzelt</button>` : ''}
                <button type="button" data-reply-action="said" title="Karşı tarafa söylediysen onayla; gelecek öneriler bunu bilir"${saidDone ? ' disabled data-said-state="done"' : ''} data-on-click="markAsSaid('${escapeJsString(nativeText)}','${escapeJsString(opt.turkish || '')}',this,'${escapeJsString(romanized)}','${escapeJsString(lang)}')">${saidDone ? 'Söyledim ✓' : 'Söyledim'}</button>
                <button type="button" data-reply-action="rephrase" title="Karşı taraf anlamadı: aynı şeyi daha basit söyle"${nativeText.trim() && !partial ? '' : ' disabled'} data-on-click="rephraseAnswer('${escapeJsString(String(id))}','${escapeJsString(nativeText)}',this)">🔁 Anlamadı</button>
                <button type="button" data-reply-action="listen" data-on-click="speakText('${escapeJsString(nativeText)}','${escapeJsString(lang)}',1)">Dinle 1×</button>
                <button type="button" data-reply-action="listen-slow" data-on-click="speakText('${escapeJsString(nativeText)}','${escapeJsString(lang)}',0.7)">Yavaş 0,7×</button>
                <button type="button" data-reply-action="save" data-on-click="saveFavorite('${escapeJsString(nativeText)}','${escapeJsString(opt.turkish || '')}','${escapeJsString(opt.romanized || '')}','${escapeJsString(lang)}')">Kalıplara kaydet</button>
            </div>
        </article>`;
    }).join('');
    setCockpitValue('replyCockpitProgress', partial ? 'Diğer seçenekler hazırlanıyor' : `${unique.length} seçenek hazır`);
    host.scrollTop = previousScroll;
    if (previousChoice) host.querySelector('.reply-choice[aria-pressed="true"]')?.focus({preventScroll:true});
    if (previousKey) host.querySelector(`[data-answer-key="${CSS.escape(previousKey)}"] [data-reply-action="${CSS.escape(previousAction)}"]`)?.focus({preventScroll:true});
}

// Seçim yalnız görünümü değiştirir; yeni AI isteği oluşturmaz.
function selectCockpitOption(index) {
    const host = document.getElementById('replyCockpitOptions');
    const cards = Array.from(host.querySelectorAll('.reply-option-card'));
    if (!Number.isInteger(index) || !cards[index]) return;
    cards.forEach((card, i) => { card.hidden = i !== index; });
    host.querySelectorAll('.reply-choice').forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    host.dataset.selectedKey = cards[index].dataset.answerKey;
}

function clearTranscriptSearch() {
    const input = document.getElementById('transcriptSearchInput');
    input.value = '';
    _searchGeneration++;
    filterVisibleTranscriptions('');
    document.getElementById('transcriptSearchClear').hidden = true;
    input.focus();
}

// Kisayol korumalari: yazi alaninda odak varken ya da bir acilir pencere
// (aria-modal / acik <dialog>) gorunurken genel tus kisayollari calismaz.
function shortcutFocusIsEditable() {
    const ae = document.activeElement;
    const tag = (ae && ae.tagName ? ae.tagName : '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!(ae && ae.isContentEditable);
}
function shortcutOtherDialogOpen(exceptId = '') {
    return Array.from(document.querySelectorAll('[aria-modal="true"], dialog[open]'))
        .some(el => el.id !== exceptId && !el.hidden
            && (el.id !== 'readingOverlay' || el.classList.contains('visible')));
}

// 1-4 tuslari (secenek sayisi 2 ise 1-2) yalniz gorunur cevap kokpitindeki okuma dugmelerini acar.
document.addEventListener('keydown', (e) => {
    if (shortcutFocusIsEditable()) return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    // Ayar paneli ya da (okuma modu disinda) baska bir pencere acikken
    // kisayol okuma modunu arkada acmasin. Okuma modu acikken 1-4 secenek
    // degistirir; bu yuzden okuma modu istisnadir.
    if (!document.body.classList.contains('controls-collapsed')) return;
    if (shortcutOtherDialogOpen('readingOverlay')) return;
    const n = parseInt(e.key, 10);
    // Secenek sayisi 2 ise 3-4 tuslari bos kalir (eski cevap kartlari dahil).
    const maxOption = typeof answerOptionCount === 'function' ? answerOptionCount() : 4;
    if (!n || n < 1 || n > maxOption) return;
    const button = document.querySelectorAll('#replyCockpitOptions .reply-read-button')[n - 1];
    if (!button) return;
    // Kart da secilir: okuma modu kapaninca dock okunan secenegi gostersin
    // (aksi halde gizli kartin okunusu acilip dock eski secenekte kaliyordu).
    selectCockpitOption(n - 1);
    button.click();
    e.preventDefault();
});

// 'C' tusu: en yeni sistem transkriptinin cevap onerisini fareye dokunmadan
// iste. Temel dongu (mesaj gelir -> oneri iste -> okunusu oku) tek fare
// adimina bagliydi; bu, o adimi klavyeden de acar.
document.addEventListener('keydown', (e) => {
    if (e.key !== 'c' && e.key !== 'C') return;
    if (e.repeat || document.getElementById('readingOverlay')?.classList.contains('visible')) return;
    // 1-4 ile ayni korumalar: yazi alani, ayar paneli, acik baska pencere.
    if (shortcutFocusIsEditable()) return;
    if (!document.body.classList.contains('controls-collapsed') || shortcutOtherDialogOpen()) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    // Secici SADECE gercek data-transcription-id'li ogelerin icindeki
    // .ai-answer-btn'i bulur; boylece 'partialPreview' (id yok, buton yok)
    // ve mikrofon dikte ogeleri (buton hic basilmaz) otomatik atlanir,
    // en yeni SISTEM transkriptine iner (DOM'da en ustte, en yeni oncelikli).
    const btn = document.querySelector('#transcriptionList .transcription-item[data-transcription-id] .ai-answer-btn');
    if (btn) {
        btn.click();
        e.preventDefault();
    }
});

// Ayar paneli kapanınca klavye odağı açıcıya döner.
// Yazi alaninda Esc (ör. IME/oneri kapatma) ya da acik baska bir pencere
// varken paneli kapatmaz.
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (document.body.classList.contains('controls-collapsed')) return;
    if (document.getElementById('readingOverlay')?.classList.contains('visible')) return;
    if (shortcutFocusIsEditable() || shortcutOtherDialogOpen()) return;
    toggleControlPanel();
    e.preventDefault();
});

// --- "Bugün söylediklerin": yakalama oturumu boyunca "Söyledim" ile onaylanan
// cumleler yalniz istemcide tutulur (ek API/kredi yok); yakalama durunca kisa
// ozet karti gosterilir. Kopyala / JSON disa aktar / kapat. ---
let _sessionSaid = [];

function startSessionSaidLog() {
    _sessionSaid = [];
    closeSessionSaidSummary();
}

function recordSessionSaid(entry) {
    const text = String(entry?.text || '').trim();
    if (!text || _sessionSaid.some(item => item.text === text)) return;
    _sessionSaid.push({text, turkish: String(entry.turkish || '').trim(),
        romanized: String(entry.romanized || '').trim(), lang: String(entry.lang || '').trim(),
        at: new Date().toISOString()});
    if (_sessionSaid.length > 200) _sessionSaid.shift();
}

function showSessionSaidSummary() {
    const host = document.getElementById('sessionSaidSummary');
    if (!host || !_sessionSaid.length) return;
    host.innerHTML = `<header class="session-said-header"><h3 id="sessionSaidTitle">Bu oturumda söylediklerin (${_sessionSaid.length})</h3>
        <button type="button" class="session-said-close" aria-label="Özeti kapat" data-on-click="closeSessionSaidSummary()">✕</button></header>
        <ol class="session-said-list">${_sessionSaid.map(item => `<li>
            <div class="session-said-text" dir="auto">${escapeHtml(item.text)}</div>
            ${item.turkish ? `<div class="session-said-meaning">${escapeHtml(item.turkish)}</div>` : ''}
            ${item.romanized ? `<div class="okunus-text">${escapeHtml(item.romanized)}</div>` : ''}
        </li>`).join('')}</ol>
        <div class="session-said-actions"><button type="button" data-on-click="copySessionSaid()">Kopyala</button><button type="button" data-on-click="exportSessionSaid()">Dışa aktar (JSON)</button></div>`;
    host.hidden = false;
}

function closeSessionSaidSummary() {
    const host = document.getElementById('sessionSaidSummary');
    if (!host) return;
    host.hidden = true;
    host.replaceChildren();
}

function copySessionSaid() {
    copyResponseText(_sessionSaid.map(item => [item.text, item.turkish, item.romanized]
        .filter(Boolean).join(' — ')).join('\n'));
}

function exportSessionSaid() {
    if (!_sessionSaid.length) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(_sessionSaid, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'soylediklerim-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Secenek sayisi ipucunu (1–4 / 1–2) sayfa yuklenince de uygula; ayar
// blogundaki ilk cagri kokpit alt satiri DOM'a girmeden calisir.
if (typeof applyAnswerOptionCountHints === 'function') applyAnswerOptionCountHints();

// --- Okunusta kisisel duzeltme ("✎ düzelt") ---
// Kullanici okunusu elle duzeltir; ekrandaki okunus guncellenir ve duzeltme
// terim sozlugune "birebir okunus kaydi" olarak eklenir. Backend
// (_apply_exact_pronunciation_override) bu kaydi cevabin TAM ceviri metniyle
// eslestirir: target = yabanci cumle, pronunciation = duzeltilmis okunus.
// Sinirlar backend'deki GLOSSARY_* ile ayni tutulur.
const PRONUNCIATION_EDIT_LIMITS = {entries: 100, source: 80, target: 120, pronunciation: 120};

function normalizeGlossaryTarget(value) {
    return String(value || '').replace(/[\s.,!?;:…]+/gu, '').toLocaleLowerCase('tr-TR');
}

// Saf birlestirme: ayni ceviri + dil icin mevcut kaydi gunceller, yoksa ekler.
// Sinir asiminda {error} doner; girdiyi degistirmez.
function mergePronunciationOverride(entries, nativeText, pronunciation, lang) {
    const target = String(nativeText || '').replace(/\s+/g, ' ').trim();
    const okunus = String(pronunciation || '').replace(/\s+/g, ' ').trim();
    const entryLang = String(lang || 'auto').trim().toLowerCase() || 'auto';
    if (!target) return {error: 'Bu seçeneğin çeviri metni yok; okunuş kaydedilemez.'};
    if (!okunus) return {error: 'Okunuş boş olamaz.'};
    if (okunus.length > PRONUNCIATION_EDIT_LIMITS.pronunciation) {
        return {error: `Okunuş en fazla ${PRONUNCIATION_EDIT_LIMITS.pronunciation} karakter olabilir.`};
    }
    // Ceviri sinirdan uzunsa backend kesip saklar ve tam eslesme hic olmaz.
    if (target.length > PRONUNCIATION_EDIT_LIMITS.target) {
        return {error: `Bu cümle sözlük için çok uzun (en fazla ${PRONUNCIATION_EDIT_LIMITS.target} karakter); düzeltme yalnız bu ekranda kalır.`};
    }
    const list = Array.isArray(entries) ? entries.map(entry => ({...entry})) : [];
    const key = normalizeGlossaryTarget(target);
    const existing = list.find(entry => normalizeGlossaryTarget(entry.target) === key
        && (String(entry.lang || 'auto').toLowerCase() === entryLang));
    if (existing) {
        existing.pronunciation = okunus;
        return {entries: list, updated: true};
    }
    if (list.length >= PRONUNCIATION_EDIT_LIMITS.entries) {
        return {error: `Terim sözlüğü dolu (en fazla ${PRONUNCIATION_EDIT_LIMITS.entries} satır). Ayarlar → Terim Sözlüğü'nden birkaç satır silip tekrar dene.`};
    }
    list.push({source: target.slice(0, PRONUNCIATION_EDIT_LIMITS.source), target, pronunciation: okunus, lang: entryLang});
    return {entries: list, updated: false};
}

// Ekrandaki okunusu ve ayni kartin dugme argumanlarindaki eski okunusu degistir.
function applyEditedPronunciation(container, oldValue, newValue) {
    const display = container.querySelector('.reply-option-pronunciation, .okunus-text');
    if (display) {
        if (display.classList.contains('okunus-text') && typeof breathGroupHtml === 'function') {
            display.innerHTML = breathGroupHtml(newValue);
        } else {
            display.textContent = newValue;
        }
    }
    if (oldValue) {
        // getAttribute HTML-cozulmus degeri verir (&amp; -> &): yalniz JS
        // katmani kacirilir; escapeJsString'in HTML katmani burada eslesmezdi.
        const jsArg = value => `'${String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'")
            .replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`;
        const oldArg = jsArg(oldValue), newArg = jsArg(newValue);
        container.querySelectorAll('[data-on-click]').forEach(el => {
            const action = el.getAttribute('data-on-click');
            if (action.includes(oldArg)) el.setAttribute('data-on-click', action.split(oldArg).join(newArg));
        });
    }
    const badge = container.querySelector('.difficulty-badge');
    if (badge && typeof readingDifficultyBadge === 'function') {
        const html = readingDifficultyBadge(newValue);
        if (html) badge.outerHTML = html;
    }
}

async function savePronunciationOverride(nativeText, newValue, lang) {
    const current = typeof loadGlossaryEntries === 'function' ? loadGlossaryEntries() : [];
    const merged = mergePronunciationOverride(current, nativeText, newValue, lang);
    if (merged.error) throw new Error(merged.error);
    const response = await fetch('/api/glossary', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({entries: merged.entries})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.error || 'Sözlük kaydedilemedi');
    const accepted = Array.isArray(data.entries) ? data.entries : [];
    const key = normalizeGlossaryTarget(nativeText);
    if (!accepted.some(entry => normalizeGlossaryTarget(entry.target) === key && entry.pronunciation)) {
        throw new Error('Sözlük kaydı kabul edilmedi (sınır ya da yinelenen kaynak olabilir).');
    }
    whisperStorage.setItem(GLOSSARY_KEY, JSON.stringify(accepted));
    // Sozluk editorunde kaydedilmemis degisiklik varsa ezme; durum satirinda uyar.
    const editor = document.getElementById('glossaryEditor');
    const status = document.getElementById('glossaryStatus');
    if (editor && typeof glossaryRenderedText !== 'undefined' && editor.value !== glossaryRenderedText) {
        if (status) status.textContent = 'Okunuş düzeltmesi sözlüğe eklendi; editördeki kaydedilmemiş değişiklikleri kaydederseniz o kaydın üzerine yazılır.';
    } else {
        if (typeof renderGlossaryEditor === 'function') renderGlossaryEditor(accepted);
        if (status) status.textContent = `${accepted.length} terim etkin.`;
    }
    return merged.updated;
}

function editPronunciation(nativeText, currentValue, lang, button) {
    const container = button?.closest?.('.reply-option-card, .answer-option');
    if (!container) return;
    const open = container.querySelector('.pronunciation-edit');
    if (open) { open.querySelector('input')?.focus(); return; }
    const form = document.createElement('form');
    form.className = 'pronunciation-edit';
    form.innerHTML = `<label class="pronunciation-edit-label">Okunuşu düzelt
        <input type="text" maxlength="${PRONUNCIATION_EDIT_LIMITS.pronunciation}" autocomplete="off" spellcheck="false"></label>
        <button type="submit" class="copy-btn">Kaydet</button>
        <button type="button" class="copy-btn" data-edit-cancel>Vazgeç</button>
        <span class="pronunciation-edit-status" role="status" aria-live="polite"></span>`;
    const input = form.querySelector('input');
    const status = form.querySelector('.pronunciation-edit-status');
    // Duzeltilen deger kartta saklanir; ayni kart ikinci kez duzeltilirse
    // dugme argumanindaki eski deger yerine guncel okunus esas alinir.
    let shownValue = container.dataset.editedPronunciation || currentValue || '';
    input.value = shownValue;
    const close = () => { form.remove(); button.focus?.(); };
    form.querySelector('[data-edit-cancel]').addEventListener('click', close);
    form.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    });
    form.addEventListener('click', event => event.stopPropagation());
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const value = input.value.replace(/\s+/g, ' ').trim();
        if (!value) { status.textContent = 'Okunuş boş olamaz.'; input.focus(); return; }
        const submit = form.querySelector('button[type="submit"]');
        submit.disabled = true;
        status.textContent = 'Kaydediliyor…';
        try {
            await savePronunciationOverride(nativeText, value, lang);
            applyEditedPronunciation(container, shownValue, value);
            container.dataset.editedPronunciation = value;
            // Nihai yanit karti yeniden cizerse duzeltme korunur.
            setEditedPronunciation(nativeText, lang, value);
            shownValue = value;
            if (typeof showAlert === 'function') showAlert('Okunuş düzeltildi ve sözlüğe eklendi', 'success');
            close();
        } catch (error) {
            status.textContent = error.message;
            submit.disabled = false;
            input.focus();
        }
    });
    button.insertAdjacentElement('afterend', form);
    input.focus();
    input.select();
}

// "Verilerim nerede" + "Tüm verilerimi sil": tarayici confirm() yerine uygulama ici onay kutusu.
const DELETE_ALL_CONFIRM_WORD = 'S' + String.fromCharCode(0x130) + 'L';
function isDeleteAllConfirmWord(value) {
    const word = String(value || '').trim().toLocaleUpperCase('tr-TR');
    return word === DELETE_ALL_CONFIRM_WORD || word === 'S'+'IL' || word === 'DELETE';
}
let _deleteAllBusy = false;

async function showDataPaths() {
    const host = document.getElementById('dataPathsList');
    if (!host) return;
    host.textContent = 'Yükleniyor…';
    try {
        const response = await fetch('/api/data_paths');
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success || !data.paths) throw new Error('data_paths');
        host.textContent = Object.values(data.paths).filter(v => typeof v === 'string').join('\n');
        host.style.whiteSpace = 'pre-line';
    } catch (_) {
        host.textContent = 'Veri konumları alınamadı.';
    }
}

function openDeleteAllData() {
    const dialog = document.getElementById('deleteAllDataDialog');
    if (!dialog) return;
    const input = document.getElementById('deleteAllDataInput');
    input.value = '';
    setCockpitValue('deleteAllDataError', '');
    document.getElementById('deleteAllDataConfirm').disabled = true;
    dialog.hidden = false;
    input.focus();
}

function closeDeleteAllData() {
    if (_deleteAllBusy) return;
    const dialog = document.getElementById('deleteAllDataDialog');
    if (dialog) dialog.hidden = true;
}

function onDeleteAllDataInput(value) {
    const ok = isDeleteAllConfirmWord(value);
    document.getElementById('deleteAllDataConfirm').disabled = !ok || _deleteAllBusy;
}

async function confirmDeleteAllData() {
    if (_deleteAllBusy) return;
    const input = document.getElementById('deleteAllDataInput');
    if (!isDeleteAllConfirmWord(input.value)) return;
    _deleteAllBusy = true;
    const button = document.getElementById('deleteAllDataConfirm');
    button.disabled = true;
    setCockpitValue('deleteAllDataError', '');
    try {
        const response = await fetch('/api/delete_all_data', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({confirm: 'DELETE'})
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) {
            // 409: yakalama suruyor / veri kilidi yok vb.; sunucu mesaji aynen gosterilir.
            throw new Error(data.error || 'Veriler silinemedi. Tekrar dene.');
        }
        // Yalniz kisisel yerel veriler; ayarlar ve anahtarlar kalir.
        try {
            whisperStorage.removeItem('userProfileNote');
            whisperStorage.removeItem(USER_PHRASES_KEY);
        } catch (_) { /* depolama kapaliysa sunucu silmesi yine gecerli */ }
        const note = document.getElementById('userProfileNote');
        if (note) note.value = '';
        _deleteAllBusy = false;
        closeDeleteAllData();
        if (typeof renderQuickPhrases === 'function') renderQuickPhrases();
        if (typeof loadSaidPhrases === 'function') loadSaidPhrases();
        if (typeof showAlert === 'function') showAlert('Verilerin silindi.', 'success');
    } catch (error) {
        setCockpitValue('deleteAllDataError', error.name === 'TypeError' ? 'Sunucuya ulaşılamadı. Tekrar dene.' : error.message, 'error');
        button.disabled = false;
    } finally {
        _deleteAllBusy = false;
    }
}
