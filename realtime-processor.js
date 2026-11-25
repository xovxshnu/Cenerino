(function(root){
  const MAX_MEASUREMENTS = 3600;
  const FRAME_DURATION_MS = 16;

  function createLagState(requestedPreset='studio') {
    return { requestedPreset, activePreset:requestedPreset, lowFrames:0, autoBypassed:false };
  }

  function adaptivePreset(state, averageMs) {
    const next={...state, resetWindow:false, message:''};
    if (next.autoBypassed) return next;
    if (averageMs > 12) {
      next.lowFrames=0;
      next.resetWindow=true;
      if (next.activePreset !== 'natural') {
        next.activePreset='natural';
        next.message='Reduced processing to keep up';
      } else {
        next.autoBypassed=true;
        next.message='Live enhancement paused: this phone is too slow for the current setting. Monitoring raw mic.';
      }
      return next;
    }
    if (averageMs < 8) next.lowFrames++;
    else next.lowFrames=0;
    if (next.lowFrames >= 200 && next.activePreset !== next.requestedPreset) {
      next.activePreset=next.requestedPreset;
      next.lowFrames=0;
      next.resetWindow=true;
      next.message='Restored requested preset';
    }
    return next;
  }

  function advanceLagGuard(state, averageMs, timingWindow) {
    const next=adaptivePreset(state,averageMs);
    if(next.resetWindow&&timingWindow)timingWindow.length=0;
    return next;
  }

  function resumeLagGuard(state) {
    return {...state, autoBypassed:false, lowFrames:0, resetWindow:true, message:''};
  }
  function isBypassed(manualBypass,state) { return !!manualBypass || !!state?.autoBypassed; }
  function chooseLiveOutput(input,enhanced,bypass) { return bypass?input:enhanced; }

  function appendMeasurement(buffer, measurement) {
    buffer.push(measurement);
    if (buffer.length > MAX_MEASUREMENTS) buffer.splice(0, buffer.length-MAX_MEASUREMENTS);
    return buffer;
  }

  function summarizeMeasurements(buffer, frameDurationMs=FRAME_DURATION_MS) {
    if (!buffer.length) return {averageMs:NaN,maxMs:NaN,p95Ms:NaN,realTimeFactor:NaN};
    const values=buffer.map(row=>row.process_ms).sort((a,b)=>a-b);
    const sum=values.reduce((a,b)=>a+b,0), averageMs=sum/values.length;
    return {averageMs,maxMs:values[values.length-1],p95Ms:values[Math.max(0,Math.ceil(values.length*.95)-1)],realTimeFactor:averageMs/frameDurationMs};
  }

  function measurementsToCsv(buffer) {
    const header='frame,timestamp_ms,preset,path_rate,process_ms,dropped';
    return [header,...buffer.map(row=>[row.frame,row.timestamp_ms,row.preset,row.path_rate,row.process_ms,row.dropped].join(','))].join('\n');
  }

  function createLiveAudio({onStatus=()=>{},onStats=()=>{},onWarning=()=>{}}={}) {
    let context,stream,source,node,sink,worker,active=false;
    let lagState=createLagState('studio'), manualBypass=false, busy=false, queue=[], droppedFrames=0;
    let timings=[], pathRate=48000, workletDropped=0, statusFrames=0;
    const measurements=[];
    let summaryCache=summarizeMeasurements(measurements);
    const setAudioBypass=()=>node?.port.postMessage({type:'bypass',value:isBypassed(manualBypass,lagState)});
    const status=(mode='Live')=>{if(mode!=='Live'||++statusFrames%10===0)summaryCache=summarizeMeasurements(measurements);onStatus({mode,requestedPreset:lagState.requestedPreset,activePreset:lagState.activePreset,pathRate,autoBypassed:lagState.autoBypassed,summary:summaryCache})};
    const resetTimingWindow=()=>{timings=[];lagState.lowFrames=0};

    const stop=async()=>{
      active=false;worker?.terminate();worker=null;busy=false;queue=[];
      if(lagState.autoBypassed)lagState=resumeLagGuard(lagState);
      node?.disconnect();source?.disconnect();sink?.disconnect();node=source=sink=null;
      stream?.getTracks().forEach(track=>track.stop());stream=null;
      if(context){await context.close();context=null}
      status('Stopped');
    };

    const start=async()=>{
      if(active)return;
      try {
        if(location.protocol==='file:')throw new Error('VoiceForge needs to run through its local server for audio enhancement. Start VoiceForge using run.sh.');
        if(!navigator.mediaDevices?.getUserMedia||!window.AudioWorkletNode)throw new Error('This browser does not support live microphone enhancement.');
        stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:false,autoGainControl:false}});
        try{context=new AudioContext({sampleRate:48000,latencyHint:'interactive'})}catch{context=new AudioContext({latencyHint:'interactive'})}
        await context.audioWorklet.addModule(new URL('realtime-worklet.js',document.baseURI));
        node=new AudioWorkletNode(context,'voiceforge-realtime',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
        source=context.createMediaStreamSource(stream);sink=context.createGain();sink.gain.value=1;source.connect(node);node.connect(sink).connect(context.destination);
        worker=new Worker(new URL('realtime-worker.mjs',document.baseURI),{type:'module'});active=true;resetTimingWindow();workletDropped=0;
        setAudioBypass();
        status('Loading local speech model…');
        worker.onmessage=({data})=>{
          if(data.type==='ready'){pathRate=data.modelRate||pathRate;status();return}
          if(data.type==='failure'){busy=false;status('Live enhancement failed');onWarning(`${data.name}: ${data.message}`);return}
          if(data.type!=='result')return;
          busy=false;
          pathRate=data.pathRate||pathRate;
          const output=new Float32Array(data.samples);
          node?.port.postMessage({type:'result',samples:output},[output.buffer]);
          const record={frame:data.frame,timestamp_ms:Number(performance.now().toFixed(3)),preset:data.preset||lagState.activePreset,path_rate:data.pathRate||pathRate,process_ms:Number(data.ms),dropped:droppedFrames+workletDropped};
          appendMeasurement(measurements,record);
          timings.push(record.process_ms);if(timings.length>50)timings.shift();
          const average=timings.reduce((a,b)=>a+b,0)/timings.length;
          const updated=advanceLagGuard(lagState,average,timings);
          const previous=lagState;lagState={requestedPreset:updated.requestedPreset,activePreset:updated.activePreset,lowFrames:updated.lowFrames,autoBypassed:updated.autoBypassed};
          if(updated.resetWindow)resetTimingWindow();
          if(updated.message){onWarning(updated.message);if(updated.autoBypassed){queue=[];setAudioBypass()}else if(updated.activePreset!==previous.activePreset){pathRate=updated.activePreset==='natural'?16000:48000;worker?.postMessage({type:'preset',value:updated.activePreset});status()}}
          if(queue.length&&!lagState.autoBypassed){busy=true;worker.postMessage(queue.shift())}
          status();
          onStats({input:data.inputRms||0,output:data.outputRms||0,dropped:droppedFrames});
        };
        node.port.onmessage=({data})=>{
          if(data.type==='input'){
            if(lagState.autoBypassed||manualBypass)return;
            const message={type:'frame',samples:data.samples,sampleRate:context.sampleRate,frame:data.frame,inputRms:data.rms};
            if(busy){if(queue.length<1)queue.push(message);else{droppedFrames++;onWarning('Audio frames are being dropped to keep latency bounded.')}}
            else{busy=true;worker?.postMessage(message,[data.samples])}
          } else if(data.type==='meter'){workletDropped=data.dropped;onStats({...data,dropped:data.dropped+droppedFrames})}
        };
        worker.onerror=event=>{busy=false;status('Live enhancement failed');onWarning(`Realtime worker failed: ${event.message}`)};
        worker.postMessage({type:'init',preset:lagState.activePreset});
        await context.resume();
      } catch(error) {status('Could not start');onWarning(error.message);await stop();throw error}
    };

    const setPreset=value=>{
      if(!['natural','studio','maximum'].includes(value))return;
      lagState.requestedPreset=value;
      if(!lagState.autoBypassed&&lagState.activePreset===value)return;
      if(!lagState.autoBypassed&&lagState.activePreset==='natural'&&value!=='natural')return;
      lagState.activePreset=value;resetTimingWindow();pathRate=value==='natural'?16000:48000;
      worker?.postMessage({type:'preset',value});status();
    };
    const setBypass=value=>{manualBypass=!!value;setAudioBypass()};
    const resume=()=>{
      lagState=resumeLagGuard(lagState);manualBypass=false;queue=[];busy=false;resetTimingWindow();
      worker?.postMessage({type:'reset'});node?.port.postMessage({type:'reset'});setAudioBypass();status();
    };
    return {
      start,stop,setPreset,setBypass,resume,
      exportStats:()=>measurementsToCsv(measurements),
      get measurements(){return measurements},
      get averageMs(){return summarizeMeasurements(measurements).averageMs},
      get lagState(){return {...lagState}}
    };
  }

  const api={MAX_MEASUREMENTS,FRAME_DURATION_MS,createLagState,adaptivePreset,advanceLagGuard,resumeLagGuard,isBypassed,chooseLiveOutput,appendMeasurement,summarizeMeasurements,measurementsToCsv,createLiveAudio};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.VoiceForgeRealtime=api;
})(typeof globalThis!=='undefined'?globalThis:this);
