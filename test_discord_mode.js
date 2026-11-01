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
 // Pencereler: geç HTTP yanıtı yeni socket durumunu geri çeviremez.
 ctx.renderDiscordMode({discord_mode:true,discord_revision:1,instance_id:'epoch-a'});
 ctx.renderDiscordMode({discord_mode:false,discord_revision:2,instance_id:'epoch-a'});
 ctx.renderDiscordMode({discord_mode:true,discord_revision:1,instance_id:'epoch-a'});
 assert.equal(node('discordModeBtn').attrs['aria-pressed'],'false');
 ctx.renderDiscordMode({discord_mode:true,discord_revision:0,instance_id:'epoch-b'});
 assert.equal(node('discordModeBtn').attrs['aria-pressed'],'true');
 ctx.renderDiscordMode({discord_mode:false,discord_revision:3,instance_id:'epoch-a'});
 assert.equal(node('discordModeBtn').attrs['aria-pressed'],'true');
 // İkinci gerçek pencere aynı socket yayınlarını alır; A'nın geciken HTTP'si yalnız A'ya gelir.
 const secondButton={attrs:{},setAttribute(k,v){this.attrs[k]=v;}};
 const second=vm.createContext({document:{getElementById:id=>id==='discordModeBtn'?secondButton:null,addEventListener(){}},window:{}});
 vm.runInContext(fs.readFileSync('static/cockpit.js','utf8'),second);
 for(const settings of [{discord_mode:true,discord_revision:1,instance_id:'epoch-c'},{discord_mode:false,discord_revision:2,instance_id:'epoch-c'}]) {
   ctx.renderDiscordMode(settings);second.renderDiscordMode(settings);
 }
 ctx.renderDiscordMode({discord_mode:true,discord_revision:1,instance_id:'epoch-c'});
 assert.equal(secondButton.attrs['aria-pressed'],'false');assert.equal(node('discordModeBtn').attrs['aria-pressed'],'false');
 ctx._backendInstanceId='epoch-d';
 ctx.renderDiscordMode({discord_mode:true,discord_revision:0,instance_id:'epoch-d'});
 ctx.renderDiscordMode({discord_mode:false,discord_revision:999,instance_id:'unknown-old'});
 assert.equal(node('discordModeBtn').attrs['aria-pressed'],'true');
 // Aktif başka pencerenin sistem kaydı yerel sonraki mikrofon seçimini geçersiz kılar.
 node('captureModeSelect').value='mic';
 ctx.renderDiscordCaptureState({capturing:true,capture_mode:'system'});
 assert(!node('discordModeStatus').textContent.includes('mikrofonda etkin değil'));
 node('captureModeSelect').value='system';ctx.renderDiscordCaptureState({capturing:true,capture_mode:'mic'});
 assert(node('discordModeStatus').textContent.includes('mikrofonda etkin değil'));
 ctx.renderDiscordCaptureState({capturing:false,capture_mode:'mic'});
 assert(node('discordModeStatus').textContent.includes('Sonraki sistem sesi kaydı'));
 // GET veya JSON hiç tamamlanmasa da başarısız POST düğmeyi kilitlemez.
 ctx.hydrateRuntimeSettings=()=>{hydrated++;return new Promise(()=>{});};
 fail=true;await ctx.toggleDiscordMode();assert(!node('discordModeBtn').disabled);
 // Gerçek hydrate fonksiyonu: yanıt ve JSON sonsuza dek beklese de 10 sn sınırı var.
 for (const pendingJson of [false,true]) {
   let abortTimer, aborted=false, applied=0;
   const recovery=vm.createContext({AbortController, console:{error(){}},
     setTimeout(fn,ms){assert.equal(ms,10000);abortTimer=fn;return 1;},clearTimeout(){},
     applyRuntimeSettings(){applied++;},
     fetch:(_url,options)=>{options.signal.addEventListener('abort',()=>aborted=true);return pendingJson ? Promise.resolve({json:()=>new Promise(()=>{})}) : new Promise(()=>{});}
   });
   const from=html.indexOf('        async function hydrateRuntimeSettings()');
   vm.runInContext(html.slice(from,html.indexOf('        function focusSetupTarget(',from)),recovery);
   const recovering=recovery.hydrateRuntimeSettings();await Promise.resolve();abortTimer();await recovering;
   assert(aborted);assert.equal(applied,0);
 }
 const i18n=fs.readFileSync('static/i18n.js','utf8');
 for(const text of ['Discord modu açık; mikrofonda etkin değil.','Kuyruk (aktif ses hariç)','Atlanan ses','Discord modu değiştirilemedi.']) assert(i18n.includes(JSON.stringify(text)+': '),text);
 console.log('Discord modu: sunucu durumu, tarayıcı, çift tıklama, hata/zaman aşımı ve baskı metrikleri geçti');
})().catch(e=>{console.error(e);process.exitCode=1;});

