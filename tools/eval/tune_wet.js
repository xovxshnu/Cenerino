#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const E=require('./run.js');
const root=path.resolve(__dirname,'../..'),out=path.join(__dirname,'results');
const presets=['natural','studio','maximum'], strengths=[0,25,50,62,75,84,90,100], rate=48000;
const round=x=>Number(x.toFixed(3));

async function main(){
  fs.mkdirSync(out,{recursive:true});
  const clean=E.decodeWav(path.join(root,'tests/eval/librispeech-dev-clean-1272-128104-0000.wav')).channels[0];
  const cases=[{name:'clean-speech',noise:'clean',snr:'',data:{mix:clean,clean,noiseOnly:new Uint8Array(clean.length)}}];
  for(const noise of ['fan-hum','babble','keyboard','wind','birds','street'])for(const snr of [0,5,10])cases.push({name:`${noise}-${snr}db`,noise,snr,data:E.makeCase(clean,noise,snr)});
  const worker=new Worker(path.join(root,'audio-worker.mjs')),rows=[];let index=0;
  try{for(const c of cases)for(const preset of presets)for(const strength of strengths){
    index++;process.stdout.write(`\r[${index}/${cases.length*presets.length*strengths.length}] ${c.name} ${preset} ${strength}%   `);
    const r=await E.runOne(worker,c.data.mix,preset,rate,{noiseReduction:strength,voiceClarity:60,targetLufs:-16});
    const y=new Float32Array(r.channels[0]);
    rows.push({case:c.name,noise:c.noise,snr:c.snr,preset,strength,noiseReductionDb:c.noise==='clean'?'':round(E.noiseStats(c.data.mix,y,c.data.noiseOnly,rate).reductionDb),siSdrDb:round(E.siSdr(c.data.clean,y)),processingMs:round(r.processingMs)});
  }}finally{await worker.terminate()}
  process.stdout.write('\n');
  const header='case,noise,snr_db,preset,wet_percent,noise_reduction_db,si_sdr_db,processing_ms';
  fs.writeFileSync(path.join(out,'wet-grid.csv'),header+'\n'+rows.map(r=>[r.case,r.noise,r.snr,r.preset,r.strength,r.noiseReductionDb,r.siSdrDb,r.processingMs].join(',')).join('\n')+'\n');
  const summary=[];for(const preset of presets)for(const strength of strengths){const rs=rows.filter(r=>r.preset===preset&&r.strength===strength),mix=rs.filter(r=>r.noise!=='clean'),cleanRow=rs.find(r=>r.noise==='clean');summary.push({preset,strength,meanNoiseReductionDb:round(mix.reduce((s,r)=>s+Number(r.noiseReductionDb),0)/mix.length),cleanSiSdrDb:cleanRow.siSdrDb,meanNoisySiSdrDb:round(mix.reduce((s,r)=>s+r.siSdrDb,0)/mix.length)})}
  fs.writeFileSync(path.join(out,'wet-grid-summary.json'),JSON.stringify({scope:'Host-only app worker; no denoiser code changes.',cases:cases.length,rows:rows.length,summary},null,2)+'\n');
  fs.writeFileSync(path.join(out,'wet-grid.md'),`# Preset wet-strength sweep\n\nCurrent worker; only \`noiseReduction\`/wet blend changed. This does not search spectral mask floor/exponent/smoothing because the neural worker does not use those DSP settings.\n\n| Preset | Wet % | Mean noise-only reduction dB (18 mixes) | Clean SI-SDR dB | Mean noisy SI-SDR dB |\n|---|---:|---:|---:|---:|\n${summary.map(r=>`| ${r.preset} | ${r.strength} | ${r.meanNoiseReductionDb} | ${r.cleanSiSdrDb} | ${r.meanNoisySiSdrDb} |`).join('\n')}\n\nFull grid: \`wet-grid.csv\`; machine summary: \`wet-grid-summary.json\`.\n`);
  console.log(`Wrote ${rows.length} worker evaluations to ${path.join(out,'wet-grid.md')}`);
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
