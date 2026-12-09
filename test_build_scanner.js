'use strict';

// build.js sizinti tarayicisi (scanForLeaks) icin regresyon testi (B16).
// Gercek anahtar KULLANILMAZ: anahtar bicimli degerler calisma aninda
// parcalardan birlestirilir ve yalnizca gecici klasore yazilir; bu dosyada
// taranabilir tam bir anahtar metni bulunmaz.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scanForLeaks, findPersonalDataInPackage } = require('./build');

// Sentetik, rastgele gorunumlu govde (yer tutucu kelimesi/tekrari icermez).
function randomBody(len) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWabcdefghjkmnpqrstuvw23456789';
    let out = '';
    for (let i = 0; i < len; i++) {
        out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
}
const SYNTH_KEY = ['s', 'k', '-'].join('') + 'proj' + randomBody(36);

function makeTree(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-scan-'));
    for (const [rel, content] of Object.entries(files)) {
        const full = path.join(root, ...rel.split('/'));
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content, 'utf8');
    }
    return root;
}

function relLeaks(root, sourceMode) {
    return scanForLeaks(root, sourceMode)
        .map((entry) => path.relative(root, entry).replace(/\\/g, '/'));
}

const cleanups = [];
function withTree(files, fn) {
    const root = makeTree(files);
    cleanups.push(root);
    fn(root);
}

try {
    // --- Kaynak modu ---
    withTree({
        'control.py': 'KEY = "' + SYNTH_KEY + '"\n',
        'notes.md': '# Not\n\nanahtar: ' + SYNTH_KEY + '\n',
        'config.yaml': 'openai:\n  key: ' + SYNTH_KEY + '\n',
        'settings.toml': 'key = "' + SYNTH_KEY + '"\n',
        'README': 'uzantisiz metin ' + SYNTH_KEY + '\n',
        '.env.example': 'OPENAI_API_KEY=' + SYNTH_KEY + '\n',
        // Ozel, git-ignore'lu .env: muaf olmali.
        '.env': 'OPENAI_API_KEY=' + SYNTH_KEY + '\n',
        // Temiz dosyalar: alarm uretmemeli.
        'clean.md': 'Burada anahtar yok.\n',
        // node_modules kaynak modunda atlanir.
        'node_modules/pkg/index.js': 'const k = "' + SYNTH_KEY + '";\n',
    }, (root) => {
        const leaks = relLeaks(root, true);
        const has = (name) => leaks.some((l) => l.startsWith(name + ' [icerik:'));
        // Pozitif kontrol: bu yakalanmazsa diger "0 bulgu" sonuclari anlamsiz.
        assert.ok(has('control.py'), 'Pozitif kontrol .py yakalanmadi');
        assert.ok(has('notes.md'), '.md icindeki anahtar bicimli deger kacti');
        assert.ok(has('config.yaml'), '.yaml icindeki anahtar bicimli deger kacti');
        assert.ok(has('settings.toml'), '.toml icindeki anahtar bicimli deger kacti');
        assert.ok(has('README'), 'Uzantisiz metin dosyasi taranmadi');
        assert.ok(has('.env.example'), '.env.example icerigi hala muaf');
        assert.ok(!leaks.includes('.env.example'),
            'Kaynak modunda .env.example dosya adi alarm vermemeli');
        assert.ok(!leaks.some((l) => l === '.env' || l.startsWith('.env [')),
            'Ozel .env muaf olmali');
        assert.ok(!leaks.some((l) => l.startsWith('clean.md')), 'Temiz .md alarm verdi');
        assert.ok(!leaks.some((l) => l.startsWith('node_modules/')),
            'node_modules kaynak modunda taranmamali');
        // Rapor yalnizca yol + kural kodu tasir; deger asla loglanmaz.
        assert.ok(leaks.every((l) => !l.includes(SYNTH_KEY)), 'Rapor degeri sizdiriyor');
        assert.ok(leaks.some((l) => l === 'control.py [icerik:ANAHTAR_ONEKLI]'),
            'Kural kodu raporda yok: ' + JSON.stringify(leaks));
    });

    // --- Yer tutucular: alarm yok ---
    const sk = ['s', 'k', '-'].join('');
    withTree({
        '.env.example': [
            '# Ornek sablon',
            'OPENAI_API_KEY=',
            'DEEPL_API_KEY=your-key-here',
            'HF_TOKEN=' + ['h', 'f', '_'].join('') + '...',
            'ANTHROPIC_API_KEY=' + sk + '...',
            'X=' + sk + 'x'.repeat(30),
            'Y=' + sk + '0'.repeat(30),
            'Z=' + sk + 'your-api-key-' + 'a'.repeat(10) + 'replace-me',
            'W=' + sk + 'example' + 'b'.repeat(20),
            '',
        ].join('\n'),
        'docs.md': 'Anahtari `' + sk + 'xxxxxxxxxxxxxxxxxxxxxxxx` biciminde girin.\n',
    }, (root) => {
        const leaks = relLeaks(root, true);
        assert.deepStrictEqual(leaks, [], 'Yer tutucular alarm uretti: ' + JSON.stringify(leaks));
    });

    // --- Paket modu: beyaz listedeki static/templates/assets altindaki ek metinler ---
    withTree({
        'resources/app/main.js': 'console.log("ok");\n',
        'resources/app/static/notes.md': 'gizli: ' + SYNTH_KEY + '\n',
        'resources/app/templates/info.txt': SYNTH_KEY + '\n',
        'resources/app/assets/config.yml': 'k: ' + SYNTH_KEY + '\n',
        'resources/app/static/clean.css': 'body { color: red; }\n',
        // Paket modunda .env.example hic olmamali (ad kontrolu).
        'resources/app/.env.example': 'OPENAI_API_KEY=\n',
        // Ucuncu taraf kod taranmaz (eski davranis).
        'resources/app/node_modules/x/readme.md': SYNTH_KEY + '\n',
    }, (root) => {
        const leaks = relLeaks(root, false);
        const has = (name) => leaks.some((l) => l.startsWith(name + ' [icerik:'));
        assert.ok(has('resources/app/static/notes.md'), 'Paketlenmis static/*.md kacti');
        assert.ok(has('resources/app/templates/info.txt'), 'Paketlenmis templates/*.txt kacti');
        assert.ok(has('resources/app/assets/config.yml'), 'Paketlenmis assets/*.yml kacti');
        assert.ok(leaks.includes('resources/app/.env.example'),
            'Paketteki .env.example dosya adi yakalanmadi');
        assert.ok(!leaks.some((l) => l.startsWith('resources/app/static/clean.css')),
            'Temiz css alarm verdi');
        assert.ok(!leaks.some((l) => l.includes('node_modules')),
            'Paketteki node_modules taranmamali');
        assert.ok(!leaks.some((l) => l.startsWith('resources/app/main.js')),
            'Temiz main.js alarm verdi');
    });

    // --- Ikili dosya: NUL iceren bilinmeyen uzanti okunmaz, cokmez ---
    withTree({}, (root) => {
        fs.writeFileSync(path.join(root, 'blob.xyz'),
            Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(SYNTH_KEY)]));
        assert.deepStrictEqual(relLeaks(root, true), [], 'Ikili dosya metin sanildi');
    });

    // Eski paket klasorundeki kisisel veri, overwrite silmeden once yakalanir.
    withTree({ 'main.js': '', 'transcriptions.txt': 'sentetik', 'buyedektir.log.1': 'x' }, (root) => {
        assert.deepStrictEqual(findPersonalDataInPackage(root), ['buyedektir.log.1', 'transcriptions.txt']);
    });
    withTree({ 'main.js': '', 'static/app.js': '' }, (root) => {
        assert.deepStrictEqual(findPersonalDataInPackage(root), []);
    });
    assert.deepStrictEqual(findPersonalDataInPackage(path.join(os.tmpdir(), 'yok-' + Date.now())), []);
    // --- Donmus log ve profil gecici dosyasi: pakette yakalanir, kaynakta muaf ---
    withTree({
        'resources/app/buyedektir.log.1': 'x\n',
        'resources/app/.speaker_profiles.json.ab12.tmp': '{}\n',
    }, (root) => {
        const leaks = relLeaks(root, false);
        assert.ok(leaks.includes('resources/app/buyedektir.log.1'), 'Donmus log kacti');
        assert.ok(leaks.includes('resources/app/.speaker_profiles.json.ab12.tmp'), 'Profil tmp kacti');
    });
    withTree({'buyedektir.log.1': 'x\n', '.speaker_profiles.json.ab12.tmp': '{}\n'}, (root) => {
        assert.deepStrictEqual(relLeaks(root, true), [], 'Yerel ozel dosyalar kaynakta alarm verdi');
    });

    console.log('test_build_scanner: tum kontroller gecti');
} finally {
    for (const root of cleanups) fs.rmSync(root, { recursive: true, force: true });
}
