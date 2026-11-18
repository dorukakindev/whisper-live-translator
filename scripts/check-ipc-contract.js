'use strict';

// Y17: Renderer <-> main IPC sozlesme denetimi (statik drift kapisi).
//
// Uc yon dogrulanir:
//   1) preload.js'in cagirdigi her kanal main.js'de karsiligi olan bir
//      handler'a isaret etmeli (invoke->handle, send/sendSync/on->ipcMain.on,
//      ipcRenderer.on->webContents.send).
//   2) main.js'deki her handler kanali preload tarafindan kullanilmali
//      (olu handler = API yuzeyi sismesi / drift belirtisi).
//   3) Renderer kodunda kullanilan her electronAPI.<ad> alani preload'un
//      exposeInMainWorld blogunda tanimli olmali.
//
// Kapi: drift bulunursa cikis 1 — CI iki platformda kosar.
// Kullanim: node scripts/check-ipc-contract.js

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const mainSrc = read('main.js');
const preloadSrc = read('preload.js');

const collect = (re, src) =>
    new Set([...src.matchAll(re)].map(m => m[1]));

// main.js tarafi
const mainHandle = collect(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g, mainSrc);
const mainOn = collect(/ipcMain\.on\(\s*['"]([^'"]+)['"]/g, mainSrc);
const mainSend = collect(/\.webContents\.send\(\s*['"]([^'"]+)['"]/g, mainSrc);

// preload.js tarafi
const plInvoke = collect(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g, preloadSrc);
const plSync = collect(/ipcRenderer\.send(?:Sync)?\(\s*['"]([^'"]+)['"]/g, preloadSrc);
const plOn = collect(/ipcRenderer\.on\(\s*['"]([^'"]+)['"]/g, preloadSrc);

// exposeInMainWorld('electronAPI', { ... }) blogundaki alan adlari
const exposed = new Set();
const bridge = preloadSrc.match(/exposeInMainWorld\(\s*['"]electronAPI['"]\s*,\s*\{([\s\S]*?)\}\s*\)/);
if (bridge) {
    const keywords = new Set(['return', 'if', 'for', 'while', 'const',
                              'let', 'var', 'new', 'typeof', 'delete']);
    for (const m of bridge[1].matchAll(
        /(?:^|[,\n])\s*(?:get\s+)?([A-Za-z_$][\w$]*)\s*[:(]/g)) {
        if (!keywords.has(m[1])) exposed.add(m[1]);
    }
}

// renderer tarafi: electronAPI.<ad> kullanimlari
const usedApi = new Set();
const rendererFiles = [
    'templates/index.html', 'templates/overlay.html',
    ...fs.readdirSync(path.join(ROOT, 'static'))
        .filter(f => f.endsWith('.js') && !f.includes('socket.io.min'))
        .map(f => `static/${f}`),
];
for (const rel of rendererFiles) {
    for (const m of read(rel).matchAll(/electronAPI\.([A-Za-z_$][\w$]*)/g)) {
        usedApi.add(m[1]);
    }
}

const problems = [];

for (const ch of plInvoke) {
    if (!mainHandle.has(ch)) problems.push(`invoke('${ch}') -> main'de ipcMain.handle yok`);
}
for (const ch of plSync) {
    if (!mainOn.has(ch)) problems.push(`send/sendSync('${ch}') -> main'de ipcMain.on yok`);
}
for (const ch of plOn) {
    if (!mainSend.has(ch)) problems.push(`ipcRenderer.on('${ch}') -> main hic .send etmiyor`);
}
for (const ch of mainHandle) {
    if (!plInvoke.has(ch)) problems.push(`ipcMain.handle('${ch}') -> preload hic invoke etmiyor`);
}
for (const ch of mainOn) {
    if (!plSync.has(ch)) problems.push(`ipcMain.on('${ch}') -> preload hic send/sendSync etmiyor`);
}
for (const ch of mainSend) {
    if (!plOn.has(ch)) problems.push(`webContents.send('${ch}') -> preload hic dinlemiyor`);
}
for (const name of usedApi) {
    if (!exposed.has(name)) problems.push(`electronAPI.${name} -> preload expose etmiyor`);
}

console.log(`IPC kanallari — handle: ${[...mainHandle].join(', ') || '-'} | ` +
    `on: ${[...mainOn].join(', ') || '-'} | send: ${[...mainSend].join(', ') || '-'}`);
console.log(`electronAPI alanlari — tanimli: ${[...exposed].join(', ')} | ` +
    `kullanilan: ${[...usedApi].join(', ')}`);

if (problems.length) {
    console.error('IPC DRIFT BULUNDU:');
    for (const p of problems) console.error('  ' + p);
    process.exit(1);
}
console.log('IPC SOZLESME KONTROLU GECTI');
