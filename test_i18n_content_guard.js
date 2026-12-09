// i18n icerik korumasi ve gozlemci dongusu sozlesmesi (I1/I2).
// Gercek MutationObserver akisina yakin sahte DOM: her metin/oznitelik
// yazimi bir mutation kaydi uretir, kuyruk bosalana dek gozlemciye verilir.
// Sinanan: icerik kapsayicisi altindaki (dolayli da olsa) metin ve
// oznitelikler cevrilmez; dugme/etiket gibi arayuz parcalari cevrilir;
// ceviri yazimlari kendini besleyen bir dongu yaratmaz.
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, 'static', 'i18n.js'), 'utf8');

function makeWorld(initialLang = 'tr') {
    let observerCb = null;
    const queue = [];
    let writes = 0;

    // --- Basit secici: 'tag#id.cls[attr]' bilesikleri ve 'A B' torun iliskisi ---
    function matchCompound(el, compound) {
        if (!el || el.nodeType !== 1) return false;
        const re = /([a-zA-Z][\w-]*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)\]/g;
        let m, consumed = 0;
        while ((m = re.exec(compound))) {
            consumed += m[0].length;
            if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
            if (m[2] && el.id !== m[2]) return false;
            if (m[3] && !el.classes.has(m[3])) return false;
            if (m[4] && !el.hasAttribute(m[4])) return false;
        }
        if (consumed !== compound.length) throw new Error(`desteklenmeyen secici: ${compound}`);
        return true;
    }
    function matchSelector(el, selector) {
        return selector.split(',').map(s => s.trim()).some(single => {
            const parts = single.split(/\s+/);
            if (!matchCompound(el, parts[parts.length - 1])) return false;
            let ancestor = el.parentElement;
            for (let i = parts.length - 2; i >= 0; i--) {
                while (ancestor && !matchCompound(ancestor, parts[i])) ancestor = ancestor.parentElement;
                if (!ancestor) return false;
                ancestor = ancestor.parentElement;
            }
            return true;
        });
    }

    function element(tag, parent, { cls = [], id = '', attrs = {} } = {}) {
        const store = { ...attrs };
        const el = {
            nodeType: 1, tagName: tag.toUpperCase(), id, isConnected: true, parentElement: parent,
            classes: new Set(cls), childNodes: [],
            hasAttribute: n => Object.prototype.hasOwnProperty.call(store, n),
            getAttribute: n => store[n],
            setAttribute(n, v) {
                const old = store[n];
                store[n] = String(v);
                writes++;
                queue.push({ type: 'attributes', target: el, attributeName: n, oldValue: old });
            },
            matches: sel => matchSelector(el, sel),
            closest(sel) {
                for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
                    if (matchSelector(cur, sel)) return cur;
                }
                return null;
            }
        };
        el.classList = { contains: name => el.classes.has(name) };
        if (parent) parent.childNodes.push(el);
        return el;
    }
    function text(data, parent) {
        let value = data;
        const node = {
            nodeType: 3, isConnected: true, parentElement: parent,
            get data() { return value; },
            set data(next) {
                value = next;
                writes++;
                queue.push({ type: 'characterData', target: node });
            }
        };
        parent.childNodes.push(node);
        return node;
    }

    const store = { whisperUiLanguage: initialLang };
    const storageStub = {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); }
    };
    const docEl = element('html', null); docEl.dataset = {};
    const body = element('body', docEl);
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
        addEventListener() {}, dispatchEvent() {}, getElementById: () => null
    };
    const bridgeCalls = [];
    const ctx = {
        window: {
            whisperStorage: storageStub, localStorage: storageStub, addEventListener() {},
            electronAPI: { setUiLanguage: table => bridgeCalls.push(table) }
        },
        document,
        Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_NODE: 9 },
        NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
        CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i && i.detail; } },
        MutationObserver: class { constructor(cb) { observerCb = cb; } observe() {} }
    };
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);

    // Kuyruk bosalana dek gozlemciye ver; dongu varsa sinirda patlar.
    function flush() {
        for (let round = 0; queue.length; round++) {
            if (round > 20) throw new Error('gozlemci dongusu: yazimlar kesilmiyor');
            const batch = queue.splice(0);
            observerCb(batch);
        }
    }
    function append(parent, child) {
        queue.push({ type: 'childList', addedNodes: [child], removedNodes: [] });
        flush();
        return child;
    }
    return {
        body, element, text, append, flush, bridgeCalls,
        i18n: ctx.window.whisperI18n,
        writes: () => writes
    };
}

// I1: icerik kapsayicisinin TORUNU olan "Tamam" cevrilmez; dugme cevrilir.
function test_nested_content_not_translated() {
    const w = makeWorld('tr');
    w.i18n.setLanguage('en');
    const row = w.element('div', null, { cls: ['transcription-translation'] });
    const label = w.element('div', row, { cls: ['translation-label'] });
    const labelText = w.text('Çeviri', label);
    const inner = w.element('div', row);
    const said = w.text('Tamam', inner);
    const button = w.element('button', row, { cls: ['copy-btn'] });
    const buttonText = w.text('Tamam', button);
    row.parentElement = w.body; w.body.childNodes.push(row);
    w.append(w.body, row);
    if (said.data !== 'Tamam') throw new Error(`icerik cevrildi: ${said.data}`);
    if (buttonText.data !== 'OK') throw new Error(`dugme cevrilmedi: ${buttonText.data}`);
    if (labelText.data !== 'Translation') throw new Error(`icerikteki etiket cevrilmedi: ${labelText.data}`);
}

// Canli onizleme, overlay transkripti ve sik cumle seridi de icerik sayilir.
function test_live_and_overlay_content() {
    const w = makeWorld('tr');
    w.i18n.setLanguage('en');
    const original = w.element('div', w.body, { cls: ['transcription-original'] });
    const stable = w.element('span', original, { cls: ['partial-stable'] });
    const stableText = w.text('Merhaba', stable);
    const overlay = w.element('div', w.body, { cls: ['transcript-text'] });
    const overlayText = w.text('Evet', overlay);
    const strip = w.element('div', w.body, { id: 'phraseStrip' });
    const chip = w.element('button', strip, { attrs: { title: 'Tamam' } });
    w.element('span', chip, { cls: ['opt-num'] });
    const chipText = w.text('Evet', chip);
    w.append(w.body, original); w.append(w.body, overlay); w.append(w.body, strip);
    if (stableText.data !== 'Merhaba') throw new Error(`canli onizleme cevrildi: ${stableText.data}`);
    if (overlayText.data !== 'Evet') throw new Error(`overlay transkripti cevrildi: ${overlayText.data}`);
    if (chipText.data !== 'Evet') throw new Error(`sik cumle seridi cevrildi: ${chipText.data}`);
    if (chip.getAttribute('title') !== 'Tamam') throw new Error(`serit title cevrildi: ${chip.getAttribute('title')}`);
}

// I2: icerik altindaki oznitelik cevrilmez; arayuz dugmesinin kalipli
// etiketinde yalniz sabit kisim cevrilir, kullanici cumlesi korunur.
function test_attributes_respect_content() {
    const w = makeWorld('tr');
    w.i18n.setLanguage('en');
    const card = w.element('div', w.body, { cls: ['said-phrase-card'] });
    const textEl = w.element('div', card, { cls: ['said-phrase-text'], attrs: { title: 'Tamam' } });
    w.text('Tamam', textEl);
    const forget = w.element('button', card, { attrs: { 'aria-label': 'Tamam cümlesini unut' } });
    w.text('✕ unut', forget);
    const input = w.element('textarea', w.body, { attrs: { placeholder: 'Söylemek istediğim…' } });
    w.append(w.body, card); w.append(w.body, input);
    if (textEl.getAttribute('title') !== 'Tamam') throw new Error(`icerik title cevrildi: ${textEl.getAttribute('title')}`);
    if (forget.getAttribute('aria-label') !== 'Forget sentence: Tamam') {
        throw new Error(`kalipli etiket yanlis: ${forget.getAttribute('aria-label')}`);
    }
    if (input.getAttribute('placeholder') !== 'What I want to say…') {
        throw new Error(`textarea placeholder cevrilmedi: ${input.getAttribute('placeholder')}`);
    }
}

// Gozlemci dongusu yok: ceviri yazimi tekrar mutation uretse de sabitlenir,
// metin sonradan uygulamaca degisirse bir kez yeniden cevrilir.
function test_no_observer_loop() {
    const w = makeWorld('tr');
    w.i18n.setLanguage('en');
    const button = w.element('button', w.body, { attrs: { title: 'Kapat' } });
    const label = w.text('Tamam', button);
    w.append(w.body, button);
    const after = w.writes();
    w.flush();
    if (w.writes() !== after) throw new Error('kuyruk bosken yeni yazim oldu');
    label.data = 'Evet';
    w.flush();
    if (label.data !== 'Yes') throw new Error(`guncellenen metin cevrilmedi: ${label.data}`);
    if (w.writes() - after !== 2) throw new Error(`fazla yazim: ${w.writes() - after}`);
    w.i18n.setLanguage('tr');
    w.flush();
    if (label.data !== 'Evet' || button.getAttribute('title') !== 'Kapat') {
        throw new Error(`TR donusu bozuk: ${label.data} / ${button.getAttribute('title')}`);
    }
}

// Ana surec tablosu: dil degisince kopruye yollanir; '{0}' kalibi korunur.
function test_main_process_table() {
    const w = makeWorld('tr');
    w.i18n.setLanguage('en');
    const last = w.bridgeCalls[w.bridgeCalls.length - 1];
    if (!last || last.language !== 'en') throw new Error('ana surece EN bildirilmedi');
    const key = 'Alınamayan oyun tuşları: {0}';
    if (last.strings[key] !== 'Unavailable game keys: {0}') throw new Error('tepsi kalibi eksik');
    w.i18n.setLanguage('tr');
    const tr = w.bridgeCalls[w.bridgeCalls.length - 1];
    if (tr.language !== 'tr' || Object.keys(tr.strings).length) throw new Error('TR tablosu bos olmali');
}

const tests = [
    test_nested_content_not_translated,
    test_live_and_overlay_content,
    test_attributes_respect_content,
    test_no_observer_loop,
    test_main_process_table
];
let failed = 0;
for (const t of tests) {
    try { t(); console.log(`PASS ${t.name}`); }
    catch (e) { failed++; console.log(`FAIL ${t.name}: ${e.message}`); }
}
process.exit(failed ? 1 : 0);
