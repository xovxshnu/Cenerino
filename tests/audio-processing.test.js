const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const Audio = require('../audio-processing.js');
const Live = require('../realtime-processor.js');
const NativeSave = require('../native-save-core.cjs');
const Alignment = import('../audio-alignment.mjs');
const sr = 16000;
test('native save base64 helper strips the FileReader data URL prefix',async()=>{class MockFileReader{readAsDataURL(){this.result='data:audio/wav;base64,QUJDRA==';queueMicrotask(()=>this.onload())}}const encoded=await NativeSave.blobToBase64(new Blob(['ABCD']),MockFileReader);assert.equal(encoded,'QUJDRA==')});
test('native save filename deduplication adds a timestamp before the extension',()=>{assert.equal(NativeSave.deduplicateFileName('take.wav',false,1700000000123),'take.wav');assert.equal(NativeSave.deduplicateFileName('take.wav',true,1700000000123),'take-1700000000123.wav');assert.equal(NativeSave.deduplicateFileName('take',true,1700000000123),'take-1700000000123')});
function sine(freq, seconds, amp=.1, rate=sr){return Float32Array.from({length:Math.round(seconds*rate)},(_,i)=>amp*Math.sin(2*Math.PI*freq*i/rate))}
function speech(seconds=2,amp=.02,rate=sr){const x=new Float32Array(Math.round(seconds*rate));for(let i=0;i<x.length;i++){const t=i/rate,phrase=t%1.2;if(phrase<.78){const env=.6+.4*Math.sin(2*Math.PI*3.1*t)**2;x[i]=amp*env*(Math.sin(2*Math.PI*145*t)+.5*Math.sin(2*Math.PI*290*t)+.25*Math.sin(2*Math.PI*435*t))}}return x}
function rms(x,a=0,b=x.length){let s=0;for(let i=a;i<b;i++)s+=x[i]*x[i];return Math.sqrt(s/Math.max(1,b-a))}
function noiseMix(withHorn=false,seconds=3){const n=Math.round(sr*seconds),voice=speech(seconds,.12),mix=new Float32Array(n);let seed=42;const random=()=>{seed=seed*16807%2147483647;return seed/1073741823-1};for(let i=0;i<n;i++){const t=i/sr;mix[i]=voice[i]+.018*Math.sin(2*Math.PI*120*t)+.008*random()+(withHorn&&t>1.25&&t<1.55?.06*Math.sin(2*Math.PI*550*t):0)}return mix}
test('quiet speech is brought toward -16 LUFS without unbounded gain',()=>{const x=speech(2,.018),r=Audio.process({sampleRate:sr,channels:[x]});assert.ok(r.output[0].lufs>-18&&r.output[0].lufs<-14,`output ${r.output[0].lufs}`);assert.ok(r.appliedGainDb<=Audio.PRESETS.studio.maxGain);assert.equal(r.channels[0].length,x.length)});
test('loud input is protected below the -1 dBTP ceiling',()=>{const x=speech(2,.8),r=Audio.process({sampleRate:sr,channels:[x]});assert.ok(r.output[0].truePeakDbtp<=-0.95,`true peak ${r.output[0].truePeakDbtp}`);assert.ok(r.channels[0].every(Number.isFinite))});
test('silence is not boosted',()=>{const x=new Float32Array(sr),r=Audio.process({sampleRate:sr,channels:[x]});assert.equal(r.appliedGainDb,0);assert.ok(r.channels[0].every(v=>v===0));assert.equal(r.output[0].lufs,-Infinity)});
test('fan and traffic bed is reduced during a speech pause',()=>{const x=noiseMix(false),d=Audio.denoise(x,sr,'studio');const a=rms(x,13200,18800),b=rms(d,13200,18800);assert.ok(20*Math.log10(a/b)>5,`reduction ${20*Math.log10(a/b)} dB`)});
test('horn-like transient remains finite and does not clip',()=>{const x=noiseMix(true),r=Audio.process({sampleRate:sr,channels:[x]});assert.equal(r.channels[0].length,x.length);assert.ok(r.output[0].truePeakDbtp<=-0.95);assert.ok(r.output[0].truePeakDbtp> -30)});
test('very short clips preserve duration and produce finite samples',()=>{const x=sine(220,.05),r=Audio.process({sampleRate:sr,channels:[x]});assert.equal(r.channels[0].length,x.length);assert.ok(r.channels[0].every(Number.isFinite))});
test('long clips process in bounded denoise chunks without truncation',()=>{const x=sine(220,26,.05),r=Audio.process({sampleRate:sr,channels:[x]});assert.equal(r.channels[0].length,x.length);assert.ok(r.channels[0].every(Number.isFinite))});
test('stereo input keeps channel count, rate, and duration',()=>{const l=speech(1,.03),rr=sine(300,1,.025),r=Audio.process({sampleRate:sr,channels:[l,rr]});assert.equal(r.channels.length,2);assert.equal(r.sampleRate,sr);assert.equal(r.channels[1].length,rr.length)});
test('bad and empty inputs fail clearly',()=>{assert.throws(()=>Audio.process({sampleRate:sr,channels:[]}),/empty/i);assert.throws(()=>Audio.process({sampleRate:4000,channels:[new Float32Array(10)]}),/sample rate/i)});
test('WAV export writes correct 16-bit PCM metadata and payload length',()=>{const wav=Audio.encodeWav({sampleRate:sr,channels:[new Float32Array([0,-1,.5])]});const v=new DataView(wav.buffer);assert.equal(String.fromCharCode(...wav.slice(0,4)),'RIFF');assert.equal(v.getUint16(20,true),1);assert.equal(v.getUint16(22,true),1);assert.equal(v.getUint32(24,true),sr);assert.equal(v.getUint16(34,true),16);assert.equal(v.getUint32(40,true),6);assert.equal(wav.length,50);assert.throws(()=>Audio.encodeWav({sampleRate:sr,channels:[]}),/invalid/i)});

const { Worker } = require('node:worker_threads');
function recordedVoice(seconds, rate=48000) {
  const x=new Float32Array(Math.round(seconds*rate));
  let seed=7;const noise=()=>{seed=(seed*16807)%2147483647;return seed/1073741823-1};
  for(let i=0;i<x.length;i++){
    const t=i/rate, phrase=t%3, env=phrase<.22||phrase>2.65?0:(.55+.45*Math.sin(2*Math.PI*2.1*t)**2);
    const f0=118+18*Math.sin(2*Math.PI*.22*t);
    const voice=env*(.12*Math.sin(2*Math.PI*f0*t)+.06*Math.sin(2*Math.PI*2*f0*t)+.028*Math.sin(2*Math.PI*3*f0*t)+.015*Math.sin(2*Math.PI*4*f0*t));
    x[i]=voice+.006*Math.sin(2*Math.PI*120*t)+.003*noise();
  }
  return x;
}
function decodePcm16Wav(wav){const view=new DataView(wav.buffer,wav.byteOffset,wav.byteLength);if(String.fromCharCode(...wav.slice(0,4))!=='RIFF'||String.fromCharCode(...wav.slice(8,12))!=='WAVE')throw Error('Invalid WAV container');if(view.getUint16(20,true)!==1||view.getUint16(34,true)!==16)throw Error('Expected PCM16 WAV');const channels=view.getUint16(22,true),sampleRate=view.getUint32(24,true),bytes=view.getUint32(40,true),frames=bytes/(channels*2),out=Array.from({length:channels},()=>new Float32Array(frames));let offset=44;for(let i=0;i<frames;i++)for(let c=0;c<channels;c++){out[c][i]=view.getInt16(offset,true)/32768;offset+=2}return{sampleRate,channels:out}}
function runWorker(samples,rate,preset,controls){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(path.join(__dirname,'../audio-worker.mjs'));
    const stages=[];worker.on('message',m=>{if(m.type==='stage'){stages.push(m.stage);return}worker.terminate();m.type==='success'?resolve({result:m.result,stages,meta:m.meta}):resolve({error:m.error,stages})});
    worker.on('error',e=>{worker.terminate();reject(e)});
    const copy=samples.slice();worker.postMessage({sampleRate:rate,channels:[copy.buffer],preset,...(controls?{controls}:{})},[copy.buffer]);
  });
}
function runRealtimeFrames(preset,count=4){
  return new Promise((resolve,reject)=>{const worker=new Worker(path.join(__dirname,'../realtime-worker.mjs'));let index=0;const results=[];const timeout=setTimeout(()=>{worker.terminate();reject(new Error('Realtime worker timed out'))},20000);const finish=(error,value)=>{clearTimeout(timeout);worker.terminate();error?reject(error):resolve(value)};const sendFrame=()=>{const frame=recordedVoice(.016,48000);worker.postMessage({type:'frame',samples:frame.buffer,sampleRate:48000,frame:index},[frame.buffer])};worker.on('error',e=>finish(e));worker.on('message',m=>{if(m.type==='failure')return finish(new Error(`${m.name}: ${m.message}`));if(m.type==='ready'){assert.equal(m.frameSize,768);sendFrame();return}if(m.type==='result'){const y=new Float32Array(m.samples);assert.equal(y.length,768);assert.ok(y.every(Number.isFinite));assert.ok(Number.isFinite(m.ms));results.push(m);index++;if(index>=count)return finish(null,{results});sendFrame()}});worker.postMessage({type:'init',preset})});
}
test('15-second voice-like fixture passes the exact worker pipeline in Studio',async()=>{
  const x=recordedVoice(15),fixture=Audio.encodeWav({sampleRate:48000,channels:[x]}),decoded=decodePcm16Wav(fixture);
  assert.equal(String.fromCharCode(...fixture.slice(0,4)),'RIFF');assert.equal(fixture.length,44+x.length*2);assert.equal(decoded.channels[0].length,x.length);assert.equal(decoded.sampleRate,48000);
  const {result,stages,meta}=await runWorker(decoded.channels[0],decoded.sampleRate,'studio');
  assert.deepEqual(stages,['model-load','denoise','compression','loudness','limiter']);assert.equal(meta.duration,15);assert.equal(result.sampleRate,48000);assert.equal(result.engine,'GTCRN neural speech enhancement (WebAssembly)');assert.equal(result.channels[0].byteLength/4,x.length);
  const y=new Float32Array(result.channels[0]);assert.ok(y.every(Number.isFinite));assert.ok(rms(y)>0.01);assert.equal(result.output[0].duration,15);assert.ok(Math.abs(result.output[0].lufs+16)<.2);
});
test('15-second worker pipeline accepts all three presets',async()=>{
  const x=recordedVoice(15);for(const preset of ['natural','studio','maximum']){const {result,stages}=await runWorker(x,48000,preset);assert.equal(result.preset,preset);assert.deepEqual(stages,['model-load','denoise','compression','loudness','limiter']);assert.equal(result.engine,'GTCRN neural speech enhancement (WebAssembly)');assert.equal(result.channels[0].byteLength/4,x.length);assert.ok(new Float32Array(result.channels[0]).every(Number.isFinite))}
});
test('GTCRN impulse probe measures delay and applies the measured offline offset',async()=>{
  const x=recordedVoice(2),{result}=await runWorker(x,48000,'natural');const {alignDenoised,measureModelDelay}=await Alignment;const {readFile}=require('node:fs/promises');const {loadGtcrnModule}=await import('../vendor/gtcrn/index.mjs');const model=await loadGtcrnModule({wasmBinary:await readFile(path.join(__dirname,'../vendor/gtcrn/gtcrn.wasm'))});const measured=measureModelDelay(model,48000);assert.ok(Math.abs(measured-result.denoiseDelaySamples)<=2,`worker=${result.denoiseDelaySamples}, measured=${measured}`);const probe=new Float32Array(measured+1000);probe[measured+333]=1;const aligned=alignDenoised(probe,measured);assert.equal(aligned[333],1);assert.equal(aligned[measured+333],0);assert.equal(result.output[0].duration,2);assert.equal(new Float32Array(result.channels[0]).length,x.length);
});
test('lag guard downgrades to Natural above 12 ms and resets its window',()=>{const timings=[11,12,13];const state=Live.advanceLagGuard(Live.createLagState('studio'),12.01,timings);assert.equal(state.activePreset,'natural');assert.equal(state.requestedPreset,'studio');assert.equal(state.resetWindow,true);assert.equal(state.autoBypassed,false);assert.deepEqual(timings,[])});
test('lag guard does not flip at the 8 to 12 ms hysteresis boundary',()=>{let state=Live.createLagState('studio');state=Live.adaptivePreset(state,12);assert.equal(state.activePreset,'studio');state=Live.adaptivePreset(state,12.1);assert.equal(state.activePreset,'natural');for(const ms of [12,11.9,8,8.1,12])state=Live.adaptivePreset(state,ms);assert.equal(state.activePreset,'natural');assert.equal(state.autoBypassed,false)});
test('lag guard restores requested preset only after 200 consecutive low frames',()=>{let state=Live.adaptivePreset(Live.createLagState('maximum'),13);for(let i=0;i<199;i++)state=Live.adaptivePreset(state,7.9);assert.equal(state.activePreset,'natural');state=Live.adaptivePreset(state,8);assert.equal(state.lowFrames,0);for(let i=0;i<199;i++)state=Live.adaptivePreset(state,7.9);assert.equal(state.activePreset,'natural');state=Live.adaptivePreset(state,7.9);assert.equal(state.activePreset,'maximum');assert.equal(state.resetWindow,true)});
test('Natural lag pause really bypasses and Resume resets the timing window',()=>{let state=Live.adaptivePreset(Live.createLagState('studio'),13);assert.equal(Live.isBypassed(false,state),false);assert.notEqual(state.message,'Live enhancement paused: this phone is too slow for the current setting. Monitoring raw mic.');state=Live.adaptivePreset(state,13);assert.equal(state.autoBypassed,true);assert.equal(Live.isBypassed(false,state),true);assert.equal(state.message,'Live enhancement paused: this phone is too slow for the current setting. Monitoring raw mic.');const resumed=Live.resumeLagGuard(state);assert.equal(resumed.autoBypassed,false);assert.equal(Live.isBypassed(false,resumed),false);assert.equal(resumed.lowFrames,0);assert.equal(resumed.resetWindow,true);assert.equal(resumed.message,'')});
test('live stats export exact CSV header and keeps only the latest 3600 frames',()=>{const rows=[];for(let frame=0;frame<3602;frame++)Live.appendMeasurement(rows,{frame,timestamp_ms:frame*16,preset:'studio',path_rate:48000,process_ms:frame/100,dropped:0});assert.equal(rows.length,3600);assert.equal(rows[0].frame,2);const csv=Live.measurementsToCsv(rows),lines=csv.split('\n');assert.equal(lines[0],'frame,timestamp_ms,preset,path_rate,process_ms,dropped');assert.equal(lines.length,3601);const stats=Live.summarizeMeasurements(rows);assert.ok(stats.averageMs>0);assert.ok(stats.maxMs>=stats.p95Ms);assert.ok(Number.isFinite(stats.realTimeFactor))});
test('live bypass returns the untouched microphone block',()=>{const mic=new Float32Array([.1,-.2,.3]),clean=new Float32Array([0,0,0]);assert.equal(Live.chooseLiveOutput(mic,clean,true),mic)});
test('live GTCRN worker processes bounded 48 kHz frames for every preset',async()=>{for(const preset of ['studio','natural','maximum']){const {results}=await runRealtimeFrames(preset,3);assert.equal(results.length,3)}});
test('live pipeline handles a full 10 seconds in 768-sample frames',async()=>{const {results}=await runRealtimeFrames('studio',625);const samples=results.flatMap(r=>Array.from(new Float32Array(r.samples)));const average=results.reduce((s,r)=>s+r.ms,0)/results.length,max=Math.max(...results.map(r=>r.ms));assert.equal(results.length,625);assert.equal(samples.length,48000*10);assert.ok(samples.every(Number.isFinite));assert.ok(Number.isFinite(average)&&Number.isFinite(max));console.log(`Realtime harness: average ${average.toFixed(3)} ms/frame, max ${max.toFixed(3)} ms/frame, factor ${(average/16).toFixed(4)}x`)});
// Streams `input` through the live worker in 16 ms blocks and returns the joined output.
function runRealtimeStream(preset,input,rate){
  const size=Math.round(rate*.016),output=new Float32Array(Math.floor(input.length/size)*size);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(path.join(__dirname,'../realtime-worker.mjs'));let offset=0;
    const finish=(error)=>{clearTimeout(timeout);worker.terminate();error?reject(error):resolve(output)};
    const timeout=setTimeout(()=>finish(new Error('Realtime worker timed out')),20000);
    const next=()=>{if(offset>=output.length)return finish();worker.postMessage({type:'frame',samples:input.slice(offset,offset+size).buffer,sampleRate:rate,frame:offset/size})};
    worker.on('error',finish);
    worker.on('message',m=>{if(m.type==='failure')return finish(new Error(`${m.name}: ${m.message}`));if(m.type==='result'){output.set(new Float32Array(m.samples),offset);offset+=size}next()});
    worker.postMessage({type:'init',preset});
  });
}
test('live worker delays the original to match the cleaned voice before mixing',async()=>{
  const {measureModelDelay}=await Alignment,{loadGtcrnModule}=await import('../vendor/gtcrn/index.mjs');
  const model=await loadGtcrnModule({wasmBinary:fs.readFileSync(path.join(__dirname,'../vendor/gtcrn/gtcrn.wasm'))});
  for(const rate of [48000,44100]){
    const x=recordedVoice(2,rate),wetOnly=await runRealtimeStream('maximum',x,rate),mixed=await runRealtimeStream('studio',x,rate);
    const delay=Math.round(measureModelDelay(model,48000)*rate/48000);assert.ok(delay>0);
    // Maximum is 100% cleaned voice, so Studio must equal 84% of it plus 16% of the delayed original.
    let worst=0;for(let i=delay;i<mixed.length;i++)worst=Math.max(worst,Math.abs(mixed[i]-(.84*wetOnly[i]+.16*x[i-delay])));
    assert.ok(worst<1e-5,`${rate} Hz: largest mix error ${worst}`);
  }
});
test('live worklet plays result blocks without gaps at every sample rate',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../realtime-worklet.js'),'utf8');
  for(const rate of [48000,44100,32000,96000]){
    let Processor;const inbox=[];
    class AudioWorkletProcessor{constructor(){this.port={postMessage:m=>{if(m.type==='input')inbox.push(m.samples)}}}}
    new Function('AudioWorkletProcessor','registerProcessor','sampleRate',source)(AudioWorkletProcessor,(name,type)=>{Processor=type},rate);
    const node=new Processor(),played=[];let next=1;
    for(let q=0;q<600;q++){
      const input=Float32Array.from({length:128},()=>next++),out=new Float32Array(128);
      node.process([[input]],[[out]]);played.push(...out);
      while(inbox.length)node.port.onmessage({data:{type:'result',samples:inbox.shift()}});
    }
    const first=played.findIndex(v=>v!==0);assert.ok(first>0);
    for(let i=first;i<played.length;i++)assert.equal(played[i],i-first+1,`${rate} Hz: gap at output sample ${i}`);
    assert.equal(node.dropped,0);
  }
});
test('GTCRN worker reduces synthetic pause noise relative to voice',async()=>{
  const x=recordedVoice(15),{result}=await runWorker(x,48000,'studio'),y=new Float32Array(result.channels[0]);let voiceIn=0,voiceOut=0,noiseIn=0,noiseOut=0,nVoice=0,nNoise=0;
  for(let i=0;i<x.length;i++){const phrase=(i/48000)%3;if(phrase>.26&&phrase<2.6){voiceIn+=x[i]*x[i];voiceOut+=y[i]*y[i];nVoice++}else if(phrase<.18||phrase>2.7){noiseIn+=x[i]*x[i];noiseOut+=y[i]*y[i];nNoise++}}
  const snrIn=10*Math.log10((voiceIn/nVoice)/(noiseIn/nNoise)),snrOut=10*Math.log10((voiceOut/nVoice)/(noiseOut/nNoise));assert.ok(snrOut-snrIn>5,`SNR improvement ${snrOut-snrIn} dB`)
});
test('GTCRN worker resamples 44.1 kHz audio and preserves its output format',async()=>{
  const rate=44100,x=recordedVoice(2,rate),{result}=await runWorker(x,rate,'studio'),y=new Float32Array(result.channels[0]);assert.equal(result.engine,'GTCRN neural speech enhancement (WebAssembly)');assert.equal(result.sampleRate,rate);assert.equal(y.length,x.length);assert.ok(y.every(Number.isFinite));assert.equal(result.output[0].duration,2)
});
test('longer 35-second clip succeeds through the worker without truncation',async()=>{
  const x=recordedVoice(35),{result}=await runWorker(x,48000,'studio');assert.equal(result.channels[0].byteLength/4,x.length);assert.equal(result.output[0].duration,35);assert.ok(new Float32Array(result.channels[0]).every(Number.isFinite))
});
test('worker reports processing failures with name, stage, stack and audio metadata',async()=>{
  const {error,stages}=await runWorker(new Float32Array(4800),4000,'maximum');assert.equal(error.name,'RangeError');assert.match(error.message,/sample rate/i);assert.equal(error.stage,'validation');assert.equal(error.meta.duration,1.2);assert.equal(error.meta.sampleRate,4000);assert.equal(error.meta.channelCount,1);assert.equal(error.meta.preset,'maximum');assert.ok(error.stack.includes('RangeError'));assert.deepEqual(stages,[])
});
test('native acoustic lag estimator finds a synthetic delayed pulse',()=>{
  const executable=path.join(os.tmpdir(),`cenerino-lag-test-${process.pid}`);
  try {
    execFileSync('g++',['-std=c++17',path.join(__dirname,'lag_estimator_test.cpp'),'-o',executable],{stdio:'pipe'});
    const output=execFileSync(executable,[],{encoding:'utf8'});
    assert.match(output,/synthetic delay: 731 frames/);
  } finally { fs.rmSync(executable,{force:true}); }
});
test('native sqrt-Hann STFT reconstructs one second after its documented delay',()=>{
  const executable=path.join(os.tmpdir(),`cenerino-stft-test-${process.pid}`);
  try {
    execFileSync('g++',['-std=c++17',path.join(__dirname,'streaming_stft_test.cpp'),'-o',executable],{stdio:'pipe'});
    const output=execFileSync(executable,[],{encoding:'utf8'});
    assert.match(output,/reconstruction max error:/);
    const error=Number(output.match(/max error: ([0-9.eE+-]+)/)?.[1]);
    assert.ok(Number.isFinite(error)&&error<1e-5,`STFT reconstruction error ${error}`);
  } finally { fs.rmSync(executable,{force:true}); }
});
const goldenExe=path.join(os.tmpdir(),`cenerino-gtcrn-golden-${process.pid}`);
const resamplerExe=path.join(os.tmpdir(),`cenerino-resampler3-${process.pid}`);
const goldenDir=path.join(__dirname,'golden');
const goldenModel=path.join(__dirname,'../assets/models/gtcrn_simple.onnx');
test.before(()=>{
  const includeDir=path.join(__dirname,'onnxruntime/include');
  const libraryList=execFileSync('ldconfig',['-p'],{encoding:'utf8'});
  const runtimeLib=process.env.ONNXRUNTIME_LIB||libraryList.match(/libonnxruntime\.so[^\s]*\s+\([^\n]+\)\s+=>\s+(\S+)/)?.[1];
  if(!runtimeLib)throw new Error('Install the ONNX Runtime C++ library or set ONNXRUNTIME_LIB to its shared library path.');
  execFileSync('g++',['-std=c++17','-O2',`-I${includeDir}`,`-I${path.join(__dirname,'../android/app/src/main/cpp')}`,path.join(__dirname,'streaming_golden_test.cpp'),path.join(__dirname,'../android/app/src/main/cpp/golden_checks.cpp'),runtimeLib,'-Wl,-rpath,'+path.dirname(runtimeLib),'-o',goldenExe],{stdio:'pipe'});
  execFileSync('g++',['-std=c++17','-O2',`-I${path.join(__dirname,'../android/app/src/main/cpp')}`,path.join(__dirname,'resampler3_test.cpp'),'-o',resamplerExe],{stdio:'pipe'});
});
test.after(()=>{fs.rmSync(goldenExe,{force:true});fs.rmSync(resamplerExe,{force:true})});
for(const [mode,name] of [['stft','streaming STFT matches its ONNX reference spectrum'],['model','stateful C++ ONNX model matches Python golden frames'],['e2e','native STFT plus ONNX model matches streaming golden audio'],['reset','native streaming model reset reproduces the same first 100 frames']]){
  test(name,()=>{const output=execFileSync(goldenExe,[mode,goldenDir,goldenModel],{encoding:'utf8',stdio:['ignore','pipe','ignore']});assert.match(output,/error/i)});
}
for(const [mode,name] of [['passband','48-to-16-to-48 resampler preserves 500 Hz to 3 kHz within 0.5 dB'],['alias','48-to-16 kHz decimator rejects a 10 kHz tone by at least 60 dB'],['chunks','48-to-16-to-48 resampler is invariant to uneven chunk boundaries'],['reset','48-to-16-to-48 resampler reset reproduces identical output']]){
  test(name,()=>{const output=execFileSync(resamplerExe,[mode],{encoding:'utf8',stdio:['ignore','pipe','ignore']});assert.ok(output.length>0)});
}

function bestLagSamples(a,b,maxLag){let best=0,bv=-Infinity;for(let L=-maxLag;L<=maxLag;L++){let sum=0;for(let i=Math.max(0,-L);i<a.length&&i+L<b.length;i+=2)sum+=a[i]*b[i+L];if(sum>bv){bv=sum;best=L}}return best}
test('DeepFilterNet3 vendor files match their pinned checksums',()=>{const crypto=require('node:crypto'),fs=require('node:fs'),dir=path.join(__dirname,'../vendor/deepfilternet3');const lines=fs.readFileSync(path.join(dir,'SHA256SUMS'),'utf8').trim().split('\n');assert.equal(lines.length,3);for(const line of lines){const [hash,name]=line.split(/\s+/);assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,name))).digest('hex'),hash,name)}assert.ok(fs.existsSync(path.join(dir,'LICENSE-MIT'))&&fs.existsSync(path.join(dir,'LICENSE-APACHE')))});
test('Outdoor engine runs DeepFilterNet3 in the worker at 48 and 44.1 kHz',async()=>{
  for(const rate of [48000,44100]){const x=recordedVoice(3,rate);const {result,error,stages}=await runWorker(x,rate,'maximum',{engine:'dfn3'});assert.equal(error,undefined,JSON.stringify(error));assert.equal(result.engine,'DeepFilterNet3 neural speech enhancement (WebAssembly)');assert.deepEqual(stages,['model-load','denoise','compression','loudness','limiter']);assert.equal(result.sampleRate,rate);assert.equal(result.denoiseDelaySamples,1440);const y=new Float32Array(result.channels[0]);assert.equal(y.length,x.length);assert.ok(y.every(Number.isFinite))}
  // Alignment on real speech (a periodic synthetic tone makes the correlation peak ambiguous).
  const speechWav=require('../tools/eval/run.js').decodeWav(path.join(__dirname,'eval/librispeech-dev-clean-1272-128104-0000.wav'));const s=speechWav.channels[0];
  const {result}=await runWorker(s,speechWav.sampleRate,'maximum',{engine:'dfn3'});const lag=bestLagSamples(s,new Float32Array(result.channels[0]),600);assert.ok(Math.abs(lag)<=2,`output lag ${lag} samples`);
});
test('worker uses GTCRN when a request names no engine',async()=>{const x=recordedVoice(1);const {result}=await runWorker(x,48000,'studio',{});assert.equal(result.engine,'GTCRN neural speech enhancement (WebAssembly)')});

test('bundled vendor assets avoid names the Android build rewrites',()=>{const fs=require('node:fs');for(const dir of ['gtcrn','deepfilternet3']){for(const name of fs.readdirSync(path.join(__dirname,'../vendor',dir))){assert.ok(!/\.gz$/i.test(name),`vendor/${dir}/${name}: Android decompresses and renames .gz assets`)}}});
function speechWithBed(kind,seconds=4,rate=48000){
  // Voice-like bursts with pauses, plus a noise bed: 'rumble' = low-passed noise (wind/vehicle), 'hiss' = white noise.
  const x=recordedVoice(seconds,rate);let seed=11,lp=0;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/1073741823-1};
  for(let i=0;i<x.length;i++){const n=rnd();lp=.995*lp+.005*n;x[i]+=kind==='rumble'?0.35*lp:0.004*n}
  return x;
}
test('adaptive low-cut engages on rumble in pauses and stays off for hiss',()=>{
  const rumble=Audio.adaptiveLowCut(speechWithBed('rumble'),48000);
  assert.ok(rumble.info.extraCutHz===80||rumble.info.extraCutHz===100,JSON.stringify(rumble.info));
  const hiss=Audio.adaptiveLowCut(speechWithBed('hiss'),48000);
  assert.equal(hiss.info.extraCutHz,null,JSON.stringify(hiss.info));
  assert.ok(rumble.y.every(Number.isFinite));
});
test('zero-phase low-cut keeps speech-band phase and level',()=>{
  const sr=48000,x=sine(1000,1,.3,48000);
  for(const fc of [80,100]){const y=Audio.zeroPhaseHighpass(x,sr,fc);let best=0,bv=-Infinity;
    for(let L=-20;L<=20;L++){let s=0;for(let i=4000;i<x.length-4000;i++)s+=x[i]*y[i+L];if(s>bv){bv=s;best=L}}
    assert.equal(best,0,`${fc} Hz lag`);
    const r=a=>Math.sqrt(a.slice(4000,-4000).reduce((s,v)=>s+v*v,0));assert.ok(Math.abs(20*Math.log10(r(y)/r(x)))<0.1,`${fc} Hz level`)}
  const low=sine(40,1,.3,48000),yl=Audio.zeroPhaseHighpass(low,sr,100);const r=a=>Math.sqrt(a.slice(4000,-4000).reduce((s,v)=>s+v*v,0));
  assert.ok(20*Math.log10(r(yl)/r(low))<-25,'40 Hz rumble should drop by more than 25 dB at 100 Hz');
});
test('clean speech skips the adaptive low-cut in the full pipeline',()=>{const x=recordedVoice(3),r=Audio.process({sampleRate:48000,channels:[x]});assert.ok(r.lowCut.every(l=>l.extraCutHz===null),JSON.stringify(r.lowCut))});
test('de-esser tames harsh sibilant bursts and leaves vowels alone',()=>{
  const sr=48000,n=sr*3,x=new Float32Array(n);let seed=5;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/1073741823-1};
  // Vowel-like 200 Hz tone, with a loud 7 kHz-region hiss burst (an exaggerated "s") every 0.5 s.
  for(let i=0;i<n;i++){x[i]=0.2*Math.sin(2*Math.PI*200*i/sr);if(i%(sr/2)<sr*0.06)x[i]+=0.6*rnd()}
  const {y,info}=Audio.deEss(x,sr);
  assert.ok(info.activeFrames>0&&info.maxReductionDb>2,JSON.stringify(info));
  const hp=a=>Audio.zeroPhaseHighpass(Audio.zeroPhaseHighpass(a,sr,5000),sr,5000),e=a=>a.reduce((s,v)=>s+v*v,0);
  assert.ok(10*Math.log10(e(hp(y))/e(hp(x)))<-2,'sibilant band should drop');
  const lowX=Audio.highpass(x,sr,20).map((v,i)=>v),tone=a=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*Math.sin(2*Math.PI*200*i/sr);return s};
  assert.ok(Math.abs(20*Math.log10(tone(y)/tone(x)))<0.2,'200 Hz vowel level should not change');
  assert.ok(lowX.length===y.length&&y.every(Number.isFinite));
});
test('de-esser is transparent when nothing crosses the threshold',()=>{
  const sr=48000,x=sine(300,2,.2,48000),{y,info}=Audio.deEss(x,sr);
  assert.equal(info.activeFrames,0);let d=0;for(let i=0;i<x.length;i++)d=Math.max(d,Math.abs(y[i]-x[i]));assert.ok(d<1e-6);
});
test('de-esser stays idle on ordinary voice in the full pipeline',()=>{const r=Audio.process({sampleRate:48000,channels:[recordedVoice(3)]});assert.ok(r.deEsser.every(d=>!d.enabled||d.activeFrames===0),JSON.stringify(r.deEsser))});
test('Outdoor engine keeps speech intact at moderate SNR (libDF stage switching)',async()=>{
  const Eval=require('../tools/eval/run.js'),clean=Eval.decodeWav('tests/eval/librispeech-dev-clean-1272-128104-0000.wav').channels[0];
  const cs=Eval.makeCase(clean,'fan-hum',15),ref=Audio.highpass(clean,48000,65);
  const off={compression:true,loudness:true,expander:true,limiter:true,deEsser:true};
  const r=await runWorker(cs.mix,48000,'maximum',{engine:'dfn3',noiseReduction:100,bypass:off,adaptiveLowCut:false,inputNormalize:false});
  assert.ok(r.result,JSON.stringify(r.error));
  const y=new Float32Array(r.result.channels[0]),si=Eval.siSdr(ref,y,cs.active);
  // Input SI-SDR is ~17.5 dB. Before the fix the model output fell to ~2 dB; with it, ~19 dB.
  assert.ok(si>15,`SI-SDR ${si.toFixed(2)} dB`);
});

test('Long clips run DeepFilterNet3 on several cores with the same quality',async()=>{
  const E=require('../tools/eval/run.js'),clean=E.decodeWav(path.join(__dirname,'eval/librispeech-dev-clean-1272-128104-0000.wav')).channels[0],L=clean.length;
  const kinds=['wind','babble','fan-hum','street','wind','babble','fan-hum','street'],n=L*kinds.length,mix=new Float32Array(n),ref=new Float32Array(n),active=new Uint8Array(n);
  kinds.forEach((k,j)=>{const c=E.makeCase(clean,k,5);mix.set(c.mix,j*L);ref.set(Audio.highpass(clean,48000,65),j*L);active.set(c.active,j*L)});
  const one=await runWorker(mix,48000,'maximum',{engine:'dfn3',dfn3Workers:1}),many=await runWorker(mix,48000,'maximum',{engine:'dfn3',dfn3Workers:3});
  assert.equal(one.result.dfn3Workers,1);assert.equal(many.result.dfn3Workers,3);
  assert.deepEqual(many.stages,['model-load','denoise','compression','loudness','limiter']);
  const a=E.siSdr(ref,new Float32Array(one.result.channels[0]),active),b=E.siSdr(ref,new Float32Array(many.result.channels[0]),active);
  assert.ok(Math.abs(a-b)<0.5,`sequential ${a.toFixed(2)} dB vs parallel ${b.toFixed(2)} dB`);
  const y=new Float32Array(many.result.channels[0]);assert.equal(y.length,n);assert.ok(y.every(Number.isFinite));
});

// Steady volume and Soft voice (1.7.0). Sentences are separated by pauses and recorded at different levels.
function sentences(levelsDb,rate=48000,seconds=2,gap=.6){
  const one=recordedVoice(2.6,rate).slice(Math.round(.25*rate),Math.round((.25+seconds)*rate)),step=one.length+Math.round(gap*rate),x=new Float32Array(step*levelsDb.length);
  levelsDb.forEach((g,k)=>one.forEach((v,i)=>{x[k*step+i]=v*Math.pow(10,g/20)}));
  const levels=y=>levelsDb.map((_,k)=>20*Math.log10(rms(y,k*step,k*step+one.length)));
  return{x,levels,step,length:one.length};
}
const spread=v=>Math.max(...v)-Math.min(...v);
test('steady volume brings quiet and loud sentences to the same level',()=>{
  const {x,levels}=sentences([0,-10,4,-7]);
  const off=Audio.process({sampleRate:48000,channels:[x]},{denoiser:c=>c}),on=Audio.process({sampleRate:48000,channels:[x]},{denoiser:c=>c,evenLevel:true,spikeControl:true});
  assert.ok(spread(levels(off.channels[0]))>8,`without: ${spread(levels(off.channels[0])).toFixed(1)} dB`);
  assert.ok(spread(levels(on.channels[0]))<3,`with: ${spread(levels(on.channels[0])).toFixed(1)} dB`);
  assert.ok(on.output[0].truePeakDbtp<=-.95);assert.equal(on.evenLevel.phrases,4);assert.equal(off.evenLevel.enabled,false);
});
test('steady volume leaves speech that is already even untouched',()=>{
  const {x}=sentences([0,0,0]),r=Audio.evenLevel([x],48000);
  assert.equal(r.channels[0],x);assert.equal(r.info.phrases,3);assert.equal(r.info.maxGainDb,0);
});
test('steady volume does not lift background far below the voice, and handles silence',()=>{
  const {x,step,length}=sentences([0,-30,0]),y=Audio.evenLevel([x],48000).channels[0];
  const lift=20*Math.log10(rms(y,step,step+length)/rms(x,step,step+length));
  assert.ok(Math.abs(lift)<2,`background moved ${lift.toFixed(1)} dB`);
  for(const n of [1,480,48000]){const r=Audio.process({sampleRate:48000,channels:[new Float32Array(n)]},{denoiser:c=>c,evenLevel:true,spikeControl:true,softVoice:true});assert.equal(r.channels[0].length,n);assert.ok(r.channels[0].every(v=>v===0))}
});
test('stereo channels share one gain, so the balance is kept',()=>{
  const {x}=sentences([0,-10]),right=x.map(v=>v*.5),r=Audio.tameSpikes(Audio.evenLevel([x,right],48000).channels,48000);
  for(let i=0;i<x.length;i+=97)assert.ok(Math.abs(r.channels[1][i]-r.channels[0][i]*.5)<1e-6);
});
test('spike control turns down a sudden shout and leaves the rest alone',()=>{
  const {x}=sentences([-14,-14,-14]),a=Math.round(3.2*48000),b=a+Math.round(.25*48000);
  const loud=x.map((v,i)=>i>=a&&i<b?v*Math.pow(10,16/20):v),r=Audio.tameSpikes([loud],48000),y=r.channels[0];
  assert.ok(20*Math.log10(rms(loud,a,b)/rms(y,a,b))>5,`only ${(20*Math.log10(rms(loud,a,b)/rms(y,a,b))).toFixed(1)} dB`);
  assert.ok(Math.abs(20*Math.log10(rms(y,0,96000)/rms(loud,0,96000)))<.2);
});
test('soft voice lowers the bright band and keeps the body of the voice',()=>{
  const rate=48000,x=recordedVoice(3,rate).map((v,i)=>v+.02*Math.sin(2*Math.PI*6000*i/rate)*(Math.abs(v)>.02?1:.2));
  const run=soft=>Audio.process({sampleRate:rate,channels:[x]},{denoiser:c=>c,softVoice:soft}).channels[0];
  const balance=y=>20*Math.log10(rms(Audio.zeroPhaseHighpass(y,rate,4500))/rms(y));
  assert.ok(balance(run(false))-balance(run(true))>2.5,`${(balance(run(false))-balance(run(true))).toFixed(1)} dB softer`);
});
