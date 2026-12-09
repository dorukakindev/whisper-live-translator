'use strict';

// Y8: iki sekme/pencere (ayni origin → ayni localStorage) acikken birinin
// sozluk kaydini digerine 'storage' event'i tasir. Editor temizse yeni liste
// sessizce yansir; kullanici yaziyorsa (kirli) sessiz ezme yerine uyari.
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync('templates/index.html', 'utf8');
const start = html.indexOf("        // --- Terim/ceviri/okunus sozlugu");
const end = html.indexOf('        // --- Kalıp cevaplar', start);
assert(start >= 0 && end > start, 'glossary blok bulunamadi');

function makeCtx() {
    const listeners = {};
    const storageMap = new Map();
    const nodes = {
        glossaryEditor: { value: '' },
        glossaryCount: { textContent: '' },
        glossaryStatus: { textContent: '' },
    };
    const alerts = [];
    const fetchCalls = [];
    const ctx = vm.createContext({
        window: {
            addEventListener: (name, fn) => { listeners[name] = fn; },
        },
        document: { getElementById: id => nodes[id] || null },
        whisperStorage: {
            getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
            setItem: (k, v) => storageMap.set(k, String(v)),
            removeItem: k => storageMap.delete(k),
        },
        fetch: (url, opts) => {
            fetchCalls.push(JSON.parse(opts.body));
            return Promise.resolve({
                ok: true,
                json: async () => ({ success: true, entries: JSON.parse(opts.body).entries }),
            });
        },
        showAlert: (message, type) => alerts.push({ message, type }),
        JSON, console, Promise, Error, Array, String,
    });
    vm.runInContext(html.slice(start, end), ctx);
    return { ctx, listeners, nodes, storageMap, alerts, fetchCalls };
}

function fireStorage(listeners, key, newValue) {
    listeners.storage({ key, newValue });
}

(async () => {
    // 1) Temiz editor: baska pencere kaydetti → liste sessizce senkronlanir.
    {
        const { ctx, listeners, nodes, storageMap } = makeCtx();
        const first = [{ source: 'merhaba', target: 'hello', pronunciation: 'helo', lang: 'en' }];
        ctx.renderGlossaryEditor(first);
        assert.strictEqual(listeners.storage !== undefined, true, 'storage dinleyicisi takili');
        const incoming = [...first, { source: 'isim', target: 'name', pronunciation: 'neym', lang: 'en' }];
        fireStorage(listeners, 'whisperGlossaryV1', JSON.stringify(incoming));
        assert.ok(nodes.glossaryEditor.value.includes('isim | name'),
            'temiz editor yeni listeyi gostermedi');
        assert.ok(nodes.glossaryStatus.textContent.includes('2 terim etkin'),
            'durum satiri guncel sayimi gostermedi');
        assert.strictEqual(storageMap.size, 0,
            'senkron localStorage\'a geri yazmamali (yazan pencere zaten yazdi)');
    }

    // 2) Kirli editor: kullanici yaziyorsa ezilmez; uyari gosterilir.
    {
        const { ctx, listeners, nodes } = makeCtx();
        ctx.renderGlossaryEditor([{ source: 'a', target: 'b', pronunciation: '', lang: 'auto' }]);
        nodes.glossaryEditor.value = 'kullanici | yaziyor | su-an';
        fireStorage(listeners, 'whisperGlossaryV1',
            JSON.stringify([{ source: 'x', target: 'y', pronunciation: '', lang: 'en' }]));
        assert.strictEqual(nodes.glossaryEditor.value, 'kullanici | yaziyor | su-an',
            'kirli editor baska pencerenin listesiyle ezildi');
        assert.ok(nodes.glossaryStatus.textContent.includes('başka bir pencerede'),
            'kirli editore uyari yazilmadi');
    }

    // 3) Kaydedilen pencere kendi yazimini yansitir: saveGlossary sonrasi
    //    renderedText guncel kalmali (sonraki event tekrar senkronlayabilsin).
    {
        const { ctx, listeners, nodes, fetchCalls } = makeCtx();
        nodes.glossaryEditor.value = 'yeni | new | yen | en';
        await ctx.saveGlossary(false);
        assert.strictEqual(fetchCalls.length, 1, 'backend POST yapilmadi');
        const newer = [{ source: 'baska', target: 'other', pronunciation: '', lang: 'en' }];
        fireStorage(listeners, 'whisperGlossaryV1', JSON.stringify(newer));
        assert.ok(nodes.glossaryEditor.value.includes('baska | other'),
            'save sonrasi storage senkronu kirilmis');
    }

    // 4) Ilgisiz key ve bozuk JSON: dokunmaz, patlamaz.
    {
        const { ctx, listeners, nodes } = makeCtx();
        ctx.renderGlossaryEditor([{ source: 'a', target: 'b', pronunciation: '', lang: 'auto' }]);
        const before = nodes.glossaryEditor.value;
        fireStorage(listeners, 'whisperFavorites', '[]');
        fireStorage(listeners, 'whisperGlossaryV1', '{bozuk');
        assert.strictEqual(nodes.glossaryEditor.value, before, 'ilgisiz/bozuk event editoru bozdu');
    }

    // 5) Yeniden baslatma senkronu kayitli listeyi gonderir; editordeki yarim
    //    taslak gonderilmez, depoya yazilmaz ve kirli editor yeniden cizilmez.
    {
        const { ctx, nodes, storageMap, fetchCalls } = makeCtx();
        const saved = [{ source: 'kayitli', target: 'saved', pronunciation: '', lang: 'en' }];
        storageMap.set('whisperGlossaryV1', JSON.stringify(saved));
        ctx.renderGlossaryEditor(saved);
        nodes.glossaryEditor.value = 'yarim | tas';
        await ctx.saveGlossary(false, true);
        assert.deepStrictEqual(fetchCalls.at(-1).entries, saved, 'kayitli liste gitmeli');
        assert.strictEqual(nodes.glossaryEditor.value, 'yarim | tas', 'kirli taslak ezilmemeli');
        assert.deepStrictEqual(JSON.parse(storageMap.get('whisperGlossaryV1')), saved);
        assert.ok(html.includes('saveGlossary(false, true);'), 'restoreRuntimeSettings kayitli listeyi kullanmali');
    }
    console.log('PASS test_restart_sync_sends_saved_list');
    console.log('PASS test_clean_editor_syncs');
    console.log('PASS test_dirty_editor_warns_not_overwritten');
    console.log('PASS test_save_refreshes_sync_baseline');
    console.log('PASS test_unrelated_and_broken_events_ignored');
})().catch(err => { console.error('FAIL', err && err.stack || err); process.exit(1); });
