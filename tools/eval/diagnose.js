#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const E=require('./run.js');
const root=path.resolve(__dirname,'../..');
const sampleRate=48000;
const mean=a=>a.reduce((s,x)=>s+x,0)/Math.max(1,a.length);
const round=(n,d=2)=>Number(n.toFixed(d));
const rms=x=>Math.sqrt(x.reduce((s,v)=>s+v*v,0)/Math.max(1,x.length));
const peak=x=>x.reduce((m,v)=>Math.max(m,Math.abs(v)),0);

async function main(){
  const clean=E.decodeWav(path.join(root,'tests/eval/librispeech-dev-clean-1272-128104-0000.wav')).channels[0];
  const test=E.makeCase(clean,'fan-hum',0);
  const worker=new Worker(path.join(root,'audio-worker.mjs'));
  const levels=[];
  try{
    for(const scale of [.25,1,2]){
      const input=Float32Array.from(test.mix,x=>x*scale),ref=Float32Array.from(test.clean,x=>x*scale);
      const output=await E.runOne(worker,input,'maximum',sampleRate,{noiseReduction:100,voiceClarity:60,targetLufs:-16});
      const y=new Float32Array(output.channels[0]);
      levels.push({scale,inputRmsDb:round(20*Math.log10(Math.max(1e-12,rms(input)))),inputNoiseDb:round(E.noiseStats(input,input,test.noiseOnly,sampleRate).inputDb),outputNoiseDb:round(E.noiseStats(input,y,test.noiseOnly,sampleRate).outputDb),noiseReductionDb:round(E.noiseStats(input,y,test.noiseOnly,sampleRate).reductionDb),siSdrDb:round(E.siSdr(ref,y)),appliedGainDb:round(output.appliedGainDb),inputPeak:round(peak(input),4)});
    }
  }finally{await worker.terminate()}

  const {loadGtcrnModule,GtcrnProcessor}=await import(pathToFileURL(path.join(root,'vendor/gtcrn/index.mjs')));
  const {readFile}=require('node:fs/promises');
  const {measureModelDelay,alignDenoised}=await import(pathToFileURL(path.join(root,'audio-alignment.mjs')));
  const model=await loadGtcrnModule({wasmBinary:await readFile(path.join(root,'vendor/gtcrn/gtcrn.wasm'))});
  const delay=measureModelDelay(model,sampleRate);
  const directModelByNoise=[];
  for(const kind of ['fan-hum','babble','keyboard','wind','birds','street']){
      const c=kind==='fan-hum'?test:E.makeCase(clean,kind,0),processor=new GtcrnProcessor(model,{sampleRate});
      try{const raw=new Float32Array(c.mix.length);for(let start=0;start<c.mix.length;start+=processor.frameSize){const frame=new Float32Array(processor.frameSize);frame.set(c.mix.subarray(start,Math.min(c.mix.length,start+processor.frameSize)));const cleaned=processor.process(frame);raw.set(cleaned.subarray(0,Math.min(cleaned.length,raw.length-start)),start)}const aligned=alignDenoised(raw,delay);directModelByNoise.push({noise:kind,delaySamples:delay,noiseReductionDb:round(E.noiseStats(c.mix,aligned,c.noiseOnly,sampleRate).reductionDb),siSdrDb:round(E.siSdr(c.clean,aligned)),noiseOnlyInputDb:round(E.noiseStats(c.mix,c.mix,c.noiseOnly,sampleRate).inputDb),noiseOnlyOutputDb:round(E.noiseStats(c.mix,aligned,c.noiseOnly,sampleRate).outputDb)})}finally{processor.destroy()}
  }
  const baseCsv=fs.readFileSync(path.join(__dirname,'results/metrics.csv'),'utf8').trim().split('\n').map(line=>line.split(','));
    const pick=(name,preset)=>{const r=baseCsv.find(row=>row[0]===name&&row[1]===preset);return r?{noiseReductionDb:Number(r[4]),siSdrDb:Number(r[5]),bandResidualDbfs:r[6].split('|').map(v=>v==='NA'?null:Number(v))}:null};
    const bandRows=[];for(const kind of ['fan-hum','babble','keyboard','wind','birds','street'])for(const preset of ['natural','studio','maximum']){const vals=[];for(const snr of [0,5,10]){const r=pick(`${kind}-${snr}db`,preset);if(r)vals.push(r.bandResidualDbfs)}bandRows.push({noise:kind,preset,meanResidualDbfs:vals[0]?.map((_,i)=>vals.every(v=>v[i]!==null)?round(mean(vals.map(v=>v[i]))):null)})}
    const wet={natural:.62,studio:.84,maximum:1};
    const cap=Object.fromEntries(Object.entries(wet).map(([preset,w])=>[preset,w===1?'No direct dry component (wet=1)':round(20*Math.log10(1-w))]));
    const report={createdAt:new Date().toISOString(),scope:'Host-only diagnosis using current app worker and direct GTCRN WASM path; no phone performance claim.',hypotheses:{H1:{finding:'The neural worker path does not apply the spectral mask floor/exponent/smooth controls in the hypothesis. It dry/wet blends model output with input using the preset strength. The standalone DSP floor/oversub settings apply only without a denoiser.',wetFraction:wet,theoreticalDryComponentAttenuationDb:cap},H2:{finding:'Upper bands are not copied from the dry path at Maximum because wet=1, but actual residuals remain model-dependent; per-band noise-only residual energy is listed below. Negative per-band reductions mean energy increased.',maximumBandRows:bandRows},H3:{finding:'Maximum is already 100% model wet. Direct GTCRN removes the dry/wet blend and post-processing; per-noise model residuals are listed.',directModelByNoise},H4:{finding:'Worker uses continuous 480-sample model frames, measures the model delay, and aligns the output before mixing. No 24-second chunk split exists in the neural worker path; the existing 35-second worker test covers duration, not seam audio. The known DSP fallback chunking path is not used when a denoiser is passed.',delaySamples:delay,boundaryEvaluation:'No fixed 24-second neural chunk boundary exists in current worker code; not an applicable worker seam hypothesis.'},H5:{finding:'The model receives unnormalized input; loudness normalization occurs after denoising. Level sweep below measures actual worker impact at fixed SNR.',levelSweep:levels}},
      note:'PESQ/STOI computed in the baseline report. Whisper-small WER remains unavailable until local model sweep is run.'};
    fs.writeFileSync(path.join(__dirname,'results/diagnosis.json'),JSON.stringify(report,null,2)+'\n');
    fs.writeFileSync(path.join(__dirname,'results/diagnosis.md'),`# Baseline hypothesis checks\n\nHost-only, current worker; these are not phone measurements.\n\n## H1 — preset limits\n\nThe neural worker does not use the spectral denoiser's floor/oversubscription mask. It blends model output with the dry input using wet strengths Natural 62%, Studio 84%, Maximum 100%. The maximum attenuation attributable to the dry component alone is Natural ${cap.natural} dB; Studio ${cap.studio} dB; Maximum has no dry-path component. These are mixing bounds, not a promise of total noise attenuation.\n\n## H2 — high-band handling\n\nMaximum noise-only residual energy in dBFS, averaged across 0/5/10 dB SNR. Band order: 0–300, 300–1k, 1–4k, 4–8k, 8–16k, 16–24k Hz.\n\n| Noise | Natural | Studio | Maximum |\n|---|---|---|---|\n${bandRows.filter(r=>r.preset==='natural').map(n=>{const s=bandRows.find(r=>r.noise===n.noise&&r.preset==='studio'),m=bandRows.find(r=>r.noise===n.noise&&r.preset==='maximum');return `| ${n.noise} | ${n.meanResidualDbfs.map(v=>v??'NA').join(' / ')} | ${s.meanResidualDbfs.map(v=>v??'NA').join(' / ')} | ${m.meanResidualDbfs.map(v=>v??'NA').join(' / ')} |`}).join('\n')}\n\n## H3 — GTCRN model residual\n\nMaximum is already 100% wet. Direct GTCRN without dry blend or post-processing:\n\n| Noise | Noise-only reduction dB | SI-SDR dB | Input noise dBFS | Model output noise dBFS |\n|---|---:|---:|---:|---:|\n${directModelByNoise.map(r=>`| ${r.noise} | ${r.noiseReductionDb} | ${r.siSdrDb} | ${r.noiseOnlyInputDb} | ${r.noiseOnlyOutputDb} |`).join('\n')}\n\n## H4 — pipeline alignment and seams\n\nMeasured GTCRN delay: ${delay} samples at 48 kHz. The worker aligns the denoised output before dry/wet mixing. Neural worker processing is a continuous frame loop, with no 24-second chunk boundary; existing 35-second worker test validates completion/length but not audible seams.\n\n## H5 — input level\n\n| Input scale | Input level dBFS | Noise-only input dBFS | Noise-only output dBFS | Reduction dB | SI-SDR dB | Applied loudness gain dB |\n|---:|---:|---:|---:|---:|---:|---:|\n${levels.map(r=>`| ${r.scale} | ${r.inputRmsDb} | ${r.inputNoiseDb} | ${r.outputNoiseDb} | ${r.noiseReductionDb} | ${r.siSdrDb} | ${r.appliedGainDb} |`).join('\n')}\n\nDirect machine-readable data: \`diagnosis.json\`.\n`);
    console.log(path.join(__dirname,'results/diagnosis.md'));
  
}
function pathToFileURL(p){return require('node:url').pathToFileURL(p)}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
