// Backend (buyedektir.py) Turkce hata metinleri Ingilizce arayuzde cevrilir; Turkcede aynen kalir.
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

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


const en = makeWorld('en');
const tr = makeWorld('tr');
const cases = [
    ['filter_id gerekli', 'filter_id is required'],
    ['limit tam sayı olmalı', 'limit must be an integer'],
    ['Kayıt bulunamadı veya artık geçerli değil', 'Record not found or no longer valid'],
    ['text gerekli', 'text is required'],
    ['AI 30 saniyede yanıt vermedi. Lütfen tekrar deneyin.', 'The AI did not respond within 30 seconds. Please try again.'],
    ['DeepL kullanım bilgisi alınamadı (HTTP 456)', 'Could not get DeepL usage information (HTTP 456)'],
    ['Mikrofon açılamadı: Device busy', 'Could not open the microphone: Device busy'],
];
for (const [turkish, english] of cases) {
    assert.strictEqual(en.ctx.window.translateServerMessage(turkish), english, turkish);
    assert.strictEqual(tr.ctx.window.translateServerMessage(turkish), turkish, 'Turkcede degismemeli: ' + turkish);
}
assert.strictEqual(en.ctx.window.translateServerMessage('Bilinmeyen sunucu metni'), 'Bilinmeyen sunucu metni');
console.log('test_i18n_server_messages: OK');
