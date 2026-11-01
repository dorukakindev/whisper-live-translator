// i18n runtime sozlesmesi — eksik-anahtar passthrough, tr<->en gidis-donus,
// uygulamanin guncelledigi dugumun restore ile ezilmemesi.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, 'static', 'i18n.js'), 'utf8');

function textNode(data, parent) {
    return { nodeType: 3, data, isConnected: true, parentElement: parent };
}
function element(tag, parent, attrs = {}) {
    const store = { ...attrs };
    const el = {
        nodeType: 1, tagName: tag, isConnected: true, parentElement: parent,
        hasAttribute: n => Object.prototype.hasOwnProperty.call(store, n),
        getAttribute: n => store[n],
        setAttribute: (n, v) => { store[n] = String(v); },
        classList: { contains: () => false },
        closest: () => null,
        childNodes: [],
        _attrs: store,
    };
    return el;
}

function makeWorld(initialLang = 'tr') {
    let observerCb = null;
    const store = { whisperUiLanguage: initialLang };
    const storageStub = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
    };

    const docEl = element('HTML', null);
    docEl.dataset = {};
    const body = element('BODY', docEl);
    docEl.childNodes = [body];

    const document = {
        nodeType: 9,
        title: 'Whisper Transkripsiyon + Çeviri Pro',
        documentElement: docEl,
        body,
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
        addEventListener: () => {},
        dispatchEvent: () => {},
        getElementById: () => null,
    };

    const ctx = {
        window: {},
        document,
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
        NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
        CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
        MutationObserver: class { constructor(cb) { observerCb = cb; } observe() {} },
    };
    ctx.window.whisperStorage = storageStub;
    ctx.window.localStorage = storageStub;
    ctx.window.addEventListener = () => {};
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    return {
        ctx, document, body, store,
        fire: mutations => observerCb && observerCb(mutations),
        i18n: ctx.window.whisperI18n,
        uiText: ctx.window.uiText,
    };
}

// --- Eksik anahtar: kaynak metin passthrough ---
function test_missing_key_passthrough() {
    const w = makeWorld('en');
    if (w.uiText('Bu sozlukte yok') !== 'Bu sozlukte yok') throw new Error('passthrough bozuk');
    if (w.uiText('Kapat') !== 'Close') throw new Error('sozluk eslesmesi bozuk');
    if (w.uiText(null) !== '') throw new Error('null guvenligi bozuk');
}

// --- en->tr gidis-donus: dugum cevrilir ve restore edilir ---
function test_roundtrip_restore() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body); w.body.childNodes.push(p);
    const n = textNode('  Kapat  ', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    if (n.data !== '  Close  ') throw new Error(`ceviri basarisiz: ${n.data}`);
    w.i18n.setLanguage('tr');
    if (n.data !== '  Kapat  ') throw new Error(`restore basarisiz: ${n.data}`);
}

// --- Ceviri sonrasi uygulama dugumu guncellerse restore onu ezmemeli ---
function test_restore_does_not_clobber_app_update() {
    const w = makeWorld('tr');
    const p = element('DIV', w.body); w.body.childNodes.push(p);
    const n = textNode('2 seçenek hazır', p); p.childNodes.push(n);
    w.i18n.setLanguage('en');
    if (n.data !== '2 suggestions ready') throw new Error(`ilk ceviri: ${n.data}`);
    // Uygulama dugumu dogrudan Ingilizce degerle gunceller (or. dis bir bilesen)
    n.data = '3 records';
    w.fire([{ type: 'characterData', target: n }]);
    w.i18n.setLanguage('tr');
    if (n.data === '2 seçenek hazır') {
        throw new Error('restore bayat Turkceyi geri yazdi — canli metin ezildi');
    }
    if (n.data !== '3 records') throw new Error(`beklenmedik deger: ${n.data}`);
}

// --- Ayni kosul attribute'lar icin (title/placeholder/aria-label) ---
function test_restore_does_not_clobber_attr_update() {
    const w = makeWorld('tr');
    const el = element('BUTTON', w.body, { title: 'Kapat' });
    w.body.childNodes.push(el);
    w.i18n.setLanguage('en');
    if (el.getAttribute('title') !== 'Close') throw new Error('attr cevrilmedi');
    el.setAttribute('title', 'Dismiss all'); // uygulama guncellemesi (cevirilemez)
    w.fire([{ type: 'attributes', target: el, attributeName: 'title' }]);
    w.i18n.setLanguage('tr');
    if (el.getAttribute('title') === 'Kapat') {
        throw new Error('restore bayat title degerini geri yazdi — canli attr ezildi');
    }
    if (el.getAttribute('title') !== 'Dismiss all') throw new Error('beklenmedik attr');
}

// --- Desen esleme: 'isim - etiket' kompoze ---
function test_pattern_composition() {
    const w = makeWorld('en');
    const got = w.uiText('3/3 hazır');
    if (got !== '3/3 ready') throw new Error(`desen cevrilemedi: ${got}`);
}

// --- Emoji onekli metin: cekirdek cevrilir, emoji korunur ---
function test_emoji_prefixed() {
    const w = makeWorld('en');
    const got = w.uiText('📝 Çevir');
    if (!got.startsWith('📝')) throw new Error(`emoji korunmadi: ${got}`);
    if (got === '📝 Çevir') throw new Error('cekirdek cevrilmedi');
}

// --- Bilinmeyen dil kodu default'a normalize edilir ---
function test_lang_normalize() {
    const w = makeWorld('xx');
    if (w.i18n.getLanguage() !== 'en') throw new Error('normalize edilmedi');
}

function test_speaker_turn_content_and_unknown_label() {
    const w = makeWorld('tr');
    const spoken = element('DIV', w.body);
    spoken.classList.contains = name => name === 'speaker-turn-text';
    const utterance = textNode('Açık', spoken); spoken.childNodes.push(utterance);
    const label = element('SPAN', w.body);
    label.classList.contains = name => name === 'speaker-unknown-label';
    label.closest = selector => selector.includes('.speaker-badge') ? {} : null;
    const unknown = textNode('Konuşmacı belirsiz', label); label.childNodes.push(unknown);
    w.body.childNodes.push(spoken, label);
    w.i18n.setLanguage('en');
    if (utterance.data !== 'Açık') throw new Error('Konuşma içeriği arayüz metni gibi çevrildi');
    if (unknown.data !== 'Speaker unclear') throw new Error('Belirsiz konuşmacı etiketi çevrilmedi');
    w.i18n.setLanguage('tr');
    if (unknown.data !== 'Konuşmacı belirsiz') throw new Error('Belirsiz konuşmacı etiketi geri dönmedi');
}

const tests = [
    test_missing_key_passthrough,
    test_roundtrip_restore,
    test_restore_does_not_clobber_app_update,
    test_restore_does_not_clobber_attr_update,
    test_pattern_composition,
    test_emoji_prefixed,
    test_lang_normalize,
    test_speaker_turn_content_and_unknown_label,
];
let failed = 0;
for (const t of tests) {
    try { t(); console.log(`PASS ${t.name}`); }
    catch (e) { failed++; console.log(`FAIL ${t.name}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
