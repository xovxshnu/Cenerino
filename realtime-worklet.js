class CenerinoRealtimeProcessor extends AudioWorkletProcessor {
  constructor() {
    super(); this.blockSize = Math.max(128, Math.round(sampleRate * 0.016));
    this.input = new Float32Array(this.blockSize); this.inputOffset = 0;
    this.ready = []; this.bypass = false; this.frames = 0; this.dropped = 0; this.started = false; this.playing = null; this.playOffset = 0; this.meterTick = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === 'bypass') this.bypass = !!data.value;
      if (data.type === 'result') {
        this.ready.push(data.samples);
        while (this.ready.length > 4) { this.ready.shift(); this.dropped++; }
      }
      if (data.type === 'reset') { this.ready.length = 0; this.started = false; this.playing = null; this.playOffset = 0; }
    };
  }
  process(inputs, outputs) {
    const src = inputs[0]?.[0], out = outputs[0]?.[0]; if (!out) return true;
    if (!src) { out.fill(0); return true; }
    const rms = (a) => { let s=0; for(let i=0;i<a.length;i++)s+=a[i]*a[i]; return Math.sqrt(s/Math.max(1,a.length)); };
    let srcOffset=0;
    while(srcOffset<src.length){const n=Math.min(src.length-srcOffset,this.blockSize-this.inputOffset);this.input.set(src.subarray(srcOffset,srcOffset+n),this.inputOffset);srcOffset+=n;this.inputOffset+=n;
      if(this.inputOffset===this.blockSize){const block=this.input.slice();this.port.postMessage({type:'input',samples:block,rms:rms(block),frame:++this.frames},[block.buffer]);this.inputOffset=0;}}
    if(this.bypass){for(let i=0;i<out.length;i++)out[i]=src[i]||0;}
    else {
      if(!this.started&&this.ready.length>=2)this.started=true;
      // A result block can end partway through this output buffer (blocks are only a multiple of
      // 128 samples at some sample rates), so continue straight into the next one.
      let filled=0;
      while(this.started&&filled<out.length){
        if(!this.playing){if(!this.ready.length)break;this.playing=this.ready.shift();this.playOffset=0;}
        const n=Math.min(out.length-filled,this.playing.length-this.playOffset);
        out.set(this.playing.subarray(this.playOffset,this.playOffset+n),filled);
        filled+=n;this.playOffset+=n;
        if(this.playOffset>=this.playing.length){this.playing=null;this.playOffset=0;}
      }
      if(filled<out.length)out.fill(0,filled);
    }
    if(++this.meterTick>=6){this.meterTick=0;this.port.postMessage({type:'meter',input:rms(src),output:rms(out),dropped:this.dropped});}
    return true;
  }
}
registerProcessor('cenerino-realtime',CenerinoRealtimeProcessor);
