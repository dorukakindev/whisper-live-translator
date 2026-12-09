'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const html=fs.readFileSync('templates/index.html','utf8');
const between=(text,a,b)=>text.slice(text.indexOf(a),text.indexOf(b,text.indexOf(a)));
const nodes={};const node=id=>nodes[id] ||= {disabled:false,textContent:'',hidden:false};
const ctx=vm.createContext({console,window:{},document:{getElementById:node},
 _captureLifecycleGeneration:0,_resyncRequestGeneration:0,_backendInstanceId:'fx',_pageInitialized:false,
 _socketConnected:true,setTimeout:()=>0,clearTimeout(){},_captureSessionId:null,_lastEndedSession:null,isCapturing:false,isPaused:false,timerInterval:null,
 renderAiKeyStatus(){},updateSetupChecklist(){},renderDiscordCaptureState(){},renderPauseButton(){},
 updateStatus(){},startTimer(){},showAlert(){},endCaptureSession(){ctx.isCapturing=false;},
 hydrateTranscriptions:()=>new Promise(resolve=>ctx.historyResolve=resolve),
 fetch:async()=>({ok:true,json:async()=>({instance_id:'fx',capturing:true,session_id:8})})});
// Ayiklama yeniden deneme yardimcilarini (fetchResyncStatus/scheduleResyncRetry) da kapsar.
vm.runInContext(between(html,'        const RESYNC_MAX_RETRIES', '        function restoreRuntimeSettings()'),ctx);
(async()=>{
 const task=ctx.resyncAfterReconnect();await new Promise(setImmediate);
 assert.equal(ctx.isCapturing,true,'status must apply without waiting for history');
 ctx._captureLifecycleGeneration++;ctx.isCapturing=false;ctx.historyResolve();await task;
 assert.equal(ctx.isCapturing,false,'late history cannot resurrect stopped capture');
 ctx.hydrateTranscriptions=async()=>{};
 let resolveStatus;ctx.fetch=()=>new Promise(resolve=>resolveStatus=resolve);
 const stale=ctx.resyncAfterReconnect();ctx._captureLifecycleGeneration++;ctx.isCapturing=true;ctx._captureSessionId=9;
 resolveStatus({ok:true,json:async()=>({instance_id:'old',capturing:false})});
 ctx.fetch=async()=>({ok:true,json:async()=>({instance_id:'fx',capturing:false})});await stale;
 ctx.fetch=()=>new Promise(resolve=>resolveStatus=resolve);
 assert.equal(ctx._backendInstanceId,'fx','obsolete status cannot clear new backend/list');
 assert.equal(ctx._captureSessionId,9);
 let recovered=0;ctx.hydrateTranscriptions=async()=>{recovered++;};
 const historyRace=ctx.resyncAfterReconnect();ctx._captureLifecycleGeneration++;ctx.isCapturing=false;
 resolveStatus({ok:true,json:async()=>({instance_id:'fx',capturing:true,session_id:9})});await historyRace;
 assert.equal(recovered,1,'lifecycle race must still recover missed transcript history');
 assert.equal(ctx.isCapturing,false);
 const disconnected=ctx.resyncAfterReconnect();
 const disconnectCode=between(html,"            socket.on('disconnect', () => {", "            socket.on('model_download_progress'");
 const disconnect=vm.createContext({_resyncRequestGeneration:ctx._resyncRequestGeneration,
 socket:{on:(name,fn)=>{if(name==='disconnect')ctx.disconnectHandler=fn;}},_socketConnected:true,
 document:{getElementById:()=>null},cancelCaptureStartRetries(){},updateStatus(){},stopTimer(){},
 clearPartialPreview(){},invalidateReplyCockpit(){},invalidateAiChat(){},updateCockpitStatus(){},showAlert(){}});
 vm.runInContext(disconnectCode,disconnect);ctx.disconnectHandler();
 ctx._resyncRequestGeneration=disconnect._resyncRequestGeneration;
 resolveStatus({ok:true,json:async()=>({instance_id:'fx',capturing:true,session_id:10})});await disconnected;
 assert.equal(ctx.isCapturing,false,'status after disconnect cannot restart capturing UI');
 assert.equal(recovered,1,'disconnected request cannot initiate history recovery');
 let statusCalls=0,configRestores=0,epochHistory=0;
 Object.assign(ctx,{_backendInstanceId:'epoch-A',_pageInitialized:true,_configSyncedInstanceId:'epoch-A',
 _hydrationGeneration:0,seenTranscriptionIds:new Set(),ownMicPendingIds:new Set(),EMPTY_STATE_HTML:'empty',
 invalidateTranscriptSearch(){},resetSpeakerSummary(){},restoreRuntimeSettings(){configRestores++;},
 hydrateTranscriptions:async()=>{assert.equal(ctx._backendInstanceId,'epoch-B');epochHistory++;},
 fetch:()=>{statusCalls++;return statusCalls===1?new Promise(resolve=>resolveStatus=resolve):Promise.resolve({ok:true,json:async()=>({instance_id:'epoch-B',capturing:false})});}});
 const epochRace=ctx.resyncAfterReconnect();ctx._captureLifecycleGeneration++;ctx.isCapturing=true;ctx._captureSessionId=1;
 resolveStatus({ok:true,json:async()=>({instance_id:'epoch-B',capturing:false})});await epochRace;
 assert.equal(ctx._backendInstanceId,'epoch-B');assert.equal(epochHistory,1);assert.equal(configRestores,1);
 assert.equal(ctx._captureSessionId,1);assert.equal(ctx.isCapturing,true);assert(statusCalls<=2);
 console.log('PASS reconnect lifecycle/history/disconnect and restarted epoch ownership');
})().catch(e=>{console.error(e);process.exitCode=1;});
const speakerFixture={require,console,process};
vm.runInNewContext(fs.readFileSync('test_speaker_turns.js','utf8')+'\nglobalThis.fixture={world};',speakerFixture);
const w=speakerFixture.fixture.world(),row=w.row(1,'Old text');
w.ctx.applySpeakerIdentification({id:1,speaker_id:'a',speaker_name:'Ada',speaker_version:2});
w.ctx.applySpeakerName('a','New name');
w.ctx.applyTranscriptCorrection({id:1,text:'Corrected text',revision:1,speaker_id:'a',speaker_name:'Old name',speaker_version:2,speaker_manual:true});
assert.equal(row.dataset.speakerId,'a','text correction must retain canonical speaker');
assert.equal(w.ctx.speakers.a.count,1);assert.equal(w.ctx.speakers.a.name,'New name');
assert.equal(row._speakerAssignment.speaker_manual,true);
assert.equal(row.querySelector('.speaker-label').textContent,'New name');
console.log('PASS correction retains speaker count, manual identity and newer name');
// Daha yeni manuel atama eski düzeltme snapshot'ıyla geri alınamaz.
w.ctx.applySpeakerIdentification({id:1,revision:1,speaker_id:'b',speaker_name:'Bora',speaker_version:4,speaker_manual:true});
w.ctx.applyTranscriptCorrection({id:1,text:'Second correction',revision:2,speaker_id:'a',speaker_name:'Old name',speaker_version:2});
assert.equal(row.dataset.speakerId,'b');assert.equal(w.ctx.speakers.b.count,1);assert.equal(w.ctx.speakers.a.count,0);
assert.equal(row.dataset.speakerVersion,'4');assert.equal(row._speakerAssignment.speaker_manual,true);
w.ctx.applyTranscriptCorrection({id:1,text:'Unknown correction',revision:3,speaker_id:null,speaker_version:5});
assert.equal(row.dataset.speakerId,undefined);assert.equal(w.ctx.speakers.b.count,0);
assert.equal(row.querySelector('.speaker-turns'),null);
// Budanmis satirin gec duzeltme olayi metin haritasini geri doldurmamali.
w.ctx.applyTranscriptCorrection({id:99,text:'Pruned row',revision:1});
assert.equal(Object.hasOwn(w.ctx.transcriptionTexts,'99'),false);
assert.equal(Object.hasOwn(w.ctx.window._transcriptRevisions,'99'),false);
const pressureNodes={audioPressureMetrics:{},audioPressureAdvice:{}};
const pressure=vm.createContext({window:{},document:{getElementById:id=>pressureNodes[id]}});
vm.runInContext(fs.readFileSync('static/live-flow.js','utf8').split('function renderAudioPressure(')[1].replace(/^/, 'function renderAudioPressure('),pressure);
const metrics={audio_budget_seconds:8,coalesced_audio_count:3,coalesced_call_count:2,queued_audio_seconds:4,asr_rtf:0.5,dropped_audio_count:0,dropped_audio_seconds:0};
pressure.renderAudioPressure(metrics);
assert(pressureNodes.audioPressureMetrics.textContent.includes('Ses bütçesi: 8.0 s'));
assert(pressureNodes.audioPressureMetrics.textContent.includes('Birleştirme (ses/işlem): 3 / 2'));
const dictionaries={ 'Ses bütçesi':'Audio budget','Birleştirme (ses/işlem)':'Merges (audio/operations)'};
pressure.window.uiText=value=>dictionaries[value]||value;pressure.renderAudioPressure(metrics);
assert(pressureNodes.audioPressureMetrics.textContent.includes('Audio budget: 8.0 s'));
assert(pressureNodes.audioPressureMetrics.textContent.includes('Merges (audio/operations): 3 / 2'));
console.log('PASS newer assignment/unknown correction and TR/EN queue budget/merge operations');
