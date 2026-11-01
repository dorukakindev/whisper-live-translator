'use strict';
const assert = require('assert'), vm = require('vm'), fs = require('fs');
const nodes = {};
function node(id) { return nodes[id] ||= {textContent:'',hidden:false,disabled:false,value:'system',attrs:{},setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];}}; }
let requests=0, requested, resolveFetch, fail=false, hydrated=0, timer, cleared=0;
const ctx = vm.createContext({document:{getElementById:node,addEventListener(){}},window:{},AbortController,
 setTimeout:(fn,ms)=>{assert.equal(ms,10000);timer=fn;return 1;},clearTimeout:()=>cleared++,
 showAlert(){},hydrateRuntimeSettings:async()=>{hydrated++;},
 fetch:async(url,options)=>{assert.equal(url,'/api/discord_mode');requests++;requested=JSON.parse(options.body).enabled;if(fail) throw Error('offline');return await new Promise(resolve=>{resolveFetch=()=>resolve({ok:true,json:async()=>({success:true,settings:{discord_mode:requested}})});options.signal.addEventListener('abort',()=>{const e=Error('timeout');e.name='AbortError';resolve(Promise.reject(e));});});}
});
vm.runInContext(fs.readFileSync('static/cockpit.js','utf8'),ctx);
ctx.applyRuntimeSettings=s=>ctx.renderDiscordMode(s);
(async()=>{
 ctx.renderDiscordMode({discord_mode:false});
 const pending=ctx.toggleDiscordMode(); await ctx.toggleDiscordMode();assert.equal(requests,1);assert(node('discordModeBtn').disabled);assert.equal(node('discordModeBtn').attrs['aria-pressed'],'false');
 resolveFetch();await pending;assert.equal(node('discordModeBtn').attrs['aria-pressed'],'true');assert(!node('discordModeBtn').disabled);assert.equal(cleared,1);
 node('captureModeSelect').value='mic';ctx.renderDiscordMode();assert(node('discordModeStatus').textContent.includes('mikrofonda etkin değil'));
 node('captureModeSelect').value='system'; const disabling=ctx.toggleDiscordMode();resolveFetch();await disabling;assert.equal(requested,false);assert.equal(node('discordModeBtn').attrs['aria-pressed'],'false');
 fail=true;await ctx.toggleDiscordMode();assert.equal(hydrated,1);assert(!node('discordModeBtn').disabled);
 fail=false;const timeout=ctx.toggleDiscordMode();timer();await timeout;assert.equal(hydrated,2);assert(!node('discordModeBtn').disabled);
 vm.runInContext(fs.readFileSync('static/live-flow.js','utf8').slice(fs.readFileSync('static/live-flow.js','utf8').indexOf('function renderAudioPressure(')),ctx);
 ctx.renderAudioPressure({queued_audio_seconds:2.25,asr_rtf:1.4,dropped_audio_count:3,dropped_audio_seconds:4.5,overloaded:true});
 assert(node('audioPressureMetrics').textContent.includes('2.3'));assert(node('audioPressureMetrics').textContent.includes('1.40'));assert(node('audioPressureMetrics').textContent.includes('4.5'));assert(!node('audioPressureAdvice').hidden);
 ctx.renderAudioPressure({queued_audio_seconds:0,asr_rtf:null,dropped_audio_count:0,dropped_audio_seconds:0,overloaded:false});assert(node('audioPressureAdvice').hidden);assert(node('audioPressureMetrics').textContent.includes('—'));
 const html=fs.readFileSync('templates/index.html','utf8');
 const start=html.indexOf('        function syncSilenceSlider()');
 ctx.settings={silence_duration:1.2};node('adaptiveSilence').checked=true;
 vm.runInContext(html.slice(start,html.indexOf('        async function hydrateRuntimeSettings()',start)),ctx);
 ctx.renderDiscordMode({discord_mode:true});ctx.syncSilenceSlider();assert(node('silenceDuration').disabled);assert.equal(ctx.settings.silence_duration,1.2);
 node('captureModeSelect').value='mic';ctx.syncSilenceSlider();assert(!node('silenceDuration').disabled);
 node('captureModeSelect').value='system';ctx.renderDiscordMode({discord_mode:false});ctx.syncSilenceSlider();assert(!node('silenceDuration').disabled);assert.equal(ctx.settings.silence_duration,1.2);
 const i18n=fs.readFileSync('static/i18n.js','utf8');
 for(const text of ['Discord modu açık; mikrofonda etkin değil.','Kuyruk (aktif ses hariç)','Atlanan ses','Discord modu değiştirilemedi.']) assert(i18n.includes(JSON.stringify(text)+': '),text);
 console.log('Discord modu: sunucu durumu, tarayıcı, çift tıklama, hata/zaman aşımı ve baskı metrikleri geçti');
})().catch(e=>{console.error(e);process.exitCode=1;});

