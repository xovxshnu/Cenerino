import { GtcrnProcessor, loadGtcrnModule } from './vendor/gtcrn/index.mjs';
import { measureModelDelay } from './audio-alignment.mjs';
const RATE=48000, FRAME=768; let processor,model,processing=false,pending=null,preset='studio',modelRate=RATE,nodePort;
const isNode=typeof process!=='undefined'&&!!process.versions?.node&&typeof self==='undefined';
if(isNode)({parentPort:nodePort}=await import('node:worker_threads'));
const send=(data,transfer=[])=>isNode?nodePort.postMessage(data,transfer):self.postMessage(data,transfer);
async function initialize(){const url=new URL('./vendor/gtcrn/gtcrn.wasm',import.meta.url);let wasmBinary;if(isNode){const {readFile}=await import('node:fs/promises');wasmBinary=await readFile(url);}else{const response=await fetch(url);if(!response.ok)throw Error(`GTCRN WASM load failed: ${response.status}`);wasmBinary=await response.arrayBuffer();}model=await loadGtcrnModule({wasmBinary});
  // Measure both model rates now (the results are cached), so changing preset does not stall live audio.
  measureModelDelay(model,16000);measureModelDelay(model,RATE);setModelRate();}
function setModelRate(){modelRate=preset==='natural'?16000:RATE;processor?.destroy();processor=new GtcrnProcessor(model,{sampleRate:modelRate});}
function resample(input,length){const out=new Float32Array(length);for(let i=0;i<length;i++){const p=i*input.length/length,a=Math.floor(p),f=p-a;out[i]=(input[a]||0)*(1-f)+(input[Math.min(a+1,input.length-1)]||0)*f;}return out;}
// The model output lags its input, so the original must be delayed by the same amount before the two
// are mixed; otherwise the mix comb-filters and sounds hollow.
let dryHistory=new Float32Array(0);
function delayDry(samples,sourceRate){
  const size=Math.ceil(sourceRate*.1),delay=Math.min(size,Math.round(measureModelDelay(model,modelRate)*sourceRate/modelRate));
  if(dryHistory.length!==size)dryHistory=new Float32Array(size);
  const joined=new Float32Array(size+samples.length);joined.set(dryHistory);joined.set(samples,size);
  dryHistory=joined.slice(samples.length);
  return joined.subarray(size-delay,size-delay+samples.length);
}
function processBlock(samples,sourceRate){const frameLength=Math.round(modelRate*(samples.length/sourceRate));const modelIn=resample(samples,frameLength);const clean=processor.process(modelIn);const atSource=resample(clean,samples.length),dry=delayDry(samples,sourceRate);const wet={natural:.62,studio:.84,maximum:1}[preset]??.84;const out=new Float32Array(samples.length);for(let i=0;i<out.length;i++)out[i]=dry[i]*(1-wet)+atSource[i]*wet;return out;}
function rms(samples){let sum=0;for(let i=0;i<samples.length;i++)sum+=samples[i]*samples[i];return Math.sqrt(sum/Math.max(1,samples.length))}
async function consume(message){if(processing){pending=message;return}processing=true;try{const activePreset=preset,pathRate=modelRate,t=performance.now(),out=processBlock(new Float32Array(message.samples),message.sampleRate),ms=performance.now()-t;send({type:'result',samples:out.buffer,frame:message.frame,ms,preset:activePreset,pathRate,inputRms:message.inputRms||0,outputRms:rms(out)},[out.buffer]);}catch(e){send({type:'failure',name:e.name,message:e.message,stack:e.stack});}finally{processing=false;if(pending){const next=pending;pending=null;void consume(next)}}}
async function onMessage({data}){try{if(data.type==='init'){preset=data.preset||preset;await initialize();send({type:'ready',frameSize:FRAME,modelRate});}else if(data.type==='preset'){preset=data.value;setModelRate()}else if(data.type==='reset'){setModelRate();pending=null;dryHistory=new Float32Array(0);}else if(data.type==='frame')void consume(data)}catch(e){send({type:'failure',name:e.name,message:e.message,stack:e.stack})}}
if(isNode)nodePort.on('message',data=>{void onMessage({data})});else self.onmessage=event=>{void onMessage(event)};
