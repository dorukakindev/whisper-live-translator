'use strict';

/*
 * Y18: git katmaninda gizli-dosya hijyeni kapisi.
 *
 * `npm run scan` (build.js) calisma agacindaki dosya ADLARINI ve metin
 * icerigini tarar; fakat `.env`/`speaker_profiles.json` gibi bilincli
 * "yerel dosya" sayilan adlari atlar. Dolayisiyla `git add -f` ile takibe
 * alinmis bir `.env` hicbir kapida yakalanmazdi. Bu betik iki seyi kilitler:
 *
 *   1) Hassas dosya adlari .gitignore kapsaminda kalmali — gitignore'dan
 *      silinecek tek bir satir bu kapiyi dusurur (git check-ignore).
 *   2) Takip edilen dosyalarda (git ls-files) secret-desenli ad OLMAMALI —
 *      `.env.example` disinda hicbir istisna yok.
 *
 * Hem Linux hem Windows CI bacaginda kosar; yalniz git + node ister.
 */

const { execFileSync } = require('child_process');

function git(args, input) {
  return execFileSync('git', args, {
    cwd: __dirname + '/..',
    encoding: 'utf8',
    input: input,
    maxBuffer: 16 * 1024 * 1024,
  });
}

// .gitignore'da karsiligi dogrulanan adlar (check-ignore'a sorulan her isim
// ignore edilmeli). Yalniz gercekten kapsanan desenler listelenir.
const MUST_BE_IGNORED = [
  '.env', '.env.local', '.env.production', '.env.development',
  'api.txt', 'OPENAI.txt', 'token.txt', 'token (2).txt',
  'youtube.cookies.txt', 'archive/youtube_cookies.txt',
  'transcriptions.txt', 'transcriptions.txt.1',
  'transcriptions.state.jsonl', 'transcriptions.state.jsonl.1',
  'speaker_profiles.json', 'buyedektir.log', 'debug_output.html',
  'whisper_models/model.bin',
];

// Takip edilen dosya adinda (basename) gorunmemesi gereken desenler —
// build.js'teki SUSPECT_PATTERNS ile ayni tehdit listesi.
const TRACKED_FORBIDDEN = [
  /^\.env(\..+)?$/i,
  /^token.*\.txt$/i,
  /^api\.txt$/i,
  /^openai\.txt$/i,
  /\.cookies\.txt$/i,
  /^transcriptions\.txt(\..*)?$/i,
  /^transcriptions\.state\.jsonl(\..*)?$/i,
  /^speaker_profiles\.json$/i,
  /\.log$/i,
  /secret/i,
  /credential/i,
];
// Ornek dosya bilincli takipte; gercek anahtar tasimaz.
const TRACKED_ALLOWED = new Set(['.env.example']);

function main() {
  let failures = 0;

  // 1) .gitignore kontrati: check-ignore yalniz ignore edilen adlari basar;
  // listede eksik kalan her isim kontratin kirildigi anlamina gelir.
  // Hicbir ad ignore edilmezse git 1 dondurur — bu da ihlal demektir.
  let ignoredOut = '';
  try {
    ignoredOut = git(['check-ignore', '--stdin'], MUST_BE_IGNORED.join('\n') + '\n');
  } catch (err) {
    if (err.status !== 1) throw err;
  }
  const ignored = new Set(
    ignoredOut.split('\n').map((l) => l.trim()).filter(Boolean)
  );
  for (const name of MUST_BE_IGNORED) {
    if (!ignored.has(name)) {
      console.error(`GITIGNORE-ACIK: '${name}' .gitignore kapsaminda degil`);
      failures++;
    }
  }

  // 2) Takip edilen dosyalarda secret-desenli ad olmamali.
  const tracked = git(['ls-files']).split('\n').map((l) => l.trim()).filter(Boolean);
  for (const rel of tracked) {
    const base = rel.split('/').pop();
    if (TRACKED_ALLOWED.has(base)) continue;
    if (TRACKED_FORBIDDEN.some((re) => re.test(base))) {
      console.error(`TRACKED-SECRET: '${rel}' depoda takip ediliyor (secret deseni)`);
      failures++;
    }
  }

  if (failures) {
    console.error(`\nSECRET HIJYEN KONTROLU DUSTU: ${failures} ihlal`);
    process.exit(1);
  }
  console.log(
    `Secret hijyen kontrolu gecti: ${MUST_BE_IGNORED.length} ignore kontrati, ` +
    `${tracked.length} takip dosyasi tarandi.`
  );
}

main();
