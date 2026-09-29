// TTS 'Sesli dinle' sozlesmesi — bayat ses listesi, ust uste binme, dil esleme.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, 'templates', 'index.html'), 'utf8');

function sliceBetween(from, to) {
    const start = HTML.indexOf(from);
    const end = HTML.indexOf(to);
    if (start < 0 || end < 0 || end <= start) throw new Error(`slice not found: ${from} -> ${to}`);
    return HTML.slice(start, end);
}

const TTS_SOURCE = sliceBetween('// --- Sesli okuma', 'const GLOSSARY_KEY');

// Uygulamanin destekledigi dil kodlari (dil secicisindeki tum kodlar)
const APP_LANGS = ['tr', 'en', 'ja', 'zh', 'ar', 'es', 'fr', 'de', 'ru', 'ko', 'it', 'pt', 'el', 'sk', 'da', 'sv', 'ka', 'az', 'fi'];

function makeCtx(voices, opts = {}) {
    const spoken = [];
    const alerts = [];
    let cancelCount = 0;
    const speechSynthesis = {
        getVoices: () => voices,
        speak: (u) => spoken.push(u),
        cancel: () => { cancelCount += 1; },
        onvoiceschanged: null,
    };
    const ctx = {
        window: { speechSynthesis },
        speechSynthesis,
        SpeechSynthesisUtterance: function (text) { this.text = text; this.lang = null; this.voice = null; this.rate = null; },
        showAlert: (msg, type) => alerts.push({ msg, type }),
    };
    vm.createContext(ctx);
    vm.runInContext(TTS_SOURCE, ctx);
    return { ctx, spoken, alerts, get cancelCount() { return cancelCount; }, speechSynthesis };
}

// --- Bayat ses listesi: init'te bos, sonradan doluyor (voiceschanged YOK) ---
function test_stale_voice_list_refresh() {
    const jaVoice = { lang: 'ja-JP' };
    const h = makeCtx([]); // getVoices() baslangicta bos donuyor
    // Sonradan ses yuklenir ama onvoiceschanged hic ateşlenmez (Electron/OS tuhafligi)
    h.speechSynthesis.getVoices = () => [jaVoice];
    h.ctx.speakText('テスト', 'ja');
    if (h.spoken.length !== 1) throw new Error(`utterance bekleniyor, ${h.spoken.length} var`);
    if (h.spoken[0].voice !== jaVoice) {
        throw new Error('yeni yuklenen ses kullanilmadi — ttsVoices bayat kaldi');
    }
}

// --- Ust uste binme: her speakText once cancel() cagirir (son-tik kazanir) ---
function test_cancel_before_every_speak() {
    const h = makeCtx([{ lang: 'en-US' }]);
    h.ctx.speakText('one', 'en');
    h.ctx.speakText('two', 'en');
    if (h.cancelCount !== 2) throw new Error(`cancel ${h.cancelCount} kez cagrildi, 2 bekleniyor`);
    if (h.spoken.length !== 2 || h.spoken[1].text !== 'two') throw new Error('son utterance beklenmedik');
}

// --- Dil haritasi tum uygulama dillerini kapsar ---
function test_lang_map_covers_app_langs() {
    const h = makeCtx([]);
    const map = vm.runInContext('ttsLangMap', h.ctx);
    const missing = APP_LANGS.filter(l => !map[l]);
    if (missing.length) throw new Error(`haritada eksik: ${missing.join(',')}`);
}

// --- Eslesen ses yok: dil basina bir kez uyar, konusmayi atla ---
function test_missing_voice_warns_once() {
    const h = makeCtx([{ lang: 'en-US' }]);
    h.ctx.speakText('αβγ', 'el'); // el ses yok
    h.ctx.speakText('δεζ', 'el');
    if (h.spoken.length !== 0) throw new Error('eslesmeyen dilde konusuldu');
    const warns = h.alerts.filter(a => a.type === 'warning' && a.msg.includes('ses yok'));
    if (warns.length !== 1) throw new Error(`uyari ${warns.length} kez, 1 bekleniyor`);
}

// --- tr dilinde uyari yok (varsayilan ses kabul edilebilir) ---
function test_tr_never_warns() {
    const h = makeCtx([{ lang: 'en-US' }]); // tr ses yok ama tr icin uyari atilmaz
    h.ctx.speakText('merhaba', 'tr');
    if (h.alerts.length) throw new Error('tr dilinde uyari atildi');
}

// --- Bos ses listesi (getVoices henuz dolmadi): uyar etmeden tarayiciya birak ---
function test_empty_voice_list_defers_to_browser() {
    const h = makeCtx([]);
    h.ctx.speakText('hola', 'es');
    if (h.spoken.length !== 1) throw new Error('bos listede konusma atlandi');
    if (h.alerts.length) throw new Error('bos listede yanlis uyari atildi');
}

// --- Eslesen ses varsa utter.voice baglanir ---
function test_matched_voice_is_bound() {
    const v = { lang: 'en-US' };
    const h = makeCtx([v]);
    h.ctx.speakText('hi', 'en');
    if (h.spoken[0].voice !== v || h.spoken[0].lang !== 'en-US') throw new Error('ses baglanmadi');
}

// --- Rate araligi disi degerler klanır ---
function test_rate_clamped() {
    const h = makeCtx([]);
    h.ctx.speakText('x', 'en', 99);
    if (h.spoken[0].rate !== 1.2) throw new Error(`rate clamp yok: ${h.spoken[0].rate}`);
    h.ctx.speakText('y', 'en', 0);
    if (h.spoken[1].rate !== 0.5) throw new Error(`rate alt sinir: ${h.spoken[1].rate}`);
}

const tests = [
    test_stale_voice_list_refresh,
    test_cancel_before_every_speak,
    test_lang_map_covers_app_langs,
    test_missing_voice_warns_once,
    test_tr_never_warns,
    test_empty_voice_list_defers_to_browser,
    test_matched_voice_is_bound,
    test_rate_clamped,
];
let failed = 0;
for (const t of tests) {
    try { t(); console.log(`PASS ${t.name}`); }
    catch (e) { failed++; console.log(`FAIL ${t.name}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
