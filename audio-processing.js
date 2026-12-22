/* Local speech-oriented DSP. No neural model is bundled; diagnostics name the actual spectral engine. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.VoiceAudio=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const PRESETS={natural:{oversub:0.8,floor:0.38,maxGain:18,compression:1.5},studio:{oversub:1.2,floor:0.28,maxGain:28,compression:2},maximum:{oversub:1.55,floor:0.2,maxGain:30,compression:2.5}};
const db=x=>20*Math.log10(Math.max(x,1e-12));
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));

function fft(re,im,inverse){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]]}}
  for(let len=2;len<=n;len<<=1){
    const a=(inverse?2:-2)*Math.PI/len,wr0=Math.cos(a),wi0=Math.sin(a);
    for(let i=0;i<n;i+=len){
      let wr=1,wi=0;
      for(let j=0;j<len/2;j++){
        const u=i+j,v=u+len/2,tr=wr*re[v]-wi*im[v],ti=wr*im[v]+wi*re[v];
        re[v]=re[u]-tr;im[v]=im[u]-ti;re[u]+=tr;im[u]+=ti;
        const nr=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=nr;
      }
    }
  }
  if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n}
}

function rms(x){let s=0;for(const v of x)s+=v*v;return Math.sqrt(s/Math.max(1,x.length))}
function frameRms(x,start,size){let s=0,n=0;for(let i=Math.max(0,start);i<Math.min(x.length,start+size);i++){s+=x[i]*x[i];n++}return Math.sqrt(s/Math.max(1,n))}

function denoise(x,sr,preset){
  if(x.length>sr*24){
    const size=sr*24,overlap=sr*.5,step=size-overlap,out=new Float32Array(x.length),weight=new Float32Array(x.length);
    for(let st=0;st<x.length;st+=step){
      const end=Math.min(x.length,st+size),part=denoise(x.subarray(st,end),sr,preset);
      for(let i=0;i<part.length;i++){
        const edge=Math.min(i/overlap,(part.length-1-i)/overlap,1),w=Math.max(.001,Math.sin(Math.PI/2*Math.max(0,edge))**2);
        out[st+i]+=part[i]*w;weight[st+i]+=w;
      }
      if(end===x.length)break;
    }
    for(let i=0;i<out.length;i++)out[i]/=weight[i]||1;
    return out;
  }
  const cfg=PRESETS[preset]||PRESETS.studio,nfft=512,hop=128,pad=nfft/2,frames=Math.ceil(x.length/hop)+1,win=new Float32Array(nfft);
  for(let i=0;i<nfft;i++)win[i]=0.5-0.5*Math.cos(2*Math.PI*i/(nfft-1));
  const spectra=[],energies=[];
  for(let f=0;f<frames;f++){
    const start=f*hop-pad,re=new Float64Array(nfft),im=new Float64Array(nfft);
    let e=0,count=0;
    for(let i=0;i<nfft;i++){
      const at=start+i;
      if(at>=0&&at<x.length){const v=x[at];re[i]=v*win[i];e+=v*v;count++}
    }
    energies.push(Math.sqrt(e/Math.max(1,count)));fft(re,im,false);spectra.push([re,im]);
  }
  const sorted=[...energies].sort((a,b)=>a-b),threshold=sorted[Math.floor((sorted.length-1)*0.28)]||0,upper=sorted[Math.floor((sorted.length-1)*0.7)]||0,hasNoiseOnlyFrames=threshold<upper*.9;
  const chosen=[];
  for(let f=0;f<frames;f++)if(energies[f]<=threshold*1.25+1e-7)chosen.push(f);
  const noise=new Float64Array(nfft/2+1);
  for(const f of chosen){const [re,im]=spectra[f];for(let k=0;k<noise.length;k++)noise[k]+=Math.hypot(re[k],im[k])/Math.max(1,chosen.length)}
  // Smooth the estimated noise spectrum to avoid narrow musical holes. Apply a time-smoothed Wiener-style spectral mask.
  for(let k=1;k<noise.length-1;k++)noise[k]=(noise[k-1]+2*noise[k]+noise[k+1])/4;
  const out=new Float64Array(x.length+2*pad),weight=new Float64Array(out.length);
  let prev=new Float64Array(noise.length).fill(1);
  for(let f=0;f<frames;f++){
    const [re,im]=spectra[f];
    for(let k=0;k<noise.length;k++){
      const mag=Math.hypot(re[k],im[k]),noiseMag=noise[k]*cfg.oversub;
      let g=Math.sqrt(Math.max(cfg.floor*cfg.floor,1-(noiseMag*noiseMag)/(mag*mag+1e-12)));
      if(!hasNoiseOnlyFrames)g=Math.max(.82,g);
      const hz=k*sr/nfft;
      if(hz<70)g*=Math.max(0.12,hz/70);
      g=0.65*g+0.35*prev[k];prev[k]=g;re[k]*=g;im[k]*=g;
      if(k>0&&k<nfft/2){re[nfft-k]*=g;im[nfft-k]*=g}
    }
    fft(re,im,true);
    const start=f*hop;
    for(let i=0;i<nfft;i++){const at=start+i,w=win[i];if(at<out.length){out[at]+=re[i]*w;weight[at]+=w*w}}
  }
  const y=new Float32Array(x.length);
  for(let i=0;i<x.length;i++){const q=i+pad;y[i]=weight[q]>1e-8?out[q]/weight[q]:x[i]}
  return y;
}

function highpass(x,sr,cutoff=75){
  const y=new Float32Array(x.length),w=2*Math.PI*cutoff/sr,c=Math.cos(w),a=Math.sin(w)/Math.sqrt(2),a0=1+a;
  const b0=(1+c)/(2*a0),b1=-(1+c)/a0,b2=b0,a1=-2*c/a0,a2=(1-a)/a0;
  let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<x.length;i++){const v=b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2;y[i]=v;x2=x1;x1=x[i];y2=y1;y1=v}
  return y;
}

function biquad(x,sr,type,freq,q,gainDb=0){
  const w=2*Math.PI*freq/sr,c=Math.cos(w),s=Math.sin(w),a=s/(2*q),A=Math.pow(10,gainDb/40);
  let b0,b1,b2,a0,a1,a2;
  if(type==='highpass'){b0=(1+c)/2;b1=-(1+c);b2=b0;a0=1+a;a1=-2*c;a2=1-a}
  else{
    const alpha=s/2*Math.sqrt((A+1/A)*(1/1-1)+2),beta=2*Math.sqrt(A)*alpha;
    b0=A*((A+1)+(A-1)*c+beta);b1=-2*A*((A-1)+(A+1)*c);b2=A*((A+1)+(A-1)*c-beta);
    a0=(A+1)-(A-1)*c+beta;a1=2*((A-1)-(A+1)*c);a2=(A+1)-(A-1)*c-beta;
  }
  b0/=a0;b1/=a0;b2/=a0;a1/=a0;a2/=a0;
  const y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;
  for(let i=0;i<x.length;i++){const v=b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2;y[i]=v;x2=x1;x1=x[i];y2=y1;y1=v}
  return y;
}

function loudness(x,sr,active=null){
  if(!x.length)return -Infinity;
  let weighted=biquad(x,sr,'highpass',38.135,0.5003);
  weighted=biquad(weighted,sr,'highshelf',1681.974,0.707,4);
  const block=Math.max(1,Math.round(sr*.4)),step=Math.max(1,Math.round(block*.25)),vals=[];
  for(let st=0;st<x.length;st+=step){
    if(active&&st+Math.floor(block/2)<active.length&&!active[st+Math.floor(block/2)])continue;
    let ss=0,n=0;
    for(let i=st;i<Math.min(x.length,st+block);i++){ss+=weighted[i]*weighted[i];n++}
    if(n){const l=-0.691+10*Math.log10(ss/n+1e-20);if(l>-70)vals.push({l,e:ss/n})}
  }
  if(!vals.length&&active){
    // Fall back to the ungated measurement if the VAD found no usable block.
    return loudness(x,sr);
  }
  if(!vals.length)return -Infinity;
  const ungated=-0.691+10*Math.log10(vals.reduce((a,v)=>a+v.e,0)/vals.length+1e-20),gate=ungated-10,kept=vals.filter(v=>v.l>gate);
  return kept.length?-0.691+10*Math.log10(kept.reduce((a,v)=>a+v.e,0)/kept.length+1e-20):ungated;
}

function frameLevels(x,sr,frameMs=20,hopMs=10){
  const frame=Math.max(1,Math.round(sr*frameMs/1000)),hop=Math.max(1,Math.round(sr*hopMs/1000)),levels=[];
  for(let st=0;st<x.length;st+=hop){const end=Math.min(x.length,st+frame);if(end<=st)break;levels.push(db(frameRms(x,st,end-st)))}
  return {levels,frame,hop};
}

function percentile(values,p){
  if(!values.length)return -Infinity;
  const sorted=[...values].sort((a,b)=>a-b);
  return sorted[Math.max(0,Math.min(sorted.length-1,Math.floor((sorted.length-1)*p)))];
}

// VAD used for speech level, output gain and the Maximum downward expander.
// Energy VAD with a noise-floor-relative threshold and hangover. It is deliberately
// conservative: a missed pause is preferable to gating speech.
function speechAnalysis(x,sr,{frameMs=20,hopMs=10,hangoverMs=180,thresholdOffsetDb=6}={}){
  const {levels,hop}=frameLevels(x,sr,frameMs,hopMs);
  if(!levels.length)return{active:new Uint8Array(x.length).fill(1),frameActive:new Uint8Array(0),levels,noiseFloorDb:-Infinity,thresholdDb:-Infinity,activeRatio:1,speechLevelDb:-Infinity,speechLufs:-Infinity};
  const noiseFloorDb=percentile(levels,0.10),peakDb=percentile(levels,0.95);
  const thresholdDb=Math.max(noiseFloorDb+thresholdOffsetDb,peakDb-30,-62);
  const hangFrames=Math.max(0,Math.round(hangoverMs/hopMs));
  const frameActive=new Uint8Array(levels.length);
  let hang=0;
  for(let i=0;i<levels.length;i++){
    if(levels[i]>=thresholdDb){frameActive[i]=1;hang=hangFrames}
    else if(hang>0){frameActive[i]=1;hang--}
  }
  const active=new Uint8Array(x.length);
  for(let i=0;i<levels.length;i++)if(frameActive[i])active.fill(1,i*hop,Math.min(x.length,(i+1)*hop));
  let activeCount=0;for(const v of active)activeCount+=v;
  const activeRatio=activeCount/Math.max(1,x.length);
  // Speech level from the loudest 40% of frames. This is robust at low SNR where
  // a binary VAD would classify only the strongest voiced frames as speech.
  const sorted=[...levels].sort((a,b)=>a-b),start=Math.floor((sorted.length-1)*0.60),selected=sorted.slice(start);
  const meanPower=selected.reduce((s,v)=>s+Math.pow(10,v/10),0)/Math.max(1,selected.length);
  const speechLevelDb=10*Math.log10(meanPower+1e-20);
  const speechLufs=loudness(x,sr,active);
  return{active,frameActive,levels,noiseFloorDb,thresholdDb,activeRatio,speechLevelDb,speechLufs};
}

function speechLevelDb(x,sr){return speechAnalysis(x,sr).speechLevelDb}

// Adaptive low-cut. Wind and vehicle noise leave most of their residual below
// ~150 Hz after the neural model. Measure that in the non-speech frames and only
// raise the high-pass when low-frequency noise clearly dominates and is audible.
function adaptiveLowCut(x,sr,{baseCutoff=65}={}){
  const analysis=speechAnalysis(x,sr);
  const hp150=highpass(x,sr,150),hp300=highpass(highpass(x,sr,300),sr,300);
  let total=0,above150=0,above300=0,noiseCount=0,speechPow=0,speechCount=0;
  for(let i=0;i<x.length;i++){
    if(analysis.active[i]){speechPow+=x[i]*x[i];speechCount++;continue}
    total+=x[i]*x[i];above150+=hp150[i]*hp150[i];above300+=hp300[i]*hp300[i];noiseCount++;
  }
  const info={cutoffHz:baseCutoff,extraCutHz:null,lowDominanceDb:null,noiseBelowSpeechDb:null,noiseSeconds:noiseCount/sr};
  const base=highpass(x,sr,baseCutoff);
  if(noiseCount<sr*0.3||speechCount<sr*0.3)return{y:base,info};
  const low=Math.max(total-above150,0),eps=1e-20;
  info.lowDominanceDb=10*Math.log10((low+eps)/(above300+eps));
  info.noiseBelowSpeechDb=10*Math.log10((speechPow/speechCount+eps)/(total/noiseCount+eps));
  // Ignore inaudible residue (more than 45 dB under the speech).
  if(info.noiseBelowSpeechDb>45||info.lowDominanceDb<6)return{y:base,info};
  // Extra cut is zero-phase (forward + backward, 4th-order magnitude): offline
  // processing can afford it, and it removes rumble without smearing speech phase.
  // On clean speech: 80 Hz costs ~0.4 dB of speech energy, 100 Hz ~0.7 dB.
  info.extraCutHz=info.lowDominanceDb>=12?100:80;
  return{y:zeroPhaseHighpass(base,sr,info.extraCutHz),info};
}

// De-esser. After denoising and compression the 5 kHz+ band of sibilants sits 3-4 dB
// above clean speech. Split the signal with a zero-phase 5 kHz high-pass (low = x - high
// reconstructs exactly) and turn the high band down only in frames where it rises above
// a threshold tied to the speech level. Clean speech's 98th percentile sits ~1 dB below
// the default threshold, so normal recordings are barely touched.
function deEss(x,sr,{splitHz=5000,thresholdDb=-4,ratio=3,maxReductionDb=6,attackMs=1,releaseMs=40}={}){
  const info={enabled:true,splitHz,thresholdDb,frames:0,activeFrames:0,meanReductionDb:0,maxReductionDb:0};
  if(sr<splitHz*2.2||x.length<sr*0.3){info.enabled=false;return{y:x,info}}
  const high=zeroPhaseHighpass(zeroPhaseHighpass(x,sr,splitHz),sr,splitHz);
  const analysis=speechAnalysis(x,sr);
  let act=0,actN=0;for(let i=0;i<x.length;i++)if(analysis.active[i]){act+=x[i]*x[i];actN++}
  if(!actN){for(let i=0;i<x.length;i++)act+=x[i]*x[i];actN=x.length}
  if(act<=0){info.enabled=false;return{y:x,info}}
  const speechDb=10*Math.log10(act/actN),hop=Math.max(1,Math.round(sr*0.005)),frames=Math.ceil(x.length/hop);
  const target=new Float32Array(frames);let sum=0,count=0;
  for(let f=0;f<frames;f++){
    const a=f*hop,b=Math.min(x.length,a+hop);let e=0;for(let i=a;i<b;i++)e+=high[i]*high[i];
    const over=10*Math.log10(e/Math.max(1,b-a)+1e-20)-speechDb-thresholdDb;
    const red=over>0?Math.min(maxReductionDb,over*(1-1/ratio)):0;target[f]=red;
    if(red>0){sum+=red;count++;info.maxReductionDb=Math.max(info.maxReductionDb,red)}
  }
  info.frames=frames;info.activeFrames=count;info.meanReductionDb=count?sum/count:0;
  if(!count)return{y:x,info};
  const att=Math.exp(-1/(sr*attackMs/1000)),rel=Math.exp(-1/(sr*releaseMs/1000));
  // Look ahead by half a frame so the cut is in place when the sibilant starts.
  const lead=Math.round(hop/2);let env=0;const y=new Float32Array(x.length);
  for(let i=0;i<x.length;i++){
    const t=target[Math.min(frames-1,Math.floor(Math.min(x.length-1,i+lead)/hop))],c=t>env?att:rel;
    env=c*env+(1-c)*t;const g=Math.pow(10,-env/20);
    y[i]=x[i]-high[i]+high[i]*g;
  }
  return{y,info};
}

function zeroPhaseHighpass(x,sr,cutoff){
  const forward=highpass(x,sr,cutoff);
  forward.reverse();
  const back=highpass(forward,sr,cutoff);
  return back.reverse();
}

function compress(x,sr,ratio){
  const y=new Float32Array(x.length),win=Math.max(1,Math.round(sr*.012)),attack=Math.exp(-1/(sr*.004)),release=Math.exp(-1/(sr*.09));
  let env=0,prev=1,sum=0;
  for(let i=0;i<x.length;i++){
    sum+=x[i]*x[i];if(i>=win)sum-=x[i-win]*x[i-win];
    const level=Math.sqrt(Math.max(0,sum)/Math.min(win,i+1)),coef=level>env?attack:release;
    env=coef*env+(1-coef)*level;
    const levelDb=db(env),threshold=.0631;
    let target=1;
    if(env>threshold){const outDb=-24+(levelDb+24)/ratio;target=Math.pow(10,(outDb-levelDb)/20)}
    const c=target<prev?Math.exp(-1/(sr*.003)):Math.exp(-1/(sr*.08));
    prev=c*prev+(1-c)*target;y[i]=x[i]*prev;
  }
  return y;
}

function truePeak(x){
  let p=0;
  for(let i=0;i<x.length;i++){
    p=Math.max(p,Math.abs(x[i]));
    const y0=x[Math.max(0,i-1)],y1=x[i],y2=x[Math.min(x.length-1,i+1)],y3=x[Math.min(x.length-1,i+2)];
    for(let q=1;q<4&&i+1<x.length;q++){
      const t=q/4,t2=t*t,t3=t2*t,v=.5*((2*y1)+(-y0+y2)*t+(2*y0-5*y1+4*y2-y3)*t2+(-y0+3*y1-3*y2+y3)*t3);
      p=Math.max(p,Math.abs(v));
    }
  }
  return p;
}

function peakLimit(x,sr,ceilingDb=-1){
  const ceiling=Math.pow(10,ceilingDb/20),look=Math.max(1,Math.round(sr*.005)),deque=new Int32Array(x.length+1),y=new Float32Array(x.length);
  let head=0,tail=0,gain=1;
  for(let i=0;i<x.length;i++){
    const add=Math.min(x.length-1,i+look);
    while(tail>head&&Math.abs(x[deque[tail-1]])<=Math.abs(x[add]))tail--;
    deque[tail++]=add;
    while(tail>head&&deque[head]<i)head++;
    const pk=Math.abs(x[deque[head]]),want=pk>ceiling?ceiling/pk:1;
    if(want<gain)gain=want;else gain=1-(1-gain)*Math.exp(-1/(sr*.08));
    y[i]=x[i]*gain;
  }
  const tp=truePeak(y);
  if(tp>ceiling){const correction=ceiling/tp;for(let i=0;i<y.length;i++)y[i]*=correction}
  return y;
}

// VAD-driven soft downward expander. It only attenuates frames the VAD marks as
// non-speech, and the expansion is proportional (not a hard gate), so isolated
// low-level speech leaks through instead of producing holes.
function softExpander(x,sr,analysis,{ratio=2,maxReductionDb=12,attackMs=5,releaseMs=150,thresholdOffsetDb=3}={}){
  if(!x.length)return{y:Float32Array.from(x),meanNoiseGainDb:0,minNoiseGainDb:0,frames:0};
  const frame=Math.max(1,Math.round(sr*.01)),hop=frame,count=Math.ceil(x.length/hop);
  const thresholdDb=Math.max(analysis.noiseFloorDb+thresholdOffsetDb,analysis.speechLevelDb-22,-70);
  const attack=Math.exp(-hop/(sr*attackMs/1000)),release=Math.exp(-hop/(sr*releaseMs/1000));
  const gains=new Float32Array(count);
  let g=1,noiseSum=0,noiseMin=0,noiseFrames=0;
  for(let i=0;i<count;i++){
    const st=i*hop,level=db(frameRms(x,st,frame));
    let target=1;
    if(!analysis.active[Math.min(analysis.active.length-1,st+Math.floor(frame/2))]&&level<thresholdDb){
      const reduction=Math.min(maxReductionDb,(thresholdDb-level)*(ratio-1));
      target=Math.pow(10,-reduction/20);
    }
    const coef=target<g?attack:release;
    g=coef*g+(1-coef)*target;
    gains[i]=g;
    if(!analysis.active[Math.min(analysis.active.length-1,st+Math.floor(frame/2))]){const gdb=db(g);noiseSum+=gdb;noiseMin=Math.min(noiseMin,gdb);noiseFrames++}
  }
  const y=new Float32Array(x.length);
  for(let i=0;i<count;i++){
    const st=i*hop,end=Math.min(x.length,st+hop),g0=gains[i],g1=gains[Math.min(count-1,i+1)];
    for(let j=st;j<end;j++){const t=(j-st)/Math.max(1,end-st);y[j]=x[j]*(g0+(g1-g0)*t)}
  }
  return{y,meanNoiseGainDb:noiseFrames?noiseSum/noiseFrames:0,minNoiseGainDb:noiseFrames?noiseMin:0,frames:noiseFrames};
}

// Average the channels' power, so one gain curve drives every channel and the stereo image holds.
function linkedPower(channels){
  if(channels.length===1)return channels[0];
  const y=new Float32Array(channels[0].length);
  for(let i=0;i<y.length;i++){let s=0;for(const c of channels)s+=c[i]*c[i];y[i]=Math.sqrt(s/channels.length)}
  return y;
}

// Multiply every channel by a per-frame dB curve, interpolated between frame centres.
function applyGainCurve(channels,gainsDb,hop){
  const last=gainsDb.length-1;
  return channels.map(c=>{
    const y=new Float32Array(c.length);
    for(let i=0;i<c.length;i++){
      const p=clamp(i/hop-.5,0,last),k=Math.floor(p),g=gainsDb[k]+(gainsDb[Math.min(last,k+1)]-gainsDb[k])*(p-k);
      y[i]=c[i]*Math.pow(10,g/20);
    }
    return y;
  });
}

function smoothCurve(values,radius){
  let v=values;
  for(let pass=0;pass<2;pass++){
    const sums=new Float64Array(v.length+1),out=new Float32Array(v.length);
    for(let i=0;i<v.length;i++)sums[i+1]=sums[i]+v[i];
    for(let i=0;i<v.length;i++){const a=Math.max(0,i-radius),b=Math.min(v.length,i+radius+1);out[i]=(sums[b]-sums[a])/(b-a)}
    v=out;
  }
  return v;
}

// Even level: bring quiet and loud sentences to the same loudness. The VAD splits the clip into
// phrases. Inside a phrase the level is averaged over up to 3 s, so a short sentence gets one gain
// and a long one is followed slowly, without pumping on syllables. Pauses take a gain between their
// neighbours. Phrases far below the speech level are treated as background and are not lifted.
function evenLevel(channels,sr,{windowSeconds=3,amount=.9,maxBoostDb=10,maxCutDb=12,evenEnoughDb=1.5,minPhraseMs=250,joinMs=200,backgroundDb=22}={}){
  const info={enabled:true,phrases:0,spreadBeforeDb:0,minGainDb:0,maxGainDb:0},mono=linkedPower(channels);
  const {frameActive,levels}=speechAnalysis(mono,sr,{hangoverMs:60}),hop=Math.max(1,Math.round(sr*.01)),n=levels.length;
  const runs=[];
  for(let i=0;i<n;i++){
    if(!frameActive[i])continue;
    const last=runs[runs.length-1];
    if(last&&i-last.b<=joinMs/10)last.b=i+1;else runs.push({a:i,b:i+1});
  }
  const power=new Float64Array(n+1),count=new Float64Array(n+1);
  for(let i=0;i<n;i++){power[i+1]=power[i]+(frameActive[i]?Math.pow(10,levels[i]/10):0);count[i+1]=count[i]+frameActive[i]}
  const level=(a,b)=>10*Math.log10((power[b]-power[a])/Math.max(1,count[b]-count[a])+1e-20);
  const all=runs.filter(r=>r.b-r.a>=minPhraseMs/10).map(r=>({...r,db:level(r.a,r.b)}));
  const loudest=Math.max(...all.map(r=>r.db)),phrases=all.filter(r=>r.db>loudest-backgroundDb);
  if(!phrases.length){info.enabled=false;return{channels,info}}
  // Aim for the middle phrase (weighted by length), so the overall level barely moves.
  const sorted=[...phrases].sort((x,y)=>x.db-y.db),half=sorted.reduce((s,r)=>s+r.b-r.a,0)/2;
  let seen=0,target=sorted[0].db;
  for(const r of sorted){seen+=r.b-r.a;target=r.db;if(seen>=half)break}
  const gains=new Float32Array(n),radius=Math.round(windowSeconds*50);
  phrases.forEach((r,k)=>{
    for(let i=r.a;i<r.b;i++)gains[i]=clamp((target-level(Math.max(r.a,i-radius),Math.min(r.b,i+radius+1)))*amount,-maxCutDb,maxBoostDb);
    const from=k?phrases[k-1].b:0,g1=gains[r.a],g0=k?gains[from-1]:g1;
    for(let i=from;i<r.a;i++)gains[i]=g0+(g1-g0)*(i-from+1)/(r.a-from+1);
  });
  const end=phrases[phrases.length-1].b;gains.fill(gains[end-1],end);
  const curve=smoothCurve(gains,6);
  info.phrases=phrases.length;info.spreadBeforeDb=loudest-sorted[0].db;
  info.minGainDb=curve.reduce((a,b)=>Math.min(a,b));info.maxGainDb=curve.reduce((a,b)=>Math.max(a,b));
  // Speech that is already even is left exactly as it was.
  if(info.minGainDb>-evenEnoughDb&&info.maxGainDb<evenEnoughDb){info.minGainDb=info.maxGainDb=0;return{channels,info}}
  return{channels:applyGainCurve(channels,curve,hop),info};
}

// Spike control: turn down shouts, laughs and knocks that jump well above the speech level.
// The gain is ready before the spike arrives, and normal syllable peaks stay under the threshold.
function tameSpikes(channels,sr,{thresholdDb=6,ratio=5,maxReductionDb=14,releaseMs=120}={}){
  const info={enabled:true,activeFrames:0,maxReductionDb:0},mono=linkedPower(channels);
  const analysis=speechAnalysis(mono,sr),hop=Math.max(1,Math.round(sr*.005)),n=Math.ceil(mono.length/hop);
  // The upper-middle active frame is a steady reference: a few very loud frames cannot raise it.
  const active=analysis.levels.filter((v,i)=>analysis.frameActive[i]),speechDb=percentile(active,.75);
  if(!active.length||speechDb<-65){info.enabled=false;return{channels,info}}
  const wanted=new Float32Array(n);
  for(let f=0;f<n;f++){
    const over=db(frameRms(mono,f*hop-hop/2|0,hop*2))-speechDb-thresholdDb;
    if(over>0){wanted[f]=Math.min(maxReductionDb,over*(1-1/ratio));info.activeFrames++}
  }
  if(!info.activeFrames)return{channels,info};
  const release=Math.exp(-hop/(sr*releaseMs/1000)),gains=new Float32Array(n);let held=0;
  for(let f=0;f<n;f++){
    let ahead=wanted[f];for(let k=1;k<=2&&f+k<n;k++)ahead=Math.max(ahead,wanted[f+k]);
    held=Math.max(ahead,held*release);gains[f]=-held;info.maxReductionDb=Math.max(info.maxReductionDb,held);
  }
  return{channels:applyGainCurve(channels,smoothCurve(gains,1),hop),info};
}

function metrics(x,sr){
  let peak=0,s=0;
  for(const v of x){peak=Math.max(peak,Math.abs(v));s+=v*v}
  return{rms:db(Math.sqrt(s/Math.max(1,x.length))),lufs:loudness(x,sr),peakDbfs:db(peak),truePeakDbtp:db(truePeak(x)),sampleRate:sr,duration:x.length/sr};
}

function normalizeForDenoise(channels,sr,enabled=true){
  let normalized=channels,inputGainDb=0,inputSpeechDb=-Infinity;
  if(enabled){
    const levels=channels.map(c=>speechLevelDb(c,sr)).filter(Number.isFinite);
    inputSpeechDb=levels.length?Math.max(...levels):-Infinity;
    if(Number.isFinite(inputSpeechDb)&&inputSpeechDb>-65){
      inputGainDb=clamp(-23-inputSpeechDb,-18,18);
      const gain=Math.pow(10,inputGainDb/20);
      normalized=channels.map(c=>Float32Array.from(c,v=>v*gain));
    }
  }
  return{channels:normalized,inputGainDb,inputSpeechDb};
}

// The exact signal process() hands to the denoiser, so a caller can run the model ahead of time.
function prepareDenoiseInput(input,{inputNormalize=true}={}){
  const channels=input.channels.map(c=>Float32Array.from(c));
  return normalizeForDenoise(channels,input.sampleRate,inputNormalize);
}

function process(input,{preset='studio',targetLufs=-16,peakCeilingDbtp=-1,onStage=()=>{},denoiser=null,noiseReduction,voiceClarity=50,inputNormalize=true,adaptiveLowCut:useAdaptiveLowCut=true,deEsser:useDeEsser=true,speechGain=true,evenLevel:useEvenLevel=false,spikeControl=false,softVoice=false,expander=null,expanderRatio=2,expanderMaxReductionDb=12,expanderThresholdOffsetDb=3,bypass={}}={}){
  if(!input||!input.channels?.length||!input.channels[0]?.length)throw new Error('Audio is empty');
  const cfg=PRESETS[preset]||PRESETS.studio,sr=input.sampleRate;
  if(!Number.isFinite(sr)||sr<8000||sr>192000)throw new RangeError(`Unsupported sample rate: ${sr}`);
  if(input.channels.length>2)throw new RangeError(`Unsupported channel count: ${input.channels.length}`);
  const length=input.channels[0].length;
  if(input.channels.some(c=>c.length!==length))throw new RangeError('Audio channels have different sample lengths');
  const channels=input.channels.map((c,index)=>{
    for(let i=0;i<c.length;i++)if(!Number.isFinite(c[i]))throw new TypeError(`Channel ${index+1} contains a non-finite sample at ${i}`);
    return Float32Array.from(c);
  });
  const before=channels.map(c=>metrics(c,sr));
  const start=performanceNow();
  // A high input SNR means there is little noise to suppress. Keep compression
  // and expansion out of the path so clean speech is not waveform-damaged.
  const inputAnalyses=channels.map(c=>speechAnalysis(c,sr));
  const inputSnrDb=inputAnalyses.length?Math.max(...inputAnalyses.map(a=>a.speechLevelDb-a.noiseFloorDb)):-Infinity;
  const cleanMode=Number.isFinite(inputSnrDb)&&inputSnrDb>=30;
  // The model is level-sensitive. Normalize the speech level before inference so
  // quiet and loud recordings exercise the same operating point.
  const {channels:normalized,inputGainDb,inputSpeechDb}=normalizeForDenoise(channels,sr,inputNormalize);
  onStage('denoise');
  const lowCut=[];
  const denoised=normalized.map(c=>{
    const cleaned=denoiser?denoiser(c,sr,preset,noiseReduction):denoise(c,sr,preset);
    if(!cleaned||cleaned.length!==c.length)throw new RangeError('Denoiser returned an invalid output length');
    for(let i=0;i<cleaned.length;i++)if(!Number.isFinite(cleaned[i]))throw new TypeError(`Denoiser returned a non-finite sample at ${i}`);
    if(bypass.highpass)return cleaned;
    if(!useAdaptiveLowCut||cleanMode){lowCut.push({cutoffHz:65,extraCutHz:null,lowDominanceDb:null,noiseBelowSpeechDb:null,noiseSeconds:null});return highpass(cleaned,sr,65)}
    const r=adaptiveLowCut(cleaned,sr);lowCut.push(r.info);return r.y;
  });
  onStage('compression');
  const evened=useEvenLevel?evenLevel(denoised,sr):{channels:denoised,info:{enabled:false}};
  const tamed=spikeControl?tameSpikes(evened.channels,sr):{channels:evened.channels,info:{enabled:false}};
  const clarityGainDb=cleanMode?0:clamp((Number(voiceClarity)-50)*0.05,-2.5,2.5);
  const compressionRatio=cleanMode?1:cfg.compression;
  const deEssInfo=[];
  const compressed=tamed.channels.map(c=>{
    const leveled=bypass.compression?c:compress(c,sr,compressionRatio);
    const shaped=Math.abs(clarityGainDb)<0.01?leveled:biquad(leveled,sr,'highshelf',Math.min(3400,sr*0.42),0.707,clarityGainDb);
    if(softVoice){
      // Soft tone: ease the bright edge and hold back sharp S sounds, on clean recordings too.
      const r=deEss(biquad(shaped,sr,'highshelf',Math.min(3000,sr*.42),.707,-4),sr,{thresholdDb:-9,ratio:4});
      deEssInfo.push(r.info);return r.y;
    }
    if(!useDeEsser||cleanMode||bypass.deEsser){deEssInfo.push({enabled:false});return shaped}
    const r=deEss(shaped,sr);deEssInfo.push(r.info);return r.y;
  });
  onStage('loudness');
  const desiredLufs=Number.isFinite(Number(targetLufs))?clamp(Number(targetLufs),-24,-12):-16;
  let gainDb=0,speechLufs=-Infinity;
  if(!bypass.loudness&&speechGain){
    const analyses=compressed.map(c=>speechAnalysis(c,sr));
    const measured=analyses.map(a=>a.speechLufs).filter(Number.isFinite);
    speechLufs=measured.length?Math.max(...measured):-Infinity;
    if(Number.isFinite(speechLufs)&&speechLufs>-65)gainDb=clamp(desiredLufs-speechLufs,-12,cfg.maxGain);
  }else if(!bypass.loudness){
    const measured=compressed.map(c=>loudness(c,sr)).filter(Number.isFinite);
    const integrated=measured.length?measured.reduce((a,b)=>a+b,0)/measured.length:-Infinity;
    if(Number.isFinite(integrated)&&integrated>-65)gainDb=clamp(desiredLufs-integrated,-6,cfg.maxGain);
  }
  // In clean mode, prefer headroom over loudness: cap makeup gain so the true
  // peak lands on the ceiling and the limiter does not modulate an already clean
  // signal. Noisy material keeps the loudness target and uses the limiter.
  if(cleanMode&&Number.isFinite(gainDb)&&compressed.length){
    const peak=Math.max(...compressed.map(c=>truePeak(c)));
    const headroomDb=peakCeilingDbtp-db(peak);
    if(Number.isFinite(headroomDb))gainDb=Math.min(gainDb,headroomDb);
  }
  const gain=Math.pow(10,gainDb/20);
  const gained=compressed.map(c=>Float32Array.from(c,v=>v*gain));
  // Optional VAD-driven expander, Maximum only. Default: enabled for Maximum.
  let expanded=gained,expanderInfo=null;
  const useExpander=preset==='maximum'&&!cleanMode&&!bypass.expander&&expander!==false;
  if(useExpander){
    const analyses=gained.map(c=>speechAnalysis(c,sr));
    const results=gained.map((c,i)=>softExpander(c,sr,analyses[i],{ratio:clamp(Number(expanderRatio)||2,1.2,4),maxReductionDb:clamp(Number(expanderMaxReductionDb)||12,0,30),thresholdOffsetDb:clamp(Number(expanderThresholdOffsetDb)||3,0,12)}));
    expanded=results.map(r=>r.y);
    const frames=results.reduce((s,r)=>s+r.frames,0);
    expanderInfo={
      enabled:true,
      meanNoiseGainDb:frames?results.reduce((s,r)=>s+r.meanNoiseGainDb*r.frames,0)/frames:0,
      minNoiseGainDb:results.length?Math.min(...results.map(r=>r.minNoiseGainDb)):0,
      noiseFrames:frames
    };
  }else if(preset==='maximum'){
    expanderInfo={enabled:false,meanNoiseGainDb:0,minNoiseGainDb:0,noiseFrames:0};
  }
  onStage('limiter');
  const limited=bypass.limiter?expanded:expanded.map(c=>peakLimit(c,sr,peakCeilingDbtp));
  const after=limited.map(c=>metrics(c,sr));
  const afterSpeech=limited.map(c=>speechAnalysis(c,sr));
  return{
    channels:limited,sampleRate:sr,preset,
    engine:denoiser?(denoiser.engineName||'GTCRN neural speech enhancement (WebAssembly)'):'local spectral-subtraction (non-neural)',
    fallbackUsed:false,processingMs:performanceNow()-start,
    input:before,output:after,targetLufs:desiredLufs,appliedGainDb:gainDb,peakCeilingDbtp,
    inputNormalization:{enabled:inputNormalize,gainDb:inputGainDb,inputSpeechDb},
    speechGain:{enabled:speechGain,speechLufs,appliedGainDb:gainDb},
    evenLevel:evened.info,spikeControl:tamed.info,softVoice:!!softVoice,
    expander:expanderInfo,lowCut,deEsser:deEssInfo,
    inputSnrDb,cleanMode,compressionRatio,
    diagnostics:{
      inputLufs:before.map(m=>m.lufs),outputLufs:after.map(m=>m.lufs),
      inputSpeechLufs:before.map((m,i)=>speechAnalysis(channels[i],sr).speechLufs),
      outputSpeechLufs:afterSpeech.map(a=>a.speechLufs),
      inputRms:before.map(m=>m.rms),outputRms:after.map(m=>m.rms),
      inputPeak:before.map(m=>m.peakDbfs),outputPeak:after.map(m=>m.peakDbfs),
      estimatedTruePeak:after.map(m=>m.truePeakDbtp)
    }
  };
}

function encodeWav(input){
  if(!input||!Number.isInteger(input.sampleRate)||input.sampleRate<8000||!input.channels?.length||!input.channels[0]?.length)throw new Error('Invalid audio for WAV export');
  const n=input.channels[0].length,ch=input.channels.length;
  if(input.channels.some(c=>c.length!==n)||ch>2)throw new Error('Unsupported channel layout');
  const size=44+n*ch*2,view=new DataView(new ArrayBuffer(size)),tag=(o,s)=>{for(let i=0;i<s.length;i++)view.setUint8(o+i,s.charCodeAt(i))};
  tag(0,'RIFF');view.setUint32(4,size-8,true);tag(8,'WAVE');tag(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,ch,true);view.setUint32(24,input.sampleRate,true);view.setUint32(28,input.sampleRate*ch*2,true);view.setUint16(32,ch*2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,n*ch*2,true);
  let o=44;
  for(let i=0;i<n;i++)for(let c=0;c<ch;c++){const x=Math.max(-1,Math.min(1,input.channels[c][i]));view.setInt16(o,x<0?x*32768:x*32767,true);o+=2}
  return new Uint8Array(view.buffer);
}

function performanceNow(){return typeof performance!=='undefined'&&performance.now?performance.now():Date.now()}

return{PRESETS,process,metrics,loudness,truePeak,denoise,encodeWav,highpass,compress,peakLimit,biquad,speechAnalysis,speechLevelDb,softExpander,adaptiveLowCut,zeroPhaseHighpass,deEss,evenLevel,tameSpikes,prepareDenoiseInput};
});
