'use strict';

// Y10: bozuk config.json recovery — Store kurucusu SyntaxError firlatinca
// dosya .corrupt olarak korunur ve bir kez yeniden denenir; boylece kalici
// ayarlar (pencere/overlay konumu) sessizce olmez.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStoreWithRecovery } = require('./main_helpers');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wlt-y10-'));
const cfg = path.join(tmp, 'config.json');
const warns = [];
const warn = m => warns.push(m);
const backups = () => fs.readdirSync(tmp).filter(n => n.startsWith('config.json.corrupt-')).sort();
const dropBackups = () => backups().forEach(n => fs.rmSync(path.join(tmp, n)));

function fakeStoreFactory() {
    const calls = { n: 0 };
    return {
        calls,
        // Gercek Store davranisi: config bozuksa SyntaxError firlatir,
        // dosya tasindiysa (veya saglamsa) calisir.
        make() {
            calls.n += 1;
            if (fs.existsSync(cfg)) JSON.parse(fs.readFileSync(cfg, 'utf8'));
            fs.writeFileSync(cfg, '{}');  // gercek Store acilista dosyayi yaratir
            return { ok: true };
        },
    };
}

// 1) Bozuk config: .corrupt yedegi + yeniden deneme → canli store doner.
{
    fs.writeFileSync(cfg, '{"a":1,"b');  // truncate/crash yarim yazimi
    const f = fakeStoreFactory();
    const store = createStoreWithRecovery(f.make, () => cfg, warn);
    assert.ok(store && store.ok, 'bozuk config sonrasi store kurtarilamadi');
    assert.strictEqual(f.calls.n, 2, 'yeniden deneme yapilmadi');
    assert.strictEqual(backups().length, 1, 'bozuk dosya yedek olarak korunmadi');
    assert.ok(fs.existsSync(cfg), 'yeni config.json olusmadi');
    assert.ok(warns.some(m => m.includes('korundu')), 'kullanici bilgilendirilmedi');
}

// 2) Saglam config: tek denemede doner, dosya tasınmaz.
{
    fs.rmSync(cfg, { force: true }); dropBackups();
    fs.writeFileSync(cfg, '{"windowState":{"width":100}}');
    const f = fakeStoreFactory();
    const store = createStoreWithRecovery(f.make, () => cfg, null);
    assert.ok(store && store.ok);
    assert.strictEqual(f.calls.n, 1, 'saglam config gereksiz yeniden denedi');
    assert.strictEqual(backups().length, 0, 'saglam dosya tasindi');
}

// 3) Dosya yok + ilk deneme patliyor (Store modulu hatali vb.): null doner.
{
    fs.rmSync(cfg, { force: true }); dropBackups();
    const store = createStoreWithRecovery(() => { throw new Error('modul yok'); },
        () => cfg, null);
    assert.strictEqual(store, null, 'kurtarilamaz hata null dondurmeli (guard korur)');
}

// 4) Retry de patlarsa (orn. dosya tasindi ama Store hala bozuk): null.
{
    fs.writeFileSync(cfg, '{bozuk');
    const store = createStoreWithRecovery(() => { throw new SyntaxError('parse'); },
        () => cfg, null);
    assert.strictEqual(store, null);
    assert.strictEqual(backups().length, 1, 'ikinci hata sonrasi yedek kalmadi');
}

// 5) Izin hatasi veya saglam dosyada baska hata: dosya yerinde kalir.
for (const failure of [Object.assign(new Error('EPERM'), { code: 'EPERM' }), new SyntaxError('baska')]) {
    dropBackups();
    const healthy = '{"windowState":{"width":100}}';
    fs.writeFileSync(cfg, healthy);
    const store = createStoreWithRecovery(() => { throw failure; }, () => cfg, null);
    assert.strictEqual(store, null);
    assert.strictEqual(fs.readFileSync(cfg, 'utf8'), healthy, 'saglam dosya tasindi');
    assert.strictEqual(backups().length, 0);
}

// 6) Onceki yedekler ezilmez; en fazla 5 tutulur.
{
    dropBackups();
    for (let i = 0; i < 8; i += 1) {
        fs.writeFileSync(cfg, `{bozuk ${i}`);
        createStoreWithRecovery(fakeStoreFactory().make, () => cfg, null);
    }
    assert.strictEqual(backups().length, 5);
    const kept = backups().map(n => fs.readFileSync(path.join(tmp, n), 'utf8'));
    assert.ok(kept.includes('{bozuk 7') && kept.includes('{bozuk 6'), 'yeni yedekler korunmadi');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log('PASS test_corrupt_config_recovered');
console.log('PASS test_healthy_config_single_attempt');
console.log('PASS test_missing_store_returns_null');
console.log('PASS test_double_failure_returns_null');
console.log('PASS test_non_parse_errors_keep_healthy_file');
console.log('PASS test_backups_are_bounded');
