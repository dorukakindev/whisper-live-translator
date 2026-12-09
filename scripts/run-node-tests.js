#!/usr/bin/env node
// Duz Node test kosucusu (`npm test`).
// Proje kokundeki tum test_*.js dosyalarini OTOMATIK bulur ve SIRAYLA calistirir;
// yeni eklenen test dosyasi listeye elle yazilmadan kapsanir. Electron penceresi
// acan testler asagidaki acik listeyle haric tutulur (CI'da xvfb altinda ayri kosar).
// Ayrica IPC sozlesmesi ve inline <script> denetimlerini de calistirir.
'use strict';

const fs = require('fs');
const path = require('path');
const {spawnSync} = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TIMEOUT_MS = Number(process.env.NODE_TEST_TIMEOUT_MS) || 120000;

// Electron baslatan (ya da Electron child'i spawn eden) testler: duz node ile kosmaz.
const ELECTRON_TESTS = new Set([
    'test_second_instance.js',
    'test_overlay_status.js',
    'test_overlay_stale.js',
    'test_overlay_capture_sync.js',
    'test_reading_mode.js',
    'test_ui_language.js',
    'test_capture_lifecycle.js',
    'test_cockpit_browser.js',
    'test_game_overlay_native.js',
    'test_window_state_native.js',
]);

// Proje-yerel python gerektiren testler: yorumlayici yoksa "atlandi" sayilir.
const NEEDS_VENV_PYTHON = new Set(['test_followup_frontend.js']);
const VENV_PYTHON = path.join(ROOT, '.venv', 'Scripts', 'python.exe');

const checks = [
    'scripts/check-ipc-contract.js',
    'scripts/check-inline-scripts.js',
];
const tests = fs.readdirSync(ROOT)
    .filter((name) => /^test_.*\.js$/.test(name) && !ELECTRON_TESTS.has(name))
    .sort();

const results = [];

function run(relPath) {
    if (NEEDS_VENV_PYTHON.has(relPath) && !fs.existsSync(VENV_PYTHON)) {
        console.log(`== ${relPath} ATLANDI (.venv python bulunamadi)`);
        results.push({name: relPath, status: 'skipped'});
        return;
    }
    console.log(`== ${relPath}`);
    const started = Date.now();
    const child = spawnSync(process.execPath, [relPath], {
        cwd: ROOT, stdio: 'inherit', timeout: TIMEOUT_MS, windowsHide: true,
    });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    let status = 'passed';
    if (child.error && child.error.code === 'ETIMEDOUT') status = 'timeout';
    else if (child.error || child.status !== 0) status = 'failed';
    if (status !== 'passed') console.log(`!! ${relPath}: ${status} (cikis=${child.status}, ${seconds}sn)`);
    results.push({name: relPath, status, seconds});
}

for (const check of checks) run(check);
for (const test of tests) run(test);

const count = (status) => results.filter((r) => r.status === status).length;
const bad = results.filter((r) => r.status === 'failed' || r.status === 'timeout');
console.log('\n--- Ozet ---');
console.log(`Gecti: ${count('passed')}  Basarisiz: ${count('failed')}  `
    + `Zaman asimi: ${count('timeout')}  Atlandi: ${count('skipped')}  `
    + `(Electron haric: ${ELECTRON_TESTS.size})`);
for (const r of bad) console.log(`  ${r.status.toUpperCase()}: ${r.name}`);
for (const r of results.filter((x) => x.status === 'skipped')) console.log(`  ATLANDI: ${r.name}`);
process.exit(bad.length ? 1 : 0);
