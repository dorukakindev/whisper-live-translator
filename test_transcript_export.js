'use strict';

const fs = require('fs'), vm = require('vm'), assert = require('assert');
const source = fs.readFileSync('templates/index.html','utf8');
const start = source.indexOf('        async function downloadTranscriptions()');
const end = source.indexOf('        // Yazarken:',start);
assert(start >= 0 && end > start);
function reply(transcriptions,ok=true) {return {ok,json:async()=>({transcriptions})};}
function world(fetch,format='txt') {
    const alerts=[], files=[], timers=new Map(); let blob, timer=0;
    const selector={value:format};
    const ctx=vm.createContext({fetch,Blob,AbortController,selectedModel:'medium',console:{error(){}},
        document:{getElementById:()=>selector,createElement:()=>({click(){files.push({name:this.download,blob});}})},
        URL:{createObjectURL(value){blob=value;return 'blob:fixture';},revokeObjectURL(){}},
        setTimeout(fn){timers.set(++timer,fn);return timer;},clearTimeout(id){timers.delete(id);},
        showAlert:(message,type)=>alerts.push({message,type})});
    vm.runInContext(source.slice(start,end),ctx);
    return {ctx,selector,alerts,files,timers};
}
const tests=[];
function test(name,fn){tests.push([name,fn]);}
test('HTTP/ag/JSON/sema hatasi bos gecmis gibi gosterilmez',async()=>{
    for(const fetch of [async()=>reply([{text:'fixture'}],false),async()=>({ok:true,json:async()=>null}),
        async()=>reply([null]),async()=>{throw Error('offline');},async()=>({ok:true,json:async()=>{throw Error('JSON');}})]){
        const w=world(fetch);await w.ctx.downloadTranscriptions();
        assert.strictEqual(w.files.length,0);
        assert.strictEqual(w.alerts.at(-1).type,'error');
        assert.notStrictEqual(w.alerts.at(-1).message,'İndirilecek kayıt yok');
    }
});
test('Gercekten bos gecmis dosya uretmez',async()=>{
    const w=world(async()=>reply([]));await w.ctx.downloadTranscriptions();
    assert.strictEqual(w.files.length,0);assert.strictEqual(w.alerts[0].message,'İndirilecek kayıt yok');
});
test('SRT eksik/null/bos/gecersiz zamanlarda sirali varsayilana doner',async()=>{
    const w=world(async()=>reply([{text:'Bir'}, {text:'Iki',start_seconds:null,end_seconds:null},
        {text:'Uc',start_seconds:'',end_seconds:''}, {text:'Dort',start_seconds:false,end_seconds:-2},
        {text:'Bes',start_seconds:12.345,end_seconds:14.5}]),'srt');
    await w.ctx.downloadTranscriptions();const text=await w.files[0].blob.text();
    for(const cue of ['00:00:00,000 --> 00:00:02,500','00:00:03,000 --> 00:00:05,500',
        '00:00:06,000 --> 00:00:08,500','00:00:09,000 --> 00:00:11,500','00:00:12,345 --> 00:00:14,500']) assert(text.includes(cue),cue);
});
test('Beklerken degisen format ilk indirme tercihini ezmez',async()=>{
    let finish;const pending=new Promise(resolve=>{finish=resolve;});const w=world(()=>pending,'txt');
    const download=w.ctx.downloadTranscriptions();w.selector.value='srt';
    finish(reply([{text:'Türkçe ı ş ğ',translation:'Çeviri'}]));await download;
    assert(w.files[0].name.endsWith('.txt'));const text=await w.files[0].blob.text();
    assert(text.includes('Türkçe ı ş ğ'));assert(text.includes('\r\n'));
});
test('JSON kayitlari ve Turkce metni korur',async()=>{
    const records=[{text:'İyi akşamlar',speaker_name:'Çağrı',translation:'Good evening'}];
    const w=world(async()=>reply(records),'json');await w.ctx.downloadTranscriptions();
    const saved=JSON.parse(await w.files[0].blob.text());assert.deepStrictEqual(saved.transcriptions,records);
});
test('Zaman asimi gorunur hatayla sonlanir',async()=>{
    const w=world((_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('timeout')))));
    const download=w.ctx.downloadTranscriptions();assert(w.timers.size>0);
    [...w.timers.values()][0]();await download;assert.strictEqual(w.files.length,0);
    assert.strictEqual(w.alerts.at(-1).type,'error');assert.strictEqual(w.timers.size,0);
});
(async()=>{let failures=0;for(const [name,fn] of tests){try{await fn();console.log('PASS',name);}catch(error){failures++;console.error('FAIL',name,error.message);}}
    if(failures)process.exitCode=1;})().catch(error=>{console.error(error);process.exitCode=1;});
