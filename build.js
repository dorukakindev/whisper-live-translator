'use strict';

/*
 * Whisper Pro paketleme betigi (electron-packager Node API).
 *
 * NEDEN AYRI BIR BETIK: eskiden "npm run build" dogrudan
 * `electron-packager . ...` calistiriyordu; bu, --ignore listesi olmadigi
 * icin PROJE KOKUNU OLDUGU GIBI kopyaliyordu. Gercek bir pakette
 * api.txt/OPENAI.txt/"token (2).txt" (anahtar boyutunda dolu dosyalar),
 * kisisel transcriptions.txt, buyedektir.log ve archive/ bulundu.
 * package.json'daki eski "build" config blogu (files/win/portable)
 * electron-builder sozdizimidir; electron-packager onu HIC OKUMAZ --
 * sizintinin asil sebebi buydu (yaniltici, gorunuste calisan ama fiilen
 * hicbir seyi filtrelemeyen config).
 *
 * KARA LISTE yerine BEYAZ LISTE: gelecekte kazayla olusan yeni bir dosya
 * (bu sizintiya yol acanlarla ayni turden) bir kara listede unutulabilir;
 * beyaz listede ise listede ACIKCA yoksa otomatik disarida kalir.
 */

const path = require('path');
const fs = require('fs');

const KEEP_FILES = new Set([
  'main.js',
  'main_helpers.js',
  'preload.js',
  'buyedektir.py',
  'audio_diagnostics.py',
  'speaker_identity.py',
  'translation_scheduler.py',
  'requirements.txt',
  'package.json',
]);
const KEEP_DIRS = ['templates', 'assets', 'node_modules', 'static'];

function isKept(name) {
  // fs-extra'nin copy filtresi kok dizinin KENDISI icin bos string ('') ile
  // bir kez cagrilir (kopyalamanin ilk adimi); reddedilirse alt gezinme hic
  // baslamiyor. Kok her zaman "girilebilir" sayilmali; asil eleme alt
  // dosya/klasorlerde KEEP_FILES/KEEP_DIRS ile yapilir.
  if (name === '') return true;
  // electron-packager sürümüne göre başta '/' veya '\\' gelebilir.
  // Tek biçime indirgemezsek beyaz liste geçerli kaynakları yanlışlıkla atar.
  const normalized = String(name).replace(/\\/g, '/').replace(/^\/+/, '');
  if (KEEP_FILES.has(normalized)) return true;
  return KEEP_DIRS.some((dir) => normalized === dir || normalized.startsWith(dir + '/'));
}

// Paket olustuktan SONRA hassas/kisisel gorunumlu dosya adlarini tarayan
// guvenlik agi. Beyaz liste zaten bunlari disarida birakmali; bu tarama
// build.js'in kendisinde gelecekte yapilacak bir hata icin ikinci savunma
// katmanidir (orn. KEEP_DIRS icine yanlislikla genis bir klasor eklenirse).
const SUSPECT_PATTERNS = [
  /token/i,
  /^api\.txt$/i,
  /openai\.txt$/i,
  /\.env(\..*)?$/i,
  /^transcriptions?\.txt/i,
  /^speaker_profiles\.(?:json|pkl)/i,
  // Konusmaci profillerinin atomik yazim gecici dosyasi (.speaker_profiles.json.*.tmp).
  /^\.speaker_profiles\./i,
  // Kisisel konusma durumu ve 'Söyledim' cumleleri (yedek/tmp halleri dahil).
  /^transcriptions\.state\.jsonl/i,
  /^said_phrases\.json/i,
  // Donmus loglar da (buyedektir.log.1 ...).
  /\.log(?:\.\d+)?$/i,
  /secret/i,
  /credential/i,
];
// Her kuralin kisa bir kodu var: rapora yalnizca dosya yolu + kural kodu
// yazilir, eslesen degerin kendisi ASLA loglanmaz (log da sizinti olur).
const SECRET_RULES = [
  { code: 'ANAHTAR_ONEKLI', re: /\b(?:sk-|csk-|gsk_|hf_)[A-Za-z0-9_-]{20,}\b/g },
  { code: 'GOOGLE_API', re: /\bAIza[A-Za-z0-9_-]{25,}\b/g },
  { code: 'DEEPL_FREE', re: /\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}:fx\b/ig },
];

function isPlaceholderSecret(value) {
  const body = value.replace(/^(?:sk-|csk-|gsk_|hf_|AIza)/i, '');
  // xxxx..., 0000..., ***... gibi tek karakter tekrarlari ve acik yer tutucu
  // kelimeleri (.env.example ve belgelerdeki ornekler) alarm uretmemeli.
  return /^x+$/i.test(body)
    || /^(.)\1+$/.test(body.replace(/[-_]/g, ''))
    || /(?:example|ornek|your[_-]?(?:api[_-]?)?key|buraya|placeholder|dummy|changeme|replace[_-]?me)/i.test(value);
}

// Ozel (git-ignore'lu, yayimlanmayan) yerel dosyalar: kaynak modunda hem ad
// hem icerik taramasindan muaf. .env.example BURADA YOK: Git'te takipli ve
// yayimlanabilir bir sablondur; ad kontrolunden muaf ama ICERIGI taranir.
const PRIVATE_LOCAL_FILES = new Set([
  '.env', 'speaker_profiles.json', 'speaker_profiles.pkl', 'transcriptions.txt', 'buyedektir.log',
  'transcriptions.state.jsonl', 'said_phrases.json'
]);
const ENV_TEMPLATE_RE = /^\.env\.(?:example|sample|template|dist)$/i;

// Icerik taramasi politikasi: bilinen metin uzantilari dogrudan, bilinmeyen
// uzantilar ise boyut sinirinin altindaysa ve ilk baytlarda NUL yoksa (metin
// koklama) taranir. Bilinen ikili uzantilar hic okunmaz.
const TEXT_EXT_RE = /\.(?:js|cjs|mjs|ts|jsx|tsx|py|pyw|html?|css|json|jsonc|txt|md|markdown|ya?ml|toml|ini|cfg|conf|env|properties|xml|svg|csv|bat|cmd|ps1|sh|log)$/i;
const BINARY_EXT_RE = /\.(?:png|jpe?g|gif|ico|icns|webp|bmp|woff2?|ttf|otf|eot|mp3|wav|ogg|flac|m4a|mp4|webm|zip|7z|gz|tar|exe|dll|node|pak|bin|dat|asar|pdf|pyc|so|dylib|onnx|pt|pth|safetensors)$/i;
const MAX_TEXT_SCAN_BYTES = 8 * 1024 * 1024;   // bilinen metin uzantisi
const MAX_SNIFF_SCAN_BYTES = 1024 * 1024;      // uzantisiz/bilinmeyen dosya
const SNIFF_BYTES = 8192;

function looksLikeText(full) {
  let fd;
  try {
    fd = fs.openSync(full, 'r');
    const buf = Buffer.alloc(SNIFF_BYTES);
    const n = fs.readSync(fd, buf, 0, SNIFF_BYTES, 0);
    return !buf.subarray(0, n).includes(0);
  } catch (_) {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function shouldScanContent(full, name) {
  if (BINARY_EXT_RE.test(name)) return false;
  let size;
  try { size = fs.statSync(full).size; } catch (_) { return false; }
  if (TEXT_EXT_RE.test(name) || ENV_TEMPLATE_RE.test(name)) {
    return size <= MAX_TEXT_SCAN_BYTES;
  }
  return size <= MAX_SNIFF_SCAN_BYTES && looksLikeText(full);
}

// Eslesen kural kodlarini dondurur (deger degil).
function findSecretRules(content) {
  const codes = [];
  for (const rule of SECRET_RULES) {
    rule.re.lastIndex = 0;
    const hit = Array.from(content.matchAll(rule.re))
      .some((match) => !isPlaceholderSecret(match[0]));
    if (hit) codes.push(rule.code);
  }
  return codes;
}

function scanForLeaks(rootDir, sourceMode = false) {
  const leaks = [];
  const skippedSourceDirs = new Set([
    '.git', '.venv', 'venv', 'node_modules', 'dist', 'artifacts', '.claude', '.codex',
    'whisper_models', '.pytest_cache', '__pycache__'
  ]);
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (sourceMode && skippedSourceDirs.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        // Paket modunda node_modules ucuncu taraf koddur: hem bize ait degil
        // hem de ornek anahtar metinleri tasiyabilir; tarama suresini de korur.
        const isThirdParty = rel.split('/').includes('node_modules');
        if (isThirdParty) continue;
        const privateLocal = sourceMode && (
          PRIVATE_LOCAL_FILES.has(rel) || /^transcriptions\.txt\.\d+$/i.test(rel)
          // Yerel yedek/tmp halleri (git-ignore'lu): kaynak taramasinda muaf.
          || /^(?:transcriptions\.state\.jsonl|said_phrases\.json)\..+$/i.test(rel)
          || /^buyedektir\.log\.\d+$/i.test(rel) || /^\.speaker_profiles\.json\..+\.tmp$/i.test(rel)
        );
        if (privateLocal) continue;
        // Kaynak deposundaki .env.example ad kontrolunden muaf (beklenen
        // sablon), ama icerigi asagida taranir. Pakette ise hic olmamali.
        const envTemplate = sourceMode && ENV_TEMPLATE_RE.test(entry.name);
        if (!envTemplate
            && (SUSPECT_PATTERNS.some((re) => re.test(entry.name))
                || /^1\s*saat\.txt$/i.test(entry.name))) {
          leaks.push(full);
        }
        if (shouldScanContent(full, entry.name)) {
          let content;
          try { content = fs.readFileSync(full, 'utf8'); } catch (_) { continue; }
          const codes = findSecretRules(content);
          if (codes.length) leaks.push(full + ' [icerik:' + codes.join(',') + ']');
        }
      }
    }
  }
  walk(rootDir);
  return leaks;
}

function warnIfDistStale() {
  const appRoot = path.join(
    __dirname, 'dist', 'Whisper-Pro-win32-x64', 'resources', 'app'
  );
  const packagedMain = path.join(appRoot, 'main.js');
  if (!fs.existsSync(packagedMain)) return;
  const distTime = fs.statSync(packagedMain).mtimeMs;
  const stale = [...KEEP_FILES]
    .map((name) => path.join(__dirname, name))
    .filter((file) => fs.existsSync(file) && fs.statSync(file).mtimeMs > distTime);
  if (stale.length) {
    console.warn(
      'UYARI: dist kaynaklardan eski (' + stale.length + ' dosya). Paket yenileniyor...'
    );
  }
}

// Eski paketli surumler kisisel verileri ve modelleri paket klasorune
// yaziyordu; overwrite:true bunlari sessizce siler. Paketlemeden once bul.
const PERSONAL_DATA_RE = /^(?:transcriptions.*|.*\.state\.jsonl(?:\..*)?|speaker_profiles.*|said_phrases.*|buyedektir\.log.*|whisper_models)$/i;

function findPersonalDataInPackage(appRoot) {
  let names;
  try {
    names = fs.readdirSync(appRoot);
  } catch (_) {
    return [];  // paket yok
  }
  return names.filter((name) => PERSONAL_DATA_RE.test(name)).sort();
}

function stopIfPackageHoldsPersonalData(appRoot) {
  const found = findPersonalDataInPackage(appRoot);
  if (!found.length) return false;
  console.error('DURDU: eski paket klasorunde kisisel veri var; paketleme bunlari silerdi:');
  found.forEach((name) => console.error('  - ' + path.join(appRoot, name)));
  console.error('Bu dosyalari/klasoru paket disina (ornegin %APPDATA%\\whisper-pro) tasiyip tekrar deneyin.');
  return true;
}

function scanSourceOrFail() {
  const leaks = scanForLeaks(__dirname, true);
  if (!leaks.length) {
    console.log('Kaynak depo guvenlik taramasi temiz.');
    return true;
  }
  console.error('GUVENLIK: kaynak depoda hassas gorunumlu dosya/icerik bulundu:');
  leaks.forEach((file) => console.error('  - ' + path.relative(__dirname, file)));
  return false;
}

async function build() {
  // Modul olarak (testten) yuklenince electron-packager gerekmesin diye gec yukle.
  const packager = require('electron-packager');
  warnIfDistStale();
  if (stopIfPackageHoldsPersonalData(
    path.join(__dirname, 'dist', 'Whisper-Pro-win32-x64', 'resources', 'app'))) {
    process.exitCode = 1;
    return;
  }
  if (!scanSourceOrFail()) {
    process.exitCode = 1;
    return;
  }
  const appPaths = await packager({
    dir: '.',
    name: 'Whisper-Pro',
    platform: 'win32',
    arch: 'x64',
    out: 'dist',
    overwrite: true,
    asar: false,
    ignore: (file) => !isKept(file),
  });

  console.log('Paketlendi:');
  appPaths.forEach((p) => console.log('  ' + p));

  // Bu cikti Electron'u paketler; 2.7 GB'lik Whisper/Torch Python ortamini
  // gommez. Klasor proje disina tasinacaksa kullaniciya sessizce "portable"
  // vaadi vermek yerine gereken kurulumu paketin icinde acikca birak.
  const runtimeNote = [
    'Whisper Pro Python çalışma zamanı notu',
    '',
    'Bu Electron paketi Python yorumlayıcısını ve yaklaşık 2.7 GB model/ML bağımlılıklarını içermez.',
    'Bu klasörde .venv oluşturup requirements.txt dosyasını kurun veya WHISPER_PYTHON',
    'ortam değişkenini gerekli paketlerin kurulu olduğu python.exe yoluna ayarlayın.',
    '',
    'Örnek:',
    '  py -m venv .venv',
    '  .venv\\Scripts\\python.exe -m pip install -r resources\\app\\requirements.txt',
  ].join('\r\n');
  appPaths.forEach((p) => {
    fs.writeFileSync(path.join(p, 'PYTHON-GEREKSINIMI.txt'), runtimeNote, 'utf8');
  });

  let allLeaks = [];
  for (const appPath of appPaths) {
    allLeaks = allLeaks.concat(scanForLeaks(appPath));
  }

  if (allLeaks.length) {
    console.error('\n!!! GUVENLIK: pakette hassas/kisisel gorunumlu dosya(lar) bulundu:');
    allLeaks.forEach((f) => console.error('  - ' + f));
    console.error('\nbuild.js icindeki KEEP_FILES/KEEP_DIRS listesini kontrol edin.');
    process.exitCode = 1;
    return;
  }

  console.log('Guvenlik taramasi temiz: hassas/kisisel dosya adi bulunamadi.');
}

module.exports = { scanForLeaks, isKept, isPlaceholderSecret, SECRET_RULES, findPersonalDataInPackage };

// Yalnizca dogrudan calistirilinca (node build.js) paketle/tara; test
// require() ettiginde hicbir yan etki olmasin.
if (require.main === module) {
  if (process.argv.includes('--scan-source')) {
    if (!scanSourceOrFail()) process.exitCode = 1;
  } else {
    build().catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
  }
}
