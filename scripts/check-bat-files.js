'use strict';
// .bat saglik denetimi (W4): Windows cmd.exe yorumlayicisi icin
//  - CRLF satir sonlari (LF-only bloklar cmd'de kirilgan: if/for parentezleri)
//  - UTF-8 BOM olmamali (BOM'lu dosyada ilk satir '@echo off' @ ile baslamaz)
//  - dengeli parantez bloklari
//  - UTF-8 (ASCII disi) icerik varsa 'chcp 65001' gerekli (echo mojibake olur)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');

const bats = [];
(function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        const st = fs.statSync(p);
        if (st.isDirectory()) {
            if (['node_modules', 'dist', '.git', '.venv', 'venv', 'artifacts',
                 '.pytest_cache', '__pycache__', '.claude', '.codex'].includes(name)) continue;
            walk(p);
        } else if (/\.bat$/i.test(name)) {
            bats.push(p);
        }
    }
})(root);

let problems = 0;
for (const p of bats) {
    const rel = path.relative(root, p);
    const buf = fs.readFileSync(p);
    const text = buf.toString('utf8');
    const hasBom = buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
    if (hasBom) { console.error(`BASARISIZ: ${rel} — UTF-8 BOM var (ilk satir @echo off ile baslamaz)`); problems++; }
    const lines = text.split(/\r?\n/);
    // Tum satir sonlari CRLF olmali: tek bir 'cirpilmis' LF bile cmd'nin
    // etiket/gotosunu bozabilir; karisik sonlar kapidan gecmemeli.
    const bareLf = (text.match(/(?<!\r)\n/g) || []).length;
    if (bareLf > 0) {
        console.error(`BASARISIZ: ${rel} — ${bareLf} satir bare-LF ile bitiyor (CRLF zorunlu)`);
        problems++;
    }
    let depth = 0;
    for (const line of lines) {
        const trimmed = line.replace(/^\s*rem\b.*/i, '').replace(/^\s*::.*$/, '');
        for (const ch of trimmed) {
            if (ch === '(') depth++;
            if (ch === ')') depth--;
            if (depth < 0) { console.error(`BASARISIZ: ${rel} — dengesiz ')' : ${line.trim()}`); problems++; depth = 0; }
        }
    }
    if (depth !== 0) { console.error(`BASARISIZ: ${rel} — parantez dengesiz (depth=${depth})`); problems++; }
    const nonAscii = /[^\x00-\x7F]/.test(text);
    if (nonAscii && !/chcp\s+65001/i.test(text)) {
        console.error(`BASARISIZ: ${rel} — ASCII disi icerik var ama 'chcp 65001' yok (echo mojibake)`);
        problems++;
    }
}
if (problems === 0) {
    console.log(`BAT KONTROLU GECTI: ${bats.length} dosya (${bats.map(p => path.relative(root, p)).join(', ')})`);
    process.exit(0);
} else {
    console.error(`${problems} sorun bulundu.`);
    process.exit(1);
}
