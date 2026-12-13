#!/usr/bin/env node
'use strict';

// Deterministic, local-only eval of the exact audio-worker.mjs pipeline.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const root = path.resolve(__dirname, '../..');
const DSP = require(path.join(root, 'audio-processing.js'));
const fixtures = path.join(root, 'tests/eval');
const outputDir = process.env.CENERINO_EVAL_OUT ? path.resolve(process.env.CENERINO_EVAL_OUT) : path.join(__dirname, 'results');
const engine = process.env.CENERINO_ENGINE || undefined;
const extraControls = process.env.CENERINO_CONTROLS ? JSON.parse(process.env.CENERINO_CONTROLS) : {};
const presets = ['natural', 'studio', 'maximum'];
const bands = [[0,300],[300,1000],[1000,4000],[4000,8000],[8000,16000],[16000,24000]];
const sampleRate = 48000;
const hopMs = 20;

function decodeWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii',0,4) !== 'RIFF' || b.toString('ascii',8,12) !== 'WAVE') throw new Error(`${file}: not a RIFF/WAVE file`);
  let at=12, fmt=null, data=null;
  while (at+8<=b.length) {
    const id=b.toString('ascii',at,at+4), size=b.readUInt32LE(at+4), start=at+8;
    if(id==='fmt ') fmt={format:b.readUInt16LE(start),channels:b.readUInt16LE(start+2),rate:b.readUInt32LE(start+4),bits:b.readUInt16LE(start+14)};
    if(id==='data') data=b.subarray(start,Math.min(start+size,b.length));
    at=start+size+(size&1);
  }
  if(!fmt||!data||!fmt.channels||!fmt.rate) throw new Error(`${file}: incomplete WAV chunks`);
  const bytes=fmt.bits/8, frames=Math.floor(data.length/(bytes*fmt.channels)), channels=Array.from({length:fmt.channels},()=>new Float32Array(frames));
  for(let i=0,p=0;i<frames;i++)for(let c=0;c<fmt.channels;c++,p+=bytes){
    let x;
    if(fmt.format===1&&fmt.bits===16)x=data.readInt16LE(p)/32768;
    else if(fmt.format===1&&fmt.bits===24){let n=data[p]|(data[p+1]<<8)|(data[p+2]<<16);if(n&0x800000)n|=~0xffffff;x=n/8388608}
    else if(fmt.format===1&&fmt.bits===32)x=data.readInt32LE(p)/2147483648;
    else if(fmt.format===3&&fmt.bits===32)x=data.readFloatLE(p);
    else throw new Error(`${file}: unsupported WAV format ${fmt.format}/${fmt.bits}`);
    channels[c][i]=Number.isFinite(x)?x:0;
  }
  return {sampleRate:fmt.rate,channels};
}
function encodeWav(channels,rate){
  const n=channels[0].length, ch=channels.length, b=Buffer.alloc(44+n*ch*2);
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(ch,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*ch*2,28);b.writeUInt16LE(ch*2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*ch*2,40);
  let p=44;for(let i=0;i<n;i++)for(let c=0;c<ch;c++){const x=Math.max(-1,Math.min(1,channels[c][i]));b.writeInt16LE(Math.round(x<0?x*32768:x*32767),p);p+=2}return b;
}
function writeWav(file,channels,rate){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,encodeWav(channels,rate))}
function rms(x,indices){let s=0,n=0;if(indices){for(let i=0;i<x.length;i++)if(indices[i]){s+=x[i]*x[i];n++}}else{for(const v of x){s+=v*v;n++}}return Math.sqrt(s/Math.max(1,n))}
function db(v){return 20*Math.log10(Math.max(v,1e-12))}
function seeded(seed){let s=seed>>>0;return()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/2147483648-1}}
function normalizeNoise(x,target){const current=rms(x),gain=current?target/current:0;for(let i=0;i<x.length;i++)x[i]*=gain;return x}
// Bird song: two birds singing bouts of short syllables. Each syllable is a frequency sweep in the
// 2-7 kHz range (phase is integrated sample by sample, so nothing aliases) with a weaker second
// harmonic and an occasional trill. Until 2026-12-13 the eval used sin(2*pi*f(t)*t), whose
// instantaneous frequency drifted up to 14 kHz and aliased: that was not a bird.
function birdSong(n,rate,rand){
  const y=new Float32Array(n);
  for(const bird of [{gap:[1.2,3.2],level:1,base:[2600,4200]},{gap:[2,4.5],level:.6,base:[3800,6200]}]){
    let t=.25+Math.abs(rand())*bird.gap[0];
    while(t<n/rate){
      const syllables=3+Math.floor(Math.abs(rand())*6),f0=bird.base[0]+Math.abs(rand())*(bird.base[1]-bird.base[0]);
      for(let k=0;k<syllables&&t<n/rate;k++){
        const dur=.04+Math.abs(rand())*.11,start=Math.round(t*rate),len=Math.round(dur*rate);
        const fa=f0*(.85+.3*Math.abs(rand())),fb=Math.min(7200,Math.max(1800,fa+(rand()*1800))),trill=Math.abs(rand())<.3,amp=bird.level*(.6+.4*Math.abs(rand()));
        let ph=0;
        for(let j=0;j<len&&start+j<n;j++){
          const u=j/len,env=Math.sin(Math.PI*u)**1.5,f=fa+(fb-fa)*u+(trill?280*Math.sin(2*Math.PI*45*j/rate):0);
          ph+=2*Math.PI*f/rate;y[start+j]+=amp*env*(Math.sin(ph)+.25*Math.sin(2*ph));
        }
        t+=dur+.02+Math.abs(rand())*.08;
      }
      t+=bird.gap[0]+Math.abs(rand())*(bird.gap[1]-bird.gap[0]);
    }
  }
  return y;
}
function noiseSignal(kind,n,rate,seed){const rand=seeded(seed),x=new Float32Array(n);let phase=0,slow=0;
  const song=kind==='birds'?birdSong(n,rate,seeded(seed+101)):null;
  for(let i=0;i<n;i++){const t=i/rate,white=rand(),pink=(slow=.985*slow+.015*white);
    if(kind==='fan-hum')x[i]=.55*Math.sin(2*Math.PI*60*t)+.3*Math.sin(2*Math.PI*120*t)+.15*white;
    else if(kind==='babble')x[i]=.5*Math.sin(2*Math.PI*(117+22*Math.sin(2*Math.PI*.7*t))*t)+.32*Math.sin(2*Math.PI*(203+31*Math.sin(2*Math.PI*.43*t))*t)+.22*white;
    else if(kind==='keyboard'){const hit=(Math.floor(t*3.2)%7===0&&((t*3.2)%1)<.045)?Math.exp(-((t*3.2)%1)*55)*rand():0;x[i]=.17*white+.8*hit}
    else if(kind==='wind'){const gust=.28+.72*Math.max(0,Math.sin(2*Math.PI*.31*t+seed));x[i]=gust*(.7*pink+.3*Math.sin(2*Math.PI*(38+8*Math.sin(2*Math.PI*.2*t))*t))}
    else if(kind==='birds')x[i]=.05*pink+.03*white+.9*song[i];
    else {const horn=(Math.sin(2*Math.PI*.23*t)>0.91)?Math.sin(2*Math.PI*(480+35*Math.sin(2*Math.PI*1.3*t))*t):0;x[i]=.45*white+.5*Math.sin(2*Math.PI*92*t)+.8*horn}
  }return x;
}
function makeCase(clean,kind,snrDb){
  const n=clean.length, voice=Float32Array.from(clean), noiseOnly=new Uint8Array(n), active=new Uint8Array(n), frame=Math.round(sampleRate*.02), threshold=.002;
  // Energy VAD on the clean reference defines known noise-only frames while leaving the utterance intact.
  for(let st=0;st+frame<=n;st+=frame){const isSpeech=rms(clean.subarray(st,st+frame))>=threshold;for(let i=st;i<st+frame;i++){active[i]=isSpeech?1:0;noiseOnly[i]=isSpeech?0:1}}
  const speechRms=rms(voice,active);
  const noise=normalizeNoise(noiseSignal(kind,n,sampleRate,500+Math.round(snrDb*10)+kind.length),speechRms/Math.pow(10,snrDb/20));
  const mix=new Float32Array(n);for(let i=0;i<n;i++)mix[i]=voice[i]+noise[i];return {mix,clean:voice,noiseOnly,active};
}
function fftPower(frame){const n=frame.length,re=Float64Array.from(frame),im=new Float64Array(n);for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]]}}for(let len=2;len<=n;len<<=1){const a=-2*Math.PI/len,wr0=Math.cos(a),wi0=Math.sin(a);for(let i=0;i<n;i+=len){let wr=1,wi=0;for(let j=0;j<len/2;j++){const u=i+j,v=u+len/2,tr=wr*re[v]-wi*im[v],ti=wr*im[v]+wi*re[v];re[v]=re[u]-tr;im[v]=im[u]-ti;re[u]+=tr;im[u]+=ti;const nr=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=nr}}}return re.map((v,i)=>v*v+im[i]*im[i])}
function bandEnergies(x,rate,mask){const size=Math.max(256,2**Math.ceil(Math.log2(Math.round(rate*hopMs/1000)))),hop=Math.round(rate*hopMs/1000),sums=bands.map(()=>0),counts=bands.map(()=>0);let flats=[],frameCount=0;
  for(let st=0;st+hop<=x.length;st+=hop){const mid=st+Math.floor(hop/2);if(mask&&!mask[mid])continue;frameCount++;const frame=new Float64Array(size);let windowPower=0;for(let i=0;i<hop;i++){const w=.5-.5*Math.cos(2*Math.PI*i/Math.max(1,hop-1));frame[i]=x[st+i]*w;windowPower+=w*w}const p=fftPower(frame),nyquist=rate/2,binHz=rate/size;let log=0,lin=0,c=0;
    for(let k=1;k<=size/2;k++){const f=k*binHz,pow=p[k]+1e-24;for(let b=0;b<bands.length;b++)if(f>=bands[b][0]&&f<Math.min(bands[b][1],nyquist)){const oneSided=(k===size/2?1:2)/(size*windowPower);sums[b]+=pow*oneSided;counts[b]++;break}if(f<nyquist){log+=Math.log(pow);lin+=pow;c++}}
    if(c)flats.push(Math.exp(log/c)/(lin/c));
  }
  return {bands:sums.map((v,i)=>counts[i]&&frameCount?10*Math.log10(v/frameCount):null),flatnessVariance:flats.length?flats.reduce((s,v)=>s+(v-flats.reduce((a,b)=>a+b,0)/flats.length)**2,0)/flats.length:null};
}
function siSdr(ref,estimate,mask){let dot=0,rr=0,count=0;for(let i=0;i<ref.length;i++)if(!mask||mask[i]){dot+=ref[i]*estimate[i];rr+=ref[i]*ref[i];count++}const scale=dot/(rr+1e-20);let e=0,s=0;for(let i=0;i<ref.length;i++)if(!mask||mask[i]){const target=scale*ref[i];s+=target*target;e+=(estimate[i]-target)**2}return 10*Math.log10((s? s>0?s:1e-20:1e-20)===0?0:(s+1e-20)/(e+1e-20))}
function decimateMean(x,factor){const n=Math.floor(x.length/factor),y=new Float32Array(n);for(let i=0;i<n;i++){let s=0;for(let j=i*factor;j<(i+1)*factor;j++)s+=x[j];y[i]=s/factor}return y}
// Coarse-to-fine cross-correlation lag search. Positive lag means the estimate is
// late relative to the reference (estimate[i+lag] matches ref[i]).
function bestLag(ref,estimate,rate,maxLagMs=100){
  const maxLag=Math.max(1,Math.round(rate*maxLagMs/1000));
  const factor=Math.max(1,Math.round(rate/8000));
  const a=decimateMean(ref,factor),b=decimateMean(estimate,factor),coarseMax=Math.ceil(maxLag/factor);
  let coarse={lag:0,corr:-1};
  for(let lag=-coarseMax;lag<=coarseMax;lag++){
    let dot=0,aa=0,bb=0;
    const start=Math.max(0,-lag),end=Math.min(a.length,b.length-lag);
    for(let i=start;i<end;i++){const x=a[i],y=b[i+lag];dot+=x*y;aa+=x*x;bb+=y*y}
    const corr=Math.abs(dot)/Math.sqrt(aa*bb||1);
    if(corr>coarse.corr)coarse={lag:lag*factor,corr};
  }
  let best={lag:coarse.lag,corr:coarse.corr};
  for(let lag=coarse.lag-factor;lag<=coarse.lag+factor;lag++){
    let dot=0,aa=0,bb=0;
    const start=Math.max(0,-lag),end=Math.min(ref.length,estimate.length-lag);
    for(let i=start;i<end;i++){const x=ref[i],y=estimate[i+lag];dot+=x*y;aa+=x*x;bb+=y*y}
    const corr=Math.abs(dot)/Math.sqrt(aa*bb||1);
    if(corr>best.corr)best={lag,corr};
  }
  return best;
}
function alignedSiSdr(ref,estimate,mask,rate,maxLagMs=100){
  if(!ref?.length||!estimate?.length)return{siSdr:null,lag:0,lagMs:0,correlation:0,overlapSamples:0};
  const found=bestLag(ref,estimate,rate,maxLagMs),lag=found.lag;
  const start=Math.max(0,-lag),end=Math.min(ref.length,estimate.length-lag);
  let dot=0,rr=0,count=0;
  for(let i=start;i<end;i++)if(!mask||mask[i]){dot+=ref[i]*estimate[i+lag];rr+=ref[i]*ref[i];count++}
  if(!count)return{siSdr:null,lag,lagMs:lag/rate*1000,correlation:found.corr,overlapSamples:0};
  const scale=dot/(rr+1e-20);let e=0,s=0;
  for(let i=start;i<end;i++)if(!mask||mask[i]){const target=scale*ref[i];s+=target*target;e+=(estimate[i+lag]-target)**2}
  return{siSdr:10*Math.log10((s+1e-20)/(e+1e-20)),lag,lagMs:lag/rate*1000,correlation:found.corr,overlapSamples:count};
}
function noiseStats(input,output,noiseOnly,rate){const inputR=rms(input,noiseOnly),outputR=rms(output,noiseOnly),frame=Math.round(rate*hopMs/1000),gains=[];for(let st=0;st+frame<=input.length;st+=frame){if(!noiseOnly[st+Math.floor(frame/2)])continue;gains.push(db(rms(output.subarray(st,st+frame))-0)-db(rms(input.subarray(st,st+frame))-0))}return{inputDb:db(inputR),outputDb:db(outputR),reductionDb:db(inputR)-db(outputR),meanGainDb:gains.length?gains.reduce((a,b)=>a+b,0)/gains.length:null,minGainDb:gains.length?Math.min(...gains):null,frameCount:gains.length};}
function statsTableRow(row){return [row.case,row.preset,row.kind??'clean',row.snrDb??'',row.noise?.reductionDb?.toFixed(2)??'',row.siSdr?.toFixed(2)??'',row.siSdrLagSamples??'',row.siSdrLagMs?.toFixed(2)??'',row.siSdrSpeech?.toFixed(2)??'',row.siSdrUnfiltered?.toFixed(2)??'',row.bands?.map(v=>v===null?'NA':v.toFixed(2)).join('|')??'',row.bandReduction?.map(v=>v===null?'NA':v.toFixed(2)).join('|')??'',row.noise?.meanGainDb?.toFixed(2)??'',row.noise?.minGainDb?.toFixed(2)??'',row.flatnessVariance?.toExponential(3)??'',row.inputGainDb?.toFixed(2)??'',row.appliedGainDb?.toFixed(2)??'',row.expander?.meanNoiseGainDb?.toFixed(2)??'',row.expander?.minNoiseGainDb?.toFixed(2)??'',row.pesq??'not-installed',row.stoi??'not-installed',row.werBefore??'not-installed',row.werAfter??'not-installed',row.werRelativeChangePct?.toFixed(2)??'',row.dnsmosSigBefore??'',row.dnsmosBakBefore??'',row.dnsmosOvrBefore??'',row.dnsmosSig??'',row.dnsmosBak??'',row.dnsmosOvr??''].join(',')}
function markdownTable(rows){const head='| Case | Preset | Noise | SNR dB | Noise reduction dB | Aligned SI-SDR dB | Lag ms | Speech SI-SDR dB | Unfiltered SI-SDR dB | Band residual energy dBFS (0-300 / 300-1k / 1-4k / 4-8k / 8-16k / 16-24k) | Per-band reduction dB relative to input (same order) | Mean/min noise frame gain dB | Flatness variance | Input gain dB | Output gain dB | Expander mean/min dB |';const sep='|---|---|---|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|---:|---|';return [head,sep,...rows.map(r=>`| ${r.case} | ${r.preset} | ${r.kind??'clean'} | ${r.snrDb??'—'} | ${r.noise?.reductionDb?.toFixed(2)??'—'} | ${r.siSdr?.toFixed(2)??'—'} | ${r.siSdrLagMs?.toFixed(2)??'—'} | ${r.siSdrSpeech?.toFixed(2)??'—'} | ${r.siSdrUnfiltered?.toFixed(2)??'—'} | ${(r.bands??[]).map(v=>v===null?'NA':v.toFixed(1)).join(' / ')} | ${(r.bandReduction??[]).map(v=>v===null?'NA':v.toFixed(1)).join(' / ')} | ${r.noise?.meanGainDb?.toFixed(2)??'—'} / ${r.noise?.minGainDb?.toFixed(2)??'—'} | ${r.flatnessVariance?.toExponential(3)??'—'} | ${r.inputGainDb?.toFixed(2)??'—'} | ${r.appliedGainDb?.toFixed(2)??'—'} | ${r.expander?.meanNoiseGainDb?.toFixed(2)??'—'} / ${r.expander?.minNoiseGainDb?.toFixed(2)??'—'} |`)].join('\n')}
function qualityTable(rows){const head='| Case | Preset | PESQ | STOI | DNSMOS SIG | DNSMOS BAK | DNSMOS OVRL | WER before | WER after | WER relative |';const sep='|---|---|---:|---:|---:|---:|---:|---:|---:|---:|';return [head,sep,...rows.map(r=>`| ${r.case} | ${r.preset} | ${r.pesq??'not-installed'} | ${r.stoi??'not-installed'} | ${r.dnsmosSig!=null?r.dnsmosSig.toFixed(3):'not-installed'} | ${r.dnsmosBak!=null?r.dnsmosBak.toFixed(3):'not-installed'} | ${r.dnsmosOvr!=null?r.dnsmosOvr.toFixed(3):'not-installed'} | ${r.werBefore??'not-installed'} | ${r.werAfter??'not-installed'} | ${r.werRelativeChangePct!=null?`${r.werRelativeChangePct.toFixed(2)}%`:'—'} |`)].join('\n')}
const STATIONARY_NOISE=['fan-hum'];
const NON_STATIONARY_NOISE=['babble','keyboard','wind','birds','street'];
function mean(values){const finite=values.filter(Number.isFinite);return finite.length?finite.reduce((a,b)=>a+b,0)/finite.length:null}
function buildAcceptance(rows){
  return presets.map(preset=>{
    const subset=rows.filter(r=>r.preset===preset);
    const stationary=mean(subset.filter(r=>STATIONARY_NOISE.includes(r.kind)).map(r=>r.noise?.reductionDb));
    const nonStationary=mean(subset.filter(r=>NON_STATIONARY_NOISE.includes(r.kind)).map(r=>r.noise?.reductionDb));
    const clean=subset.find(r=>r.case==='clean-speech')?.siSdr??null;
    const werRows=subset.filter(r=>r.werRelativeChangePct!=null);
    const werMean=mean(werRows.map(r=>r.werRelativeChangePct));
    const werWorst=werRows.length?Math.max(...werRows.map(r=>r.werRelativeChangePct)):null;
    // A perfect unprocessed baseline followed by any word errors is an infinite
    // relative regression, not a row to drop from the mean.
    const werRegressions=subset.filter(r=>r.werBefore===0&&r.werAfter>0);
    const werPass=werMean!=null?werMean<=2&&werRegressions.length===0:null;
    const criteria=[
      {name:'Maximum stationary noise reduction',value:stationary,target:'>= 28 dB',pass:stationary!=null?stationary>=28:null},
      {name:'Maximum non-stationary noise reduction',value:nonStationary,target:'>= 18 dB',pass:nonStationary!=null?nonStationary>=18:null},
      {name:'Aligned clean SI-SDR',value:clean,target:'>= 20 dB',pass:clean!=null?clean>=20:null},
      {name:'Whisper WER relative change',value:werMean,target:'<= +2% relative',pass:werPass}
    ];
    return {preset,stationaryNoiseReductionDb:stationary,nonStationaryNoiseReductionDb:nonStationary,cleanSiSdrDb:clean,werRelativeChangePct:werMean,werWorstRelativeChangePct:werWorst,werBaselineZeroRegressions:werRegressions.length,criteria,pass:criteria.every(c=>c.pass===true)};
  });
}
function acceptanceTable(acceptance){
  const head='| Preset | Stationary NR dB (>=28) | Non-stationary NR dB (>=18) | Clean SI-SDR dB (>=20) | WER rel % (<=+2) | WER worst rel % | Result |';
  const sep='|---|---:|---:|---:|---:|---:|---|';
  return [head,sep,...acceptance.map(a=>`| ${a.preset} | ${a.stationaryNoiseReductionDb!=null?a.stationaryNoiseReductionDb.toFixed(2):'—'} | ${a.nonStationaryNoiseReductionDb!=null?a.nonStationaryNoiseReductionDb.toFixed(2):'—'} | ${a.cleanSiSdrDb!=null?a.cleanSiSdrDb.toFixed(2):'—'} | ${a.werRelativeChangePct!=null?a.werRelativeChangePct.toFixed(2):'—'} | ${a.werWorstRelativeChangePct!=null?a.werWorstRelativeChangePct.toFixed(2):'—'} | ${a.pass?'PASS':'FAIL'} |`)].join('\n');
}
function presetControls(preset){return{noiseReduction:{natural:84,studio:90,maximum:100}[preset],voiceClarity:60,targetLufs:-16,...(engine?{engine}:{}),...extraControls}}
function runOne(worker,input,preset,rate=sampleRate,controls=presetControls(preset)){return new Promise((resolve,reject)=>{const onError=error=>{worker.off('message',onMessage);reject(error)};const onMessage=m=>{if(m.type==='stage')return;worker.off('message',onMessage);worker.off('error',onError);if(m.type==='success')resolve(m.result);else reject(Object.assign(new Error(`${m.error?.stage??'worker'}: ${m.error?.name??'Error'}: ${m.error?.message??'unknown error'}`),{workerError:m.error}))};worker.once('error',onError);worker.on('message',onMessage);const samples=input.slice();worker.postMessage({sampleRate:rate,channels:[samples.buffer],preset,controls},[samples.buffer])})}
function makeRealCases(){const dir=path.join(fixtures,'real');fs.mkdirSync(dir,{recursive:true});const files=fs.readdirSync(dir).filter(n=>n.toLowerCase().endsWith('.wav')).sort();return files.map(file=>({id:`real-${path.basename(file,path.extname(file))}`,file:path.join(dir,file),kind:'real',snrDb:null,hasReference:false}))}
async function main(){
  const cleanFile=path.join(fixtures,'librispeech-dev-clean-1272-128104-0000.wav');if(!fs.existsSync(cleanFile))throw new Error(`Missing licensed speech fixture: ${cleanFile}`);
  fs.rmSync(outputDir,{recursive:true,force:true});fs.mkdirSync(outputDir,{recursive:true});
  const decoded=decodeWav(cleanFile);if(decoded.sampleRate!==sampleRate||decoded.channels.length!==1)throw new Error(`Expected mono ${sampleRate} Hz LibriSpeech fixture, got ${decoded.channels.length} ch ${decoded.sampleRate} Hz`);
  const clean=decoded.channels[0], cases=[];
  cases.push({id:'clean-speech',kind:'clean',presetCase:{clean,noiseOnly:new Uint8Array(clean.length),active:new Uint8Array(clean.length).fill(1),mix:clean},hasReference:true});
  for(const kind of ['fan-hum','babble','keyboard','wind','birds','street'])for(const snrDb of [0,5,10])cases.push({id:`${kind}-${snrDb}db`,kind,snrDb,presetCase:makeCase(clean,kind,snrDb),hasReference:true});
  for(const c of makeRealCases()){const audio=decodeWav(c.file);const mono=audio.channels.length===1?audio.channels[0]:Float32Array.from({length:audio.channels[0].length},(_,i)=>audio.channels.reduce((s,ch)=>s+ch[i],0)/audio.channels.length);const analysis=DSP.speechAnalysis(mono,audio.sampleRate);const noiseOnly=new Uint8Array(mono.length);for(let i=0;i<mono.length;i++)noiseOnly[i]=analysis.active[i]?0:1;c.vad={method:'energy VAD (20 ms frames, 10 ms hop, noise-floor-relative threshold, 180 ms hangover)',activeRatio:analysis.activeRatio,noiseFloorDb:analysis.noiseFloorDb,thresholdDb:analysis.thresholdDb,speechLevelDb:analysis.speechLevelDb};cases.push({...c,rate:audio.sampleRate,presetCase:{mix:mono,clean:null,noiseOnly,active:analysis.active},hasReference:false})}
  const worker=new Worker(path.join(root,'audio-worker.mjs'));const rows=[];let serial=0;
  try{for(const c of cases){const x=c.presetCase.mix,rate=c.rate??sampleRate;const refClean=c.presetCase.clean?DSP.highpass(c.presetCase.clean,rate,65):null;const stem=c.id.replace(/[^a-z0-9-]/gi,'_');const beforePath=path.join(outputDir,`${stem}-before.wav`);writeWav(beforePath,[x],rate);for(const preset of presets){serial++;process.stdout.write(`\r[${serial}/${cases.length*presets.length}] ${c.id} · ${preset}       `);const result=await runOne(worker,x,preset,rate);const y=new Float32Array(result.channels[0]);const afterPath=path.join(outputDir,`${stem}-${preset}-after.wav`);writeWav(afterPath,[y],rate);const noise=noiseStats(x,y,c.presetCase.noiseOnly,rate);const spectral=bandEnergies(y,rate,c.presetCase.noiseOnly);const bandIn=bandEnergies(x,rate,c.presetCase.noiseOnly);const aligned=c.hasReference?alignedSiSdr(refClean,y,null,rate):null;const alignedSpeech=c.hasReference&&c.presetCase.active?alignedSiSdr(refClean,y,c.presetCase.active,rate):null;rows.push({case:c.id,kind:c.kind,snrDb:c.snrDb,preset,noise,siSdr:aligned?.siSdr??null,siSdrLagSamples:aligned?.lag??null,siSdrLagMs:aligned?.lagMs??null,siSdrCorrelation:aligned?.correlation??null,siSdrSpeech:alignedSpeech?.siSdr??null,siSdrUnfiltered:c.hasReference?siSdr(c.presetCase.clean,y):null,siSdrUnfilteredLag:null,bands:spectral.bands,bandReduction:bandIn.bands.map((v,i)=>v===null||spectral.bands[i]===null?null:v-spectral.bands[i]),flatnessVariance:spectral.flatnessVariance,pesq:null,stoi:null,werBefore:null,werAfter:null,dnsmosSigBefore:null,dnsmosBakBefore:null,dnsmosOvrBefore:null,dnsmosSig:null,dnsmosBak:null,dnsmosOvr:null,appliedGainDb:result.appliedGainDb,inputGainDb:result.inputNormalization?.gainDb??null,expander:result.expander??null,vad:c.vad??null,engine:result.engine,processingMs:result.processingMs,duration:result.output?.[0]?.duration});}}
  }finally{await worker.terminate()}
  process.stdout.write('\n');
  let qualityNote='PESQ/STOI unavailable (install tools/eval/requirements-optional.txt into a local Python environment)';
  const pythonCandidates=[process.env.CENERINO_EVAL_PYTHON,'/tmp/cenerino-eval-venv/bin/python','python3.12','python3'].filter(Boolean);
  let evalPython=null;
  for(const python of [...new Set(pythonCandidates)]){
    const quality=spawnSync(python,[path.join(__dirname,'quality_metrics.py'),outputDir],{encoding:'utf8',maxBuffer:16*1024*1024});
    if(quality.status===0){try{const values=JSON.parse(quality.stdout);for(const row of rows){const result=values[`${row.case}|${row.preset}`];if(result)Object.assign(row,result)}qualityNote='PESQ wideband/STOI computed locally with optional Python packages';evalPython=python;break}catch(error){qualityNote=`PESQ/STOI output invalid from ${python}: ${error.message}`}}
    else if(quality.error?.code==='ENOENT')continue;
    else qualityNote=(quality.stderr||quality.error?.message||`Python evaluator exited ${quality.status}`).trim();
  }
  let dnsmosNote='DNSMOS unavailable (set DNSMOS_MODEL or install onnxruntime/scipy/soundfile)';
  const dnsmosModel=process.env.DNSMOS_MODEL||'/tmp/opencode/sig_bak_ovr.onnx';
  if(evalPython&&fs.existsSync(dnsmosModel)){
    const dnsmos=spawnSync(evalPython,[path.join(__dirname,'dnsmos.py'),outputDir],{encoding:'utf8',maxBuffer:32*1024*1024,env:{...process.env,DNSMOS_MODEL:dnsmosModel}});
    if(dnsmos.status===0){try{const values=JSON.parse(dnsmos.stdout);for(const row of rows){const result=values[`${row.case}|${row.preset}`];if(result)Object.assign(row,result)}dnsmosNote='DNSMOS P.835 (SIG/BAK/OVRL) computed locally with the downloaded ONNX model'}catch(error){dnsmosNote=`DNSMOS output invalid: ${error.message}`}}
    else dnsmosNote=(dnsmos.stderr||dnsmos.error?.message||`DNSMOS evaluator exited ${dnsmos.status}`).trim().slice(-2000);
  }
  let werNote='Whisper-small WER unavailable (set WHISPER_MODEL to a local faster-whisper model directory)';
  const whisperModel=process.env.WHISPER_MODEL||process.env.WHISPER_SMALL_MODEL||'/tmp/cenerino-models/faster-whisper-small.en';
  if(evalPython&&fs.existsSync(whisperModel)){
    const asr=spawnSync(evalPython,[path.join(__dirname,'whisper_wer.py'),outputDir],{encoding:'utf8',maxBuffer:32*1024*1024,env:{...process.env,WHISPER_MODEL:whisperModel}});
    if(asr.status===0){try{const values=JSON.parse(asr.stdout);for(const row of rows){const result=values[`${row.case}|${row.preset}`];if(result)Object.assign(row,result)}werNote='Whisper-small WER computed locally with faster-whisper'}catch(error){werNote=`Whisper WER output invalid: ${error.message}`}}
    else werNote=(asr.stderr||asr.error?.message||`Whisper evaluator exited ${asr.status}`).trim().slice(-2000);
  }
  const acceptance=buildAcceptance(rows);
  const header='case,preset,noise,snr_db,noise_reduction_db,si_sdr_db,si_sdr_lag_samples,si_sdr_lag_ms,si_sdr_speech_db,si_sdr_unfiltered_db,band_residual_dbfs_0_300|300_1k|1_4k|4_8k|8_16k|16_24k,band_reduction_db_0_300|300_1k|1_4k|4_8k|8_16k|16_24k,mean_noise_frame_gain_db,min_noise_frame_gain_db,flatness_variance,input_gain_db,output_gain_db,expander_mean_noise_gain_db,expander_min_noise_gain_db,pesq,stoi,whisper_wer_before,whisper_wer_after,whisper_wer_relative_pct,dnsmos_sig_before,dnsmos_bak_before,dnsmos_ovr_before,dnsmos_sig_after,dnsmos_bak_after,dnsmos_ovr_after';
  fs.writeFileSync(path.join(outputDir,'metrics.csv'),`${header}\n${rows.map(statsTableRow).join('\n')}\n`);
  const sourceFiles=['audio-worker.mjs','audio-processing.js','vendor/gtcrn/gtcrn.wasm'];
  const sourceSha256=Object.fromEntries(sourceFiles.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
  const meta={createdAt:new Date().toISOString(),host:`${process.platform}/${process.arch}`,sampleRate,clipCount:cases.length,processedRows:rows.length,presets,fixture:'LibriSpeech dev-clean excerpt plus deterministic synthetic noise',realRecordings:cases.filter(c=>c.kind==='real').length,realStatus:cases.some(c=>c.kind==='real')?'processed using energy VAD; no clean reference':'no real recordings supplied',sourceSha256,qualityMetrics:qualityNote,dnsmosMetrics:dnsmosNote,whisperMetrics:werNote,acceptance,notes:[qualityNote,dnsmosNote,werNote,'No remote audio processing occurs.','Aligned SI-SDR searches ±100 ms for the best lag before scoring; positive lag means the estimate is late.','Clean SI-SDR is measured against the clean reference passed through the same 65 Hz high-pass the product applies, so the linear pre-filter is not counted as distortion.','Acceptance thresholds are the Maximum-preset targets and are applied to every preset for comparison.','Noise reduction is input noise-only RMS minus output noise-only RMS and therefore includes makeup gain.','Band bins above each input Nyquist are not defined (reported as NA in noise input/output if there is no band energy).','Synthetic results use exact generated noise-only masks. Real recordings have energy-VAD estimates and no clean reference.','WAVs are saved using each input sample rate as PCM16.']};
  fs.writeFileSync(path.join(outputDir,'run.json'),JSON.stringify(meta,null,2)+'\n');
  fs.writeFileSync(path.join(outputDir,'REPORT.md'),`# Cenerino enhancement evaluation\n\n- Host: ${meta.host} (desktop/host only; no phone test).\n- Fixture count: ${cases.length} (${cases.filter(c=>c.kind==='clean').length} clean, ${cases.filter(c=>c.kind!=='clean'&&c.kind!=='real').length} synthetic mixes, ${meta.realRecordings} real user files).\n- Pipeline: current \`audio-worker.mjs\` + bundled GTCRN WASM and \`audio-processing.js\`; output engine reported per row.\n- ${qualityNote}. ${dnsmosNote}. ${werNote}.\n- Real recordings: ${meta.realStatus}.\n\n## Acceptance (Maximum targets applied to every preset)\n\n${acceptanceTable(acceptance)}\n\n## Noise and alignment\n\n${markdownTable(rows)}\n\n## Perceptual quality\n\n${qualityTable(rows)}\n\nFull precision and worker runtime are in \`metrics.csv\` and \`run.json\`. Before/after WAVs are beside these reports.\n`);
  console.log(`Wrote ${rows.length} rows for ${cases.length} clips × ${presets.length} presets to ${outputDir}`);
  console.log(acceptanceTable(acceptance));
}
if(require.main===module)main().catch(error=>{console.error(error.stack||error);process.exitCode=1});
module.exports={decodeWav,encodeWav,noiseSignal,makeCase,bandEnergies,siSdr,alignedSiSdr,bestLag,decimateMean,noiseStats,presetControls,runOne,statsTableRow,markdownTable,qualityTable,buildAcceptance,acceptanceTable};
