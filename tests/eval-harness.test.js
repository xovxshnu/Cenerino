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
