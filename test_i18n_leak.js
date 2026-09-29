// i18n uzun-oturum sizinti sozlesmesi — DOM'dan budanan dugumlerin
// translatedNodes/translatedAttributes icinde birikmemesi.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, 'static', 'i18n.js'), 'utf8');

function textNode(data, parent) {
    return { nodeType: 3, data, isConnected: true, parentElement: parent };
}
function element(tag, parent, attrs = {}) {
    const store = { ...attrs };
    return {
        nodeType: 1, tagName: tag, isConnected: true, parentElement: parent,
        hasAttribute: n => Object.prototype.hasOwnProperty.call(store, n),
        getAttribute: n => store[n],
        setAttribute: (n, v) => { store[n] = String(v); },
        classList: { contains: () => false },
        closest: () => null,
        childNodes: [],
    };
}

function makeWorld(initialLang = 'tr') {
    let observerCb = null;
    const store = { whisperUiLanguage: initialLang };
    const storageStub = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
    };
    const docEl = element('HTML', null); docEl.dataset = {};
    const body = element('BODY', docEl); docEl.childNodes = [body];
    const document = {
        nodeType: 9, title: '', documentElement: docEl, body,
        createTreeWalker(root) {
            const out = [];
            (function walk(n) {
                for (const c of n.childNodes || []) {
                    if (c.nodeType === 1 || c.nodeType === 3) { out.push(c); walk(c); }
                }
            })(root);
            let i = 0;
            return { nextNode: () => out[i++] || null };
        },
        addEventListener: () => {}, dispatchEvent: () => {},
        getElementById: () => null,
    };
    const ctx = {
        window: {}, document,
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
        NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
        CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
        MutationObserver: class { constructor(cb) { observerCb = cb; } observe() {} },
    };
    ctx.window.whisperStorage = storageStub;
    ctx.window.localStorage = storageStub;
    ctx.window.addEventListener = () => {};
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    return {
        document, body,
        fire: m => observerCb && observerCb(m),
        i18n: ctx.window.whisperI18n,
    };
}

// --- Budanan dugum artik izlenmez: restore ayrilmis dugume yazamaz ---
function test_removed_text_node_untracked() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body); w.body.childNodes.push(p);
    const n = textNode('Kapat', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    if (n.data !== 'Close') throw new Error('ilk ceviri yok');
    n.isConnected = false; p.isConnected = false;
    w.fire([{ type: 'childList', addedNodes: [], removedNodes: [p] }]);
    // Ayrilmis dugum izleme setinden silinmeli (uzun oturumda birikim = sizinti)
    const stats = w.i18n.debugStats();
    if (stats.translatedNodes !== 0 || stats.translatedAttributes !== 0) {
        throw new Error(`budanan dugum takipte kaldi: ${JSON.stringify(stats)}`);
    }
    w.i18n.setLanguage('tr');
    // untracked dugum hala cevrili metni tasir; restore ona dokunmaz.
    if (n.data !== 'Close') throw new Error(`ayrilmis dugum ezildi: ${n.data}`);
}

// --- Budanan elementin cevirilmis attribute kaydi da silinir ---
function test_removed_element_attr_untracked() {
    const w = makeWorld('tr');
    const el = element('BUTTON', w.body, { title: 'Kapat' });
    w.body.childNodes.push(el);
    w.i18n.setLanguage('en');
    if (el.getAttribute('title') !== 'Close') throw new Error('attr cevrilmedi');
    el.isConnected = false;
    w.body.childNodes = [];
    w.fire([{ type: 'childList', addedNodes: [], removedNodes: [el] }]);
    if (w.i18n.debugStats().translatedAttributes !== 0) {
        throw new Error('budanan eleman attr haritasinda kaldi');
    }
    w.i18n.setLanguage('tr');
    if (el.getAttribute('title') !== 'Close') {
        throw new Error(`ayrilmis elemana restore yazdi: ${el.getAttribute('title')}`);
    }
}

// --- Bagli dugumler etkilenmez: normal restore calisir ---
function test_connected_nodes_still_restore() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body); w.body.childNodes.push(p);
    const n = textNode('Kapat', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    w.i18n.setLanguage('tr');
    if (n.data !== 'Kapat') throw new Error(`bagli dugum restore edilmedi: ${n.data}`);
}

// --- Silinen dugumden sonra gelen mutation eski kaydi diriltmez ---
function test_removal_then_readd_is_clean() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body); w.body.childNodes.push(p);
    const n = textNode('Kapat', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    p.isConnected = false;
    w.fire([{ type: 'childList', addedNodes: [], removedNodes: [p] }]);
    if (w.i18n.debugStats().translatedNodes !== 0) throw new Error('silinmedi');
    // Yeniden eklenirse temiz sayfa gibi davranir (tekrar cevrilir)
    p.isConnected = true; p.childNodes = [n]; n.isConnected = true;
    n.data = 'Kapat';
    w.body.childNodes = [p];
    w.fire([{ type: 'childList', addedNodes: [p], removedNodes: [] }]);
    if (n.data !== 'Close') throw new Error(`yeniden eklenen dugum cevrilmedi: ${n.data}`);
    w.i18n.setLanguage('tr');
    if (n.data !== 'Kapat') throw new Error(`yeniden eklenen dugum restore edilmedi: ${n.data}`);
}

// --- Tasinan (appendChild) dugum izleme kaydini korumali ---
// Gercek DOM'da move senkron tamamlanir; mutation callback'i calistiginda
// dugum zaten baglidir — untrackRemoved onu budanmis sanip silmemeli.
function test_moved_subtree_keeps_tracking() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body, { title: 'Kapat' });
    w.body.childNodes.push(p);
    const n = textNode('Kapat', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    if (n.data !== 'Close' || p.getAttribute('title') !== 'Close') throw new Error('ilk ceviri yok');
    // Move: dugum hala bagli (appendChild baska kaba tasidi)
    w.fire([{ type: 'childList', addedNodes: [p], removedNodes: [p] }]);
    const stats = w.i18n.debugStats();
    if (stats.translatedNodes !== 1 || stats.translatedAttributes !== 1) {
        throw new Error(`tasinan dugum izleme kaydini yitirdi: ${JSON.stringify(stats)}`);
    }
    w.i18n.setLanguage('tr');
    if (n.data !== 'Kapat') throw new Error(`tasinan metin Ingilizce kaldi: ${n.data}`);
    if (p.getAttribute('title') !== 'Kapat') {
        throw new Error(`tasinan attr Ingilizce kaldi: ${p.getAttribute('title')}`);
    }
}

// --- Ayristirilip sonra geri eklenen dugum sahipligi geri kazanmali ---
// Budanma aninda izleme silinir ama dugum uzerindeki ceviri durur; geri
// eklendiginde kayit tazelenmeli ki TR'ye donuste orijinal yazilabilsin.
function test_detached_readd_retracks() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body, { title: 'Kapat' });
    w.body.childNodes.push(p);
    const n = textNode('Kapat', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    // Gercek budanma: callback aninda baglanti yok → izleme silinir
    p.isConnected = false; n.isConnected = false;
    w.fire([{ type: 'childList', addedNodes: [], removedNodes: [p] }]);
    if (w.i18n.debugStats().translatedNodes !== 0) throw new Error('ayrilan silinmedi');
    // Gecikmeli geri ekleme: metin hala cevrili degeri tasir ('Close')
    p.isConnected = true; n.isConnected = true;
    w.fire([{ type: 'childList', addedNodes: [p], removedNodes: [] }]);
    const stats = w.i18n.debugStats();
    if (stats.translatedNodes !== 1 || stats.translatedAttributes !== 1) {
        throw new Error(`geri eklenen dugum izlenemedi: ${JSON.stringify(stats)}`);
    }
    w.i18n.setLanguage('tr');
    if (n.data !== 'Kapat') throw new Error(`geri eklenen metin Ingilizce kaldi: ${n.data}`);
    if (p.getAttribute('title') !== 'Kapat') {
        throw new Error(`geri eklenen attr Ingilizce kaldi: ${p.getAttribute('title')}`);
    }
}

// --- Stash TR donusunden sonra uygulamanin degerini sahiplenmemeli ---
// Restore'dan sonra uygulama attr'i eski cevirilmis degere set ederse, bir
// sonraki EN gecisi saklamadan kayit diriltmemeli; yoksa TR donusu uygulamanin
// yeni degerini eski orijinalle ezer.
function test_stash_does_not_reclaim_app_value() {
    const w = makeWorld('tr');
    const el = element('BUTTON', w.body, { title: 'Kapat' });
    w.body.childNodes.push(el);
    w.i18n.setLanguage('en');
    if (el.getAttribute('title') !== 'Close') throw new Error('ilk ceviri yok');
    w.i18n.setLanguage('tr');
    if (el.getAttribute('title') !== 'Kapat') throw new Error('restore yok');
    // Uygulama TR'deyken attr'i bilincli olarak 'Close' yapiyor
    el.setAttribute('title', 'Close');
    w.i18n.setLanguage('en');
    if (el.getAttribute('title') !== 'Close') throw new Error('EN degeri bozuldu');
    w.i18n.setLanguage('tr');
    if (el.getAttribute('title') !== 'Close') {
        throw new Error(`uygulamanin degeri eski orijinalle ezildi: ${el.getAttribute('title')}`);
    }
}

const tests = [
    test_removed_text_node_untracked,
    test_removed_element_attr_untracked,
    test_connected_nodes_still_restore,
    test_removal_then_readd_is_clean,
    test_moved_subtree_keeps_tracking,
    test_detached_readd_retracks,
    test_stash_does_not_reclaim_app_value,
];
let failed = 0;
for (const t of tests) {
    try { t(); console.log(`PASS ${t.name}`); }
    catch (e) { failed++; console.log(`FAIL ${t.name}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
