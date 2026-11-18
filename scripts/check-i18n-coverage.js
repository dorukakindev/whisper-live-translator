'use strict';

// i18n statik kapsama denetimi (W15).
//
// templates/*.html + static/*.js icindeki Turkce karakterli kullanici-string
// literal'lerini cikarip GERCEK ceviri hattindan gecirir (EN sozlugu +
// translatePattern + emoji-onek kurallari, static/i18n.js'in calisan kodu).
// Cikti siniflari:
//   covered  — translateString degistiriyor (sozluk veya desenle kapaniyor)
//   content  — urun icerigi (QUICK_PHRASES tr/t/o alanlari; bilincli cevrilmez)
//   log      — ': ' ile biten hata/log onekleri (console.* metinleri)
//   LEAK     — hicbir kuralin karsilamadigi aday: ya sozluge/desen eklenmeli
//              ya da scripts/i18n-allowlist.txt'e nedenle birlikte yazilmali.
//
// Kapi: allowlist disinda LEAK varsa cikis 1. Boylece YENI Turkce sizinti
// metinler eklenemez; bilinen bosluklar allowlist'te sayilmis durumda.
//
// Kullanim: node scripts/check-i18n-coverage.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const TR = /[çğıöşüÇĞİÖŞÜ]/;
const TEMPLATES = ['templates/index.html', 'templates/overlay.html'];
const STATIC_JS = fs.readdirSync(path.join(ROOT, 'static'))
    .filter(f => f.endsWith('.js') && !f.includes('socket.io.min'));
const ATTR_RE = /(?:placeholder|title|aria-label|alt|value)=["']([^"']+)["']/gi;
const LIT_RE = /`([^`]*)`|'([^'\n]{2,220})'|"([^"\n]{2,220})"/g;
const SCRIPT_RE = /<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/gi;

// --- i18n.js'i EN modunda yukle, gercek translateString'i al ---
function loadTranslator() {
    const store = {whisperUiLanguage: 'en'};
    const noop = () => {};
    const ctx = {
        window: {
            whisperStorage: {getItem: k => store[k] ?? null, setItem: noop, removeItem: noop},
            addEventListener: noop,
            dispatchEvent: noop,
        },
        document: {
            documentElement: {dataset: {}, lang: ''},
            addEventListener: noop,
            dispatchEvent: noop,
            title: '',
            createTreeWalker() { return {nextNode() { return null; }}; },
            body: {},
        },
        MutationObserver: class { observe() {} },
        NodeFilter: {SHOW_ELEMENT: 4, SHOW_TEXT: 128},
        Node: {TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9},
        CustomEvent: class { constructor(t, o) { this.type = t; Object.assign(this, o); } },
        console,
    };
    ctx.window.localStorage = ctx.window.whisperStorage;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'static', 'i18n.js'), 'utf8'), ctx);
    return ctx.window.whisperI18n.t;
}

// --- quick-phrases veri seti: kalip {tr,t,o} urun icerigidir ---
function loadPhraseValues() {
    const src = fs.readFileSync(path.join(ROOT, 'static', 'quick-phrases.js'), 'utf8');
    const m = src.match(/const QUICK_PHRASES = (\{[\s\S]*?\n\});/);
    const data = vm.runInContext('(' + m[1] + ')', vm.createContext({}));
    const values = new Set();
    for (const arr of Object.values(data)) {
        for (const p of arr) { values.add(p.tr); values.add(p.t); values.add(p.o); }
    }
    return values;
}

function stripComments(src) {
    // Blok yorumlari, sonra tam-satir // yorumlari (girinti dahil).
    // Satir-ici 'https://' iceren literal'ler korunur cunku yalniz satir
    // BASLANGICLI //'ler silinir.
    return src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*\/\/[^\n]*$/gm, '');
}

// '${expr}' sablon parcalarini '1' yap: desen eslesmesi deterministik kalir
// ('${n} kayit' -> '1 kayit' -> /^(\d+) kayıt$/ desenini test eder).
const norm = s => s.replace(/\$\{[^}]*\}/g, '1');

const isLogPrefix = s => /(hatası|hatasi|hata|uyarı|warn):\s*$/i.test(s.trim());
// Literal degil JS kodu parcasi (inline handler'dan kalan): UI metni degil.
const isCodeFragment = s => /\b(function|const|let|var|return|innerHTML|getElementById)\b/.test(s);

// --- backend (buyedektir.py) 'error'/'message' degerleri ---
// Socket emit/jsonify ile UI'a akan Turkce mesajlar da EN'de cevrilmeli.
// Anahtar sonrasi ilk ',', '}' veya ')' ayracina kadarki literal'ler alinir;
// boylece ('A' if x else 'B') kosullu mesajlarinin iki dali da yakalanir.
// Degisken degerler ('error': err_msg gibi) literal degildir, atlanir.
function collectBackendCandidates() {
    const src = stripComments(fs.readFileSync(path.join(ROOT, 'buyedektir.py'), 'utf8'));
    const keyRe = /['"](?:error|message)['"]\s*:\s*|\[\s*['"](?:error|message)['"]\s*\]\s*=\s*/g;
    const candidates = new Set();
    for (const m of src.matchAll(keyRe)) {
        let i = m.index + m[0].length;
        const end = Math.min(i + 800, src.length);
        let depth = 0;
        while (i < end) {
            const ch = src[i];
            // Parantez disinda satir sonu / virgul / kapama: deger bitti.
            // ('A' if x else 'B') kosullu mesaji icin parantez icinde
            // satir atlama serbest; iki dal da okunur.
            if (depth === 0 && (ch === ',' || ch === '}' || ch === '\n')) break;
            if (ch === ')') { if (depth === 0) break; depth--; }
            else if (ch === '(') depth++;
            else if (ch === "'" || ch === '"') {
                const close = src.indexOf(ch, i + 1);
                if (close < 0 || close > end) break;
                const val = src.slice(i + 1, close);
                if (val.trim().length > 1) candidates.add(val);
                i = close + 1;
                continue;
            }
            i++;
        }
    }
    return candidates;
}

function collectCandidates(phraseVals) {
    const candidates = new Set();
    // HTML parcali literal'ler: etiketleri ayirip gorunen metin parcalarini
    // tek tek aday yap (innerHTML markup'i DOM'da metin dugumu olur).
    const add = s => {
        for (const piece of s.split(/<[^>]*>/)) {
            const txt = piece.replace(/\s+/g, ' ').trim();
            if (txt.length > 1 && TR.test(txt)) candidates.add(txt);
        }
    };
    for (const f of STATIC_JS) {
        scanLiteral(fs.readFileSync(path.join(ROOT, 'static', f), 'utf8'), add);
    }
    for (const rel of TEMPLATES) {
        const html = fs.readFileSync(path.join(ROOT, rel), 'utf8');
        for (const m of html.matchAll(SCRIPT_RE)) scanLiteral(m[1], add);
        for (const m of html.matchAll(ATTR_RE)) add(m[1]);
        // Govde metin dugumleri: script/style temizlendikten sonra >text<
        const noScript = html
            .replace(/<script[\s\S]*?<\/script>/gi, '')
            .replace(/<style[\s\S]*?<\/style>/gi, '');
        for (const m of noScript.matchAll(/>([^<>{}]+)</g)) {
            const txt = m[1].replace(/\s+/g, ' ').trim();
            if (txt.length > 1) add(txt);
        }
    }
    return [...candidates].filter(s => !phraseVals.has(s));
}

// Python f-string {expr} yer tutuculari desen eslesmesinde 'x' olur
// ('{field} gerekli' -> 'x gerekli' -> /^([A-Za-z_]+) gerekli$/).
const normPy = s => norm(s).replace(/\{[^}]*\}/g, 'x');
function scanLiteral(src, add) {
    const clean = stripComments(src);
    for (const m of clean.matchAll(LIT_RE)) add(m[1] || m[2] || m[3]);
}

function loadAllowlist() {
    const file = path.join(ROOT, 'scripts', 'i18n-allowlist.txt');
    if (!fs.existsSync(file)) return new Map();
    const map = new Map();
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const t = line.trim();
        if (!t || t.startsWith('#')) continue;
        // '=>' ayraci: aday metinler '|' icerebildigi icin '|' kullanilmaz.
        const idx = t.indexOf('=>');
        if (idx < 0) continue;
        map.set(t.slice(0, idx).trim(), t.slice(idx + 2).trim());
    }
    return map;
}

function main() {
    const t = loadTranslator();
    const phraseVals = loadPhraseValues();
    const allowlist = loadAllowlist();
    const candidates = collectCandidates(phraseVals).map(s => ({s, py: false}));
    for (const s of collectBackendCandidates()) candidates.push({s, py: true});
    const covered = [], logs = [], leaks = [], known = [];
    for (const {s, py} of candidates) {
        const probe = py ? normPy(s) : norm(s);
        // ${...}/{...} icinde kalan Turkce, ayri literal olarak taranir; norm
        // sonrasi Turkce karakter kalmadiysa gorunur metin Ingilizce'dir
        // (or. 'Model · ${name}' -> 'Model · 1').
        // Backend adaylari bu kestirmeyi atlar: 'Gecersiz AI saglayicisi' gibi
        // ASCII'ye kacirilmis Turkce'yi 'Ingilizce' saymamak icin cevirmenin
        // degistirdigini gormek sart.
        if (!py && !TR.test(probe)) { covered.push(s); continue; }
        // Kismi ceviri kapsamaz: sonuc hala Turkce iceriyorsa EN modda
        // gorunur metin Turkce kalir; 'cevrildi' saymak leak'i maskeler.
        const tr = t(probe);
        if (tr !== probe && !TR.test(tr)) { covered.push(s); continue; }
        if (isCodeFragment(s)) { logs.push(s); continue; }
        if (isLogPrefix(s)) { logs.push(s); continue; }
        if (allowlist.has(s)) { known.push(s); continue; }
        leaks.push(s);
    }
    console.log(`i18n kapsama: ${candidates.length} aday — covered ${covered.length}, log-onek ${logs.length}, allowlist ${known.length}, LEAK ${leaks.length}`);
    if (leaks.length) {
        console.error('LEAK (EN modda Turkce gorunur) — sozluge/desen ekle ya da i18n-allowlist.txt\'ye nedenle yaz:');
        for (const s of leaks.sort()) console.error('  ' + s.slice(0, 120));
        process.exit(1);
    }
    console.log('I18N KAPSAMA KONTROLU GECTI');
}

main();
