'use strict';

// Ad kaydi basarisizsa onaylanmamis deger yerel konusmaciya yazilmamali.
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const html = fs.readFileSync('templates/index.html', 'utf8');
const start = html.indexOf('        // Konuşmacı adını güncelle');
const end = html.indexOf('        // DeepL API Key kaydet', start);
assert(start >= 0 && end > start);
function reply(body = {success:true}, ok = true) {return {ok, json:async()=>body};}
function deferred() {let resolve; const promise = new Promise(r => {resolve = r;}); return {promise,resolve};}
function world(fetch) {
    const alerts = [], timers = new Map();
    let timer = 0, renders = 0;
    const ctx = vm.createContext({
        speakers: {'1':{name:'Eski ad'},'2':{name:'Ikinci ad'}}, _speakerNameRequests:new Map(),
        fetch, AbortController, showAlert:(message,type)=>alerts.push({message,type}),
        renderSpeakerSummary() {renders++;},
        document: {querySelectorAll: () => []},
        setTimeout(fn) {timers.set(++timer,fn); return timer;}, clearTimeout(id) {timers.delete(id);},
    });
    const helperStart = html.indexOf('        function applySpeakerName(');
    const helperEnd = html.indexOf('        function renderSpeakerSummary(', helperStart);
    vm.runInContext(html.slice(helperStart, helperEnd), ctx);
    vm.runInContext(html.slice(start,end),ctx);
    return {ctx,alerts,timers,get renders(){return renders;}};
}
const tests = [];
function test(name,fn) {tests.push([name,fn]);}

test('HTTP/JSON/ag reddi eski adi korur ve hata gosterir', async () => {
    for (const fetch of [async()=>reply({success:true},false),async()=>reply({success:false}),
        async()=>reply(null),async()=>{throw Error('offline');},
        async()=>({ok:true,json:async()=>{throw Error('JSON');}})]) {
        const w = world(fetch);
        await w.ctx.updateSpeakerName('1','Yeni ad');
        await new Promise(setImmediate);
        assert.strictEqual(w.ctx.speakers['1'].name,'Eski ad');
        assert.strictEqual(w.alerts.at(-1).type,'error');
        assert.strictEqual(w.ctx._speakerNameRequests.size,0);
        assert.strictEqual(w.timers.size,0);
    }
});
test('Ad sunucuyla ayni kirpilir; onaydan once yerel veri degismez', async () => {
    const pending = deferred();
    let payload;
    const w = world((_url,options)=>{payload=JSON.parse(options.body);return pending.promise;});
    const save = w.ctx.updateSpeakerName('1','  '+ '😀'.repeat(90)+'  ');
    assert.strictEqual(w.ctx.speakers['1'].name,'Eski ad');
    assert.strictEqual(Array.from(payload.name).length,80);
    pending.resolve(reply());
    await save;
    assert.strictEqual(w.ctx.speakers['1'].name,payload.name);
    let calls = 0;
    w.ctx.fetch=async()=>{calls++;return reply();};
    await w.ctx.updateSpeakerName('1','  ');
    assert.strictEqual(calls,0);
});
test('Ayni konusmacida tekrar yazma engellenir; diger konusmaci beklemez', async () => {
    const pending = [deferred(),deferred()];
    let calls = 0;
    const w = world(()=>pending[calls++].promise);
    const first = w.ctx.updateSpeakerName('1','Bir');
    await w.ctx.updateSpeakerName('1','Iki');
    assert.strictEqual(calls,1);
    const other = w.ctx.updateSpeakerName('2','Uc');
    assert.strictEqual(calls,2);
    pending.forEach(p=>p.resolve(reply()));
    await Promise.all([first,other]);
    assert.strictEqual(w.ctx.speakers['1'].name,'Bir');
    assert.strictEqual(w.ctx.speakers['2'].name,'Uc');
});
test('Sifirlama/yeniden olusma sonrasi eski yanit yeni konusmaciyi ezmez', async () => {
    const pending = deferred();
    const w = world(()=>pending.promise);
    const save = w.ctx.updateSpeakerName('1','Gecikmis');
    w.ctx.speakers = {'1':{name:'Yeni oturum'}};
    pending.resolve(reply());
    await save;
    assert.strictEqual(w.ctx.speakers['1'].name,'Yeni oturum');
});
test('Zaman asimi kilidi temizler; tekrar deneme basarilidir', async () => {
    const w = world((_url,{signal})=>new Promise((_resolve,reject)=>{
        signal.addEventListener('abort',()=>reject(Error('timeout')));
    }));
    const save = w.ctx.updateSpeakerName('1','Yeni');
    assert(w.timers.size > 0);
    [...w.timers.values()][0]();
    await save;
    assert.strictEqual(w.ctx.speakers['1'].name,'Eski ad');
    assert.strictEqual(w.ctx._speakerNameRequests.size,0);
    w.ctx.fetch=async()=>reply();
    await w.ctx.updateSpeakerName('1','Yeni');
    assert.strictEqual(w.ctx.speakers['1'].name,'Yeni');
});
test('Beklerken gelen daha yeni socket adi eski HTTP onayiyla ezilmez', async () => {
    const pending = deferred();
    const w = world(()=>pending.promise);
    const save = w.ctx.updateSpeakerName('1','Yerel istek');
    w.ctx.speakers['1'].name='Diger pencerenin adi';
    pending.resolve(reply());
    await save;
    assert.strictEqual(w.ctx.speakers['1'].name,'Diger pencerenin adi');
});

(async()=>{
    let failures=0;
    for (const [name,fn] of tests) {
        try {await fn();console.log('PASS',name);}
        catch(error) {failures++;console.error('FAIL',name,error.message);}
    }
    if(failures) process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
