'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const Eval=require('../tools/eval/run.js');

test('evaluation WAV encoder/decoder preserves mono PCM metadata and samples',()=>{
  const file=path.join(os.tmpdir(),`cenerino-eval-${process.pid}.wav`);
  try{const samples=Float32Array.from([-.8,-.25,0,.25,.8]);fs.writeFileSync(file,Eval.encodeWav([samples],48000));const decoded=Eval.decodeWav(file);assert.equal(decoded.sampleRate,48000);assert.equal(decoded.channels.length,1);assert.equal(decoded.channels[0].length,samples.length);for(let i=0;i<samples.length;i++)assert.ok(Math.abs(decoded.channels[0][i]-samples[i])<.00004)}finally{fs.rmSync(file,{force:true})}
});

test('evaluation noise generator is repeatable and each synthetic SNR has known noise-only samples',()=>{
  const clean=Float32Array.from({length:48000},(_,i)=>i%48000<24000?0:Math.sin(2*Math.PI*180*i/48000)*.1);
  const a=Eval.makeCase(clean,'birds',5),b=Eval.makeCase(clean,'birds',5);
  assert.deepEqual(a.mix,b.mix);assert.ok(a.noiseOnly.some(Boolean));assert.ok(a.noiseOnly.some(v=>v===0));assert.equal(a.mix.length,clean.length);
});

test('worker evaluation uses the app preset strength, clarity, and loudness defaults',()=>{
  assert.deepEqual(Eval.presetControls('natural'),{noiseReduction:84,voiceClarity:60,targetLufs:-16});
  assert.deepEqual(Eval.presetControls('studio'),{noiseReduction:90,voiceClarity:60,targetLufs:-16});
  assert.deepEqual(Eval.presetControls('maximum'),{noiseReduction:100,voiceClarity:60,targetLufs:-16});
  assert.ok(Eval.presetControls('natural').noiseReduction<Eval.presetControls('studio').noiseReduction);
  assert.ok(Eval.presetControls('studio').noiseReduction<Eval.presetControls('maximum').noiseReduction);
});

test('band evaluator reports energy for available Nyquist bands and SI-SDR',()=>{
  const rate=48000,x=Float32Array.from({length:rate},(_,i)=>.1*Math.sin(2*Math.PI*2000*i/rate));
  const result=Eval.bandEnergies(x,rate);assert.equal(result.bands.length,6);assert.ok(result.bands[2]>result.bands[1]&&result.bands[2]>result.bands[3]);assert.ok(result.bands[2]>-25&&result.bands[2]<-20,`2 kHz band power was ${result.bands[2]} dBFS`);assert.ok(result.bands[4]<-100);assert.ok(Eval.siSdr(x,x)>100);
});

test('aligned SI-SDR finds a known delay and reports it',()=>{
  const rate=48000,delay=231;
  let seed=12345;const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32*2-1};
  const clean=Float32Array.from({length:rate*2},()=>random()*.1);
  const delayed=Float32Array.from({length:clean.length+delay},(_,i)=>i>=delay?clean[i-delay]:0);
  const result=Eval.alignedSiSdr(clean,delayed,null,rate);
  assert.equal(result.lag,delay);assert.ok(result.siSdr>60,`aligned SI-SDR ${result.siSdr}`);assert.ok(Math.abs(result.lagMs-delay/rate*1000)<1e-9);
});

test('acceptance applies the absolute Maximum targets to every preset',()=>{
  const row=(preset,kind,snr,reduction,siSdr,wer)=>({case:kind==='clean'?'clean-speech':`${kind}-${snr}db`,kind,preset,noise:{reductionDb:reduction},siSdr,werRelativeChangePct:wer});
  const rows=[];
  for(const preset of ['natural','studio','maximum']){
    rows.push(row(preset,'clean',null,0,21,0));
    rows.push(row(preset,'fan-hum',0,30,10,0));
    rows.push(row(preset,'babble',0,19,5,1));
  }
  const acceptance=Eval.buildAcceptance(rows);
  assert.equal(acceptance.length,3);
  for(const result of acceptance){assert.equal(result.pass,true);assert.equal(result.criteria.length,4)}
  const missing=Eval.buildAcceptance(rows.filter(r=>r.kind!=='clean'));
  assert.ok(missing.every(result=>result.pass===false));
});

test('acceptance fails a zero-WER baseline that gains word errors',()=>{
  const rows=[];
  for(const preset of ['natural','studio','maximum']){
    rows.push({case:'clean-speech',kind:'clean',preset,noise:{reductionDb:0},siSdr:21,werBefore:0,werAfter:0,werRelativeChangePct:0});
    rows.push({case:'fan-hum-0db',kind:'fan-hum',preset,noise:{reductionDb:30},siSdr:10,werBefore:0,werAfter:0,werRelativeChangePct:0});
    rows.push({case:'babble-0db',kind:'babble',preset,noise:{reductionDb:19},siSdr:5,werBefore:0,werAfter:0,werRelativeChangePct:0});
  }
  const maximum=rows.filter(r=>r.preset==='maximum');
  maximum[0].werAfter=.1;maximum[0].werRelativeChangePct=null;
  const acceptance=Eval.buildAcceptance(rows).find(result=>result.preset==='maximum');
  assert.equal(acceptance.werBaselineZeroRegressions,1);assert.equal(acceptance.pass,false);
});

test('synthetic bird song stays in the 1.5-8 kHz bird band (no aliasing)',()=>{
  const Eval=require('../tools/eval/run.js'),sr=48000,x=Eval.noiseSignal('birds',sr*8,sr,3);
  const freqs=[];
  for(let a=0;a+1200<=x.length;a+=1200){let zc=0,e=0;for(let i=a+1;i<a+1200;i++){if((x[i-1]<0)!==(x[i]<0))zc++;e+=x[i]*x[i]}if(Math.sqrt(e/1200)>.2)freqs.push(zc/2/(1200/sr))}
  assert.ok(freqs.length>10,'expected some bird syllables');
  const sorted=freqs.sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)];
  assert.ok(median>1800&&median<7500,`median syllable frequency ${median}`);
  assert.ok(sorted[Math.floor(sorted.length*.9)]<9500,`90th percentile ${sorted[Math.floor(sorted.length*.9)]}`);
});
