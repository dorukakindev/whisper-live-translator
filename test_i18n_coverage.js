// i18n kapsam kapisi — sablonlar ve static/*.js icindeki sabit Turkce arayuz
// metinlerini kaynaktan cikarip EN sozlugunde (tam eslesme + desenler + emoji
// oneki) arar. test_i18n_leak.js yalniz i18n.js'i okudugu icin yeni eklenen
// dugme/etiket/uyari metinlerinin sozluge girmedigini goremiyordu (F6).
//
// Sezgi bilincli olarak dar tutulur (yanlis pozitifle bogulmasin):
//  - Aday: Turkce harf (çğıöşü...) iceren ya da TR_WORDS'ten kelime tasiyan,
//    kod/secici/kimlik gibi gorunmeyen metin. Turkce harfsiz ve listede
//    olmayan kelimelerden olusan metinler (or. 'Beklet') KACABILIR.
//  - HTML: <script>/<style>/yorum disindaki etiket arasi metin ile i18n'in
//    cevirdigi title/aria-label/placeholder ozellikleri.
//  - JS: string/sablon literalleri; literal HTML iceriyorsa ayni HTML kurallari.
//    `${...}` yerine '3' konup denenir; olmuyorsa SAMPLES'taki gercekci ornek.
//  - Haric: yorumlar, console.* satirlari, {tr,t,o} veri alanlari (hizli
//    kalip tablosu), data-i18n-ignore alanlari, ALLOWLIST.
//  - Ceviri sonrasi Turkce harf kalirsa (yarim desen) de hata sayilir.
// Kapsam disi (yalniz UYARI): confirm()/alert() gibi DOM'a girmeyen metinler;
// sozlukte olsalar bile kaynakta uiText(...) ile sarilmadikca cevrilmezler.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = __dirname;
const SENT = '\u0001';
const TR_LETTERS = /[çğıöşüÇĞİÖŞÜ]/;

// Tarama disi: ceviri katmaninin kendisi ve ucuncu taraf paket.
const SKIP_FILES = new Set(['i18n.js', 'socket.io.min.js']);

// Literalin hemen onundeki bu anahtarlar urun icerigi/veri tasir
// (hizli kalip cumlesi, yerel yazim, okunus) — arayuz metni degildir.
const DATA_KEY_BEFORE = /(?:^|[{,\s])["']?(?:tr|t|o)["']?\s*:\s*$/;

// Bilincli istisnalar (tam metin, `${...}` yerine '{}'): arayuz metni olmayan
// ya da bilerek Turkce kalan metinler.
const ALLOWLIST = new Map([
    ['tekrar eder misin', 'index.html: "anlamadım" algılama anahtar kelimesi (veri)'],
    ['tekrar eder misiniz', 'index.html: "anlamadım" algılama anahtar kelimesi (veri)'],
    ['anlamadim', 'index.html: "anlamadım" algılama anahtar kelimesi (veri)'],
    ['Tekrar eder misin?', 'overlay.html: hızlı kalıp tablosunda tr alanıyla arama anahtarı (veri)'],
    ['WHISPER TRANSKRIPSIYON + ÇEVİRİ KAYITLARI', 'index.html: dışa aktarılan TXT dosyasının başlığı (dosya içeriği)'],
    ['OpenAI | OpenAI | open ey ay | en 渋谷 | Şibuya | şibuya | ja', 'index.html: sözlük biçim örneği; terimler veri'],
    // Asagidakiler '+' ile birlestirilen parcalardir; tamami SAMPLES ile denenir.
    [', {} zor ünsüz kümesi', 'reading-mode.js: okuma zorluğu ayrıntısının parçası (SAMPLES: "{} hece, {} kelime")'],
    ['· AI ilk seçenek {}', 'index.html: gecikme rozeti title parçası (SAMPLES: "Gecikme ...")'],
    ['· AI toplam {}', 'index.html: gecikme rozeti title parçası (SAMPLES: "Gecikme ...")'],
    ['(≈{} dk sonra yeniden denenecek)', 'index.html: gecikme rozeti title parçası (SAMPLES: "Gecikme ...")'],
    ['{} geçersiz kayıt atlandı', 'quick-phrases.js: içe aktarma özetinin parçası (SAMPLES: "{} kalıp içe aktarıldı.")'],
    ['{} kalıp dil başına {} sınırı nedeniyle eklenmedi', 'quick-phrases.js: içe aktarma özetinin parçası (SAMPLES: "{} kalıp içe aktarıldı.")'],
    ['; ≈{} sn sonra yeniden denenecek.', 'live-notices.js: hız sınırı uyarısının parçası (SAMPLES: "{} kısa süreliğine hız sınırında")'],
    ['; biraz sonra yeniden denenecek.', 'live-notices.js: hız sınırı uyarısının parçası (SAMPLES: "{} kısa süreliğine hız sınırında")'],
    ['Halüsinasyon filtresi ·', 'live-notices.js: süzülen sayacı title parçası (SAMPLES: "Süzülen: {}")'],
    ['aeıioöuüâîû', 'reading-mode.js: hece sayımı için ünlü kümesi (veri)']
]);

// '3' ile denenemeyen degiskenli metinler ve '+' ile kurulan tam metinler:
// gercekci ornek(ler) tamamen cevrilmeli. Anahtar: kaynaktaki metin,
// `${...}` yerine '{}'. Anahtar kaynakta artik yoksa UYARI verilir.
const SAMPLES = new Map([
    ['{} Cevap seçenekleri (tıkla → okunuş, ya da 1-{} tuşları)', [
        '🇯🇵 Japonca Cevap seçenekleri (tıkla → okunuş, ya da 1-4 tuşları)',
        '🇯🇵 Japonca (otomatik) Cevap seçenekleri (tıkla → okunuş, ya da 1-4 tuşları)']],
    ['{} Cevap seçenekleri (tıklayarak kopyalayabilirsin, ya da 1-{} tuşları)', [
        '🇪🇸 İspanyolca Cevap seçenekleri (tıklayarak kopyalayabilirsin, ya da 1-4 tuşları)']],
    ['{} (otomatik)', ['🇩🇪 Almanca (otomatik)']],
    ['Okuma zorluğu: {} ({})', [
        'Okuma zorluğu: Kolay (3 hece, 2 kelime)',
        'Okuma zorluğu: Zor (14 hece, 4 kelime, 2 zor ünsüz kümesi)']],
    ['{} hece, {} kelime', ['3 hece, 2 kelime', '14 hece, 4 kelime, 2 zor ünsüz kümesi']],
    ['{} sn', ['1.2 sn']],
    ['ASR {} · AI ilk {}', ['ASR 1.2 sn/2.0 sn · AI ilk 850 ms/1.4 sn']],
    ['Gecikme p50/p95 · Transkripsiyon {}', [
        'Gecikme p50/p95 · Transkripsiyon 850 ms/1.2 sn · AI ilk seçenek 900 ms/1.1 sn · AI toplam 2.0 sn/3.1 sn\nAkış: açık',
        'Gecikme p50/p95 · Transkripsiyon 850 ms/1.2 sn · AI toplam 2.0 sn/3.1 sn\nAkış: kapalı (≈2 dk sonra yeniden denenecek)']],
    ['{} kalıp içe aktarıldı.', [
        '5 kalıp içe aktarıldı.',
        '5 kalıp içe aktarıldı. 2 geçersiz kayıt atlandı; 1 kalıp dil başına 50 sınırı nedeniyle eklenmedi.']],
    ['Hata: {}', ['Hata: Bilinmeyen sunucu hatası', 'Hata: Failed to fetch']],
    ['🎙️ Benim Sesim (TR → {})', ['🎙️ Benim Sesim (TR → ja)']],
    ['{} kalıbını kaldır', ['Merhaba kalıbını kaldır']],
    ['{} cümlesini unut', ['Danke cümlesini unut']],
    ['API hatası:', ['API hatası: Bilinmeyen hata']],
    ['hata', ['Dil değiştirilemedi: hata']],
    ['💬 Cevap tonu kaydedildi:', ['Cevap tonu kaydedildi: Samimi']],
    ['Cevap', ['Cevap 2']],
    ['Orta', ['◆ Orta · p95 1234 ms']],
    ['Ses geliyor', ['Ses geliyor · -23 dBFS']],
    ['AI: {} çağrı · {} ücretsiz', [
        'AI: 3 çağrı · 1 ücretsiz',
        'AI: 3 çağrı · 1 ücretsiz. Ücretli AI çağrısı: 3 · Önbellek: 1 · Tekrar kullanım: 0. Token: giriş ≈1.234 · çıkış ≈56 (tahmini). Sayaçlar yeni yakalama oturumunda sıfırlanır.']],
    ['Ücretli AI çağrısı: {} · Önbellek: {} · Tekrar kullanım: {}', [
        'Ücretli AI çağrısı: 3 · Önbellek: 1 · Tekrar kullanım: 0\nToken: giriş 1.234 · çıkış 56 (tahmini)\nSayaçlar yeni yakalama oturumunda sıfırlanır.']],
    ['Token: giriş {} · çıkış {}', ['Token: giriş 1.234 · çıkış 56']],
    ['Süzülen: {}', ['Süzülen: 3', 'Halüsinasyon filtresi · repeat: 2 · short: 1', 'Süzülen: 3. Halüsinasyon filtresi · repeat: 2']],
    ['süzüldü: {}', ['süzüldü: thanks for watching']],
    ['Süzülen metni geri al: {}', ['Süzülen metni geri al: thanks for watching']],
    ['Süzülen metin geri alınamadı: {}', ['Süzülen metin geri alınamadı: Geri alınamadı']],
    ['Tıkla: geri al ({})', ['Tıkla: geri al (repeat)']],
    ['{} kotası doldu; çeviriler kota yenilenene ya da servis değişene kadar gelmeyecek.', [
        'DeepL kotası doldu; çeviriler kota yenilenene ya da servis değişene kadar gelmeyecek.',
        'Çeviri servisi kotası doldu; çeviriler kota yenilenene ya da servis değişene kadar gelmeyecek.']],
    ["{} anahtarı geçersiz; Ayarlar → Çeviri Servisi'nden anahtarı kontrol et.", [
        "DeepL anahtarı geçersiz; Ayarlar → Çeviri Servisi'nden anahtarı kontrol et."]],
    ['{} kısa süreliğine hız sınırında', [
        'DeepL kısa süreliğine hız sınırında; ≈5 sn sonra yeniden denenecek.',
        'DeepL kısa süreliğine hız sınırında; biraz sonra yeniden denenecek.']],
    ['Kalan kota: {} / {} karakter (%{})', ['Kalan kota: 123.456 / 500.000 karakter (%25)']],
    ['Giriş dilini {} olarak kilitle (daha hızlı ve isabetli)', ['Giriş dilini 🇯🇵 Japonca olarak kilitle (daha hızlı ve isabetli)']],
    ['{} seçenek hazır', ['3 seçenek hazır', '3 seçenek hazır · Ctrl+Shift+1–3']]
]);

// Turkce harf tasimayan ama Turkce olan sik arayuz kelimeleri (kucuk harf).
// Ingilizcede de gecen kisa kelimeler (not, var, ana, tam, mod) bilincli yok.
const TR_WORDS = new Set([
    'prova', 'kolay', 'orta', 'zor', 'grup', 'kapat', 'kaydet', 'sil', 'temizle',
    'ekle', 'kelime', 'hece', 'tamam', 'evet', 'dinle', 'kopyala', 'gizle',
    'yenile', 'sesli', 'metin', 'cevap', 'vurgu', 'hata', 'bekle', 'dene',
    'tekrar', 'kimlik', 'benim', 'ayar', 'hizli', 'yavas', 'sonra', 'once',
    'kapali', 'acik', 'ilk', 'toplam', 'gecikme', 'transkripsiyon', 'yeni',
    'dil', 'ses', 'sesi', 'kayit', 'baslat', 'durdur', 'devam', 'sonraki',
    'onceki', 'hazir', 'bekleniyor', 'yukleniyor', 'ceviri', 'okunus', 'kalip',
    'kalibi', 'grubu', 'seviye', 'modu', 'ile', 'veya', 've', 'bir', 'bu',
    'yok', 'icin', 'daha', 'basit', 'anlamadim', 'otomatik', 'oyun', 'kilidi',
    'pencere', 'penceresi', 'kart', 'karti', 'sesim', 'taraf', 'notu', 'adim',
    'bekleme', 'saniye', 'dk', 'sn', 'unut', 'cihazi', 'bulunamadi', 'kalan',
    'kota', 'karakter', 'kilitle', 'geri', 'restoran', 'otel', 'doktor',
    'yolculuk', 'ortam'
]);

const displayKey = text => text.replace(new RegExp(SENT, 'g'), '{}');

function loadTranslator() {
    const src = fs.readFileSync(path.join(ROOT, 'static', 'i18n.js'), 'utf8');
    const store = { whisperUiLanguage: 'en' };
    const storageStub = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); }
    };
    const docEl = { dataset: {}, childNodes: [] };
    const ctx = {
        window: { whisperStorage: storageStub, localStorage: storageStub, addEventListener() {} },
        document: {
            title: '', documentElement: docEl, body: null,
            createTreeWalker: () => ({ nextNode: () => null }),
            addEventListener() {}, dispatchEvent() {}, getElementById: () => null
        },
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
        NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
        CustomEvent: class {},
        MutationObserver: class { observe() {} }
    };
    vm.createContext(ctx);
    vm.runInContext(src, ctx);
    const i18n = ctx.window.whisperI18n;
    if (i18n.getLanguage() !== 'en') throw new Error('i18n EN modunda yuklenmedi');
    return value => i18n.t(value);
}

function lineIndex(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
    return offset => {
        let lo = 0, hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
        }
        return lo + 1;
    };
}

function unescapeJs(raw) {
    return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (m, e) => {
        if (e[0] === 'u' && e[1] === '{') return String.fromCodePoint(parseInt(e.slice(2, -1), 16));
        if (e[0] === 'u' && e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
        if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
        return { n: '\n', t: '\t', r: '\r', '\n': '', '\r': '' }[e] ?? e;
    });
}

// --- Basit JS tarayici: yorum, string, sablon ve regex literallerini ayirir ---
function skipString(src, i) {
    const q = src[i];
    let j = i + 1;
    while (j < src.length && src[j] !== q) {
        if (src[j] === '\\') j++;
        else if (src[j] === '\n') break;
        j++;
    }
    return j;
}

function skipRegex(src, i) {
    let j = i + 1, inClass = false;
    while (j < src.length && src[j] !== '\n') {
        const c = src[j];
        if (c === '\\') j++;
        else if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) break;
        j++;
    }
    j++;
    while (/[a-z]/i.test(src[j] || '')) j++;
    return j - 1;
}

function regexAllowed(prev) {
    return prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev);
}

function scanJs(src, base, out) {
    let i = 0, prev = '';
    while (i < src.length) {
        const c = src[i];
        if (c === '/' && src[i + 1] === '/') {
            while (i < src.length && src[i] !== '\n') i++;
            continue;
        }
        if (c === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            i = end < 0 ? src.length : end + 2;
            continue;
        }
        if (c === '"' || c === "'") {
            const end = skipString(src, i);
            out.push({ value: unescapeJs(src.slice(i + 1, end)), start: base + i });
            i = end + 1; prev = 'a';
            continue;
        }
        if (c === '`') {
            i = readTemplate(src, i, base, out) + 1; prev = 'a';
            continue;
        }
        if (c === '/' && regexAllowed(prev)) {
            i = skipRegex(src, i) + 1; prev = 'a';
            continue;
        }
        if (!/\s/.test(c)) prev = /[\w$)\]]/.test(c) ? 'a' : c;
        i++;
    }
}

// Sablon literali: `${...}` ifadelerini SENT ile degistirir, ifade icindeki
// literalleri de ayrica tarar. Donus: kapanan backtick'in indeksi.
function readTemplate(src, i, base, out) {
    let j = i + 1, value = '';
    while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { value += unescapeJs(src.slice(j, j + 2)); j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '{') {
            const end = matchBrace(src, j + 2);
            if (out) scanJs(src.slice(j + 2, end), base + j + 2, out);
            value += SENT;
            j = end + 1;
            continue;
        }
        value += src[j++];
    }
    if (out) out.push({ value, start: base + i, template: true });
    return j;
}

function matchBrace(src, i) {
    let depth = 0;
    while (i < src.length) {
        const c = src[i];
        if (c === '"' || c === "'") { i = skipString(src, i) + 1; continue; }
        if (c === '`') { i = readTemplate(src, i, 0, null) + 1; continue; }
        if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
        if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
        if (c === '{') depth++;
        else if (c === '}') { if (depth === 0) return i; depth--; }
        i++;
    }
    return i;
}

// --- HTML parcalari: etiket arasi metin + cevrilen ozellikler ---
const ATTR_RE = /\s(title|aria-label|placeholder)\s*=\s*("([^"]*)"|'([^']*)')/g;

function decodeEntities(text) {
    return text.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)));
}

function htmlSegments(html) {
    const segments = [];
    const tagRe = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>/g;
    let last = 0, match, ignoreDepth = 0;
    const stack = [];
    const pushText = (text, offset) => {
        if (!ignoreDepth) segments.push({ text: decodeEntities(text), offset, kind: 'text' });
    };
    while ((match = tagRe.exec(html))) {
        pushText(html.slice(last, match.index), last);
        last = tagRe.lastIndex;
        const tag = match[0];
        if (tag.startsWith('<!--')) continue;
        const name = (tag.match(/^<\/?([a-zA-Z0-9-]+)/) || [])[1]?.toLowerCase();
        const closing = tag.startsWith('</');
        const voidTag = /\/>$/.test(tag) || ['input', 'br', 'img', 'meta', 'link', 'hr', 'source'].includes(name);
        if (closing) {
            const top = stack.lastIndexOf(name);
            if (top >= 0) {
                for (const item of stack.splice(top)) if (item && item.ignore) ignoreDepth--;
            }
            continue;
        }
        const ignore = /\sdata-i18n-ignore\b/.test(tag);
        if (!ignore && !ignoreDepth) {
            let attr;
            ATTR_RE.lastIndex = 0;
            while ((attr = ATTR_RE.exec(tag))) {
                segments.push({
                    text: decodeEntities(attr[3] ?? attr[4]),
                    offset: match.index + attr.index, kind: attr[1]
                });
            }
        }
        if (!voidTag) {
            stack.push(name);
            if (ignore) { ignoreDepth++; stack[stack.length - 1] = { name, ignore: true }; }
        } else if (ignore) {
            // tek etiket: icerigi yok
        }
    }
    pushText(html.slice(last), last);
    return segments;
}

function looksTurkish(text) {
    if (/[çğıöşüÇĞİÖŞÜ]/.test(text)) return true;
    // ASCII metinde kod/kimlik gorunumlu olanlar (sinif, secici, yol) elenir.
    if (/[_#\[\]={}<>]/.test(text) || (!/\s/.test(text.trim()) && /[./:-]/.test(text))) return false;
    return text.toLowerCase().split(/[^a-z]+/).some(word => TR_WORDS.has(word));
}

// Turkce arayuz metni adayi mi? Adaysa kirpilmis metni dondurur.
function candidate(text) {
    const trimmed = text.replace(/\s+/g, ' ').trim();
    if (!trimmed || !/\p{L}/u.test(trimmed.replace(new RegExp(SENT, 'g'), ''))) return null;
    if (trimmed.includes('{{') || /^\{%/.test(trimmed)) return null;
    return looksTurkish(trimmed.replace(new RegExp(SENT, 'g'), ' 3 ')) ? trimmed : null;
}

// Ornegin tamamen cevrildigini denetler: degismeli ve Turkce harf kalmamali.
function fullyTranslated(sample, t) {
    const out = t(sample);
    return out !== sample && !TR_LETTERS.test(out);
}

// Aday metin icin denenecek ornekler: SAMPLES'ta varsa onlar, yoksa
// `${...}` yerine '3' konmus metin.
function samplesFor(text) {
    const key = displayKey(text);
    if (SAMPLES.has(key)) return SAMPLES.get(key);
    return [text.replace(new RegExp(SENT, 'g'), '3')];
}

function collectFromHtml(html, base, push) {
    for (const seg of htmlSegments(html)) push(seg.text, base + seg.offset, seg.kind);
}

function collectFromJs(code, base, src, push) {
    const literals = [];
    scanJs(code, base, literals);
    for (const lit of literals) {
        const lineStart = src.lastIndexOf('\n', lit.start) + 1;
        const before = src.slice(lineStart, lit.start);
        if (/console\.(log|warn|error|info|debug)\s*\(/.test(before)) continue;
        if (DATA_KEY_BEFORE.test(before)) continue;
        // confirm()/alert()/prompt() metni DOM'a girmez; sozluk yetmez, uiText gerekir.
        if (/\b(confirm|alert|prompt)\s*\(\s*$/.test(before) && !/uiText\s*\(\s*$/.test(before)) {
            push(lit.value, lit.start, 'dialog');
            continue;
        }
        // querySelector/addEventListener vb. kod argumanlari cevrilmez.
        if (/(querySelector(All)?|getElementById|addEventListener|classList\.\w+|getAttribute|setAttribute|dataset)\s*\(\s*$/.test(before)) continue;
        if (/<[a-zA-Z!/]/.test(lit.value) && /[>]/.test(lit.value)) {
            for (const seg of htmlSegments(lit.value)) push(seg.text, lit.start, seg.kind);
        } else {
            push(lit.value, lit.start, lit.template ? 'template' : 'string');
        }
    }
}

function sourceFiles() {
    const files = ['templates/index.html', 'templates/overlay.html'];
    for (const name of fs.readdirSync(path.join(ROOT, 'static')).sort()) {
        if (name.endsWith('.js') && !SKIP_FILES.has(name)) files.push(`static/${name}`);
    }
    return files;
}

function scan() {
    const t = loadTranslator();
    const missing = [];
    const dialogs = [];
    const seenKeys = new Set();
    let total = 0;
    for (const rel of sourceFiles()) {
        const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        const lineOf = lineIndex(src);
        const push = (text, offset, kind) => {
            const trimmed = candidate(text);
            if (!trimmed) return;
            total++;
            const key = displayKey(trimmed);
            seenKeys.add(key);
            const where = { file: rel, line: lineOf(offset), kind, text: key };
            if (kind === 'dialog') dialogs.push(where);
            if (ALLOWLIST.has(key)) return;
            const failedSamples = samplesFor(trimmed).filter(sample => !fullyTranslated(sample, t));
            if (failedSamples.length) {
                missing.push({ ...where, dynamic: trimmed.includes(SENT) || SAMPLES.has(key), samples: failedSamples });
            }
        };
        if (rel.endsWith('.html')) {
            // <script> bloklari JS olarak, <style> atlanir, kalan HTML olarak taranir.
            let html = '';
            const blockRe = /<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/gi;
            let last = 0, m;
            while ((m = blockRe.exec(src))) {
                html += src.slice(last, m.index) + ' '.repeat(m[0].length).replace(/ /g, (s, i) => (m[0][i] === '\n' ? '\n' : ' '));
                if (m[1].toLowerCase() === 'script' && !/\ssrc=/.test(m[0].slice(0, m[0].indexOf('>')))) {
                    const codeStart = m.index + m[0].indexOf('>') + 1;
                    collectFromJs(m[2], codeStart, src, push);
                }
                last = blockRe.lastIndex;
            }
            html += src.slice(last);
            collectFromHtml(html, 0, push);
        } else {
            collectFromJs(src, 0, src, push);
        }
    }
    const stale = [...ALLOWLIST.keys(), ...SAMPLES.keys()].filter(key => !seenKeys.has(key));
    return { missing, dialogs, total, stale };
}

// Tarayicinin kendisi bozulursa (aday bulamazsa) test sessizce gecmesin.
function selfCheck() {
    const literals = [];
    scanJs("// 'Yorum'\nconst a = 'Kapat', b = /'x'/g; el.title = `${n} seçenek hazır`;", 0, literals);
    const values = literals.map(item => displayKey(item.value));
    if (values.includes('Yorum') || values.includes('x')) throw new Error(`yorum/regex literal sanildi: ${values}`);
    if (!values.includes('Kapat') || !values.includes('{} seçenek hazır')) throw new Error(`literal kacti: ${values}`);
    const segments = htmlSegments('<b title="Kartı kapat">Prova</b><i data-i18n-ignore>Gizli</i>').map(s => s.text);
    if (!segments.includes('Kartı kapat') || !segments.includes('Prova') || segments.includes('Gizli')) {
        throw new Error(`HTML parcalari yanlis: ${segments}`);
    }
    if (candidate('reading-mode-toggle') || candidate('#otherPartyLang') || !candidate('Tek grup')) {
        throw new Error('aday sezgisi bozuk');
    }
}

module.exports = { scan, htmlSegments, scanJs, candidate, loadTranslator };

if (require.main === module) {
    let failed = 0;
    try { selfCheck(); console.log('PASS tarayici oz-denetimi'); }
    catch (error) { failed++; console.log(`FAIL tarayici oz-denetimi: ${error.message}`); }
    const { missing, dialogs, total, stale } = scan();
    if (total < 500) {
        failed++;
        console.log(`FAIL tarayici cok az aday buldu (${total}); cikarma bozulmus olabilir`);
    }
    for (const item of missing) {
        failed++;
        const label = item.dynamic ? 'DESEN' : 'EKSIK';
        const extra = item.samples.length && item.samples[0] !== item.text ? ` ornek: ${JSON.stringify(item.samples[0])}` : '';
        console.log(`FAIL ${label} ${item.file}:${item.line} [${item.kind}] ${JSON.stringify(item.text)}${extra}`);
    }
    for (const item of dialogs) {
        console.log(`UYARI ${item.file}:${item.line} confirm/alert metni DOM'a girmez; kaynakta uiText(...) ile sarilmali: ${JSON.stringify(item.text)}`);
    }
    for (const key of stale) console.log(`UYARI ALLOWLIST/SAMPLES anahtari kaynakta artik yok: ${JSON.stringify(key)}`);
    if (!failed) console.log(`PASS i18n kapsami: ${total} Turkce arayuz metni adayi sozlukte/izin listesinde`);
    process.exit(failed ? 1 : 0);
}
