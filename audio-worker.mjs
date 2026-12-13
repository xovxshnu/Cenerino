/* Browser and Node worker protocol using bundled GTCRN WASM speech enhancement. */
import './audio-processing.js';
import * as dspModule from './audio-processing.js';
import { GtcrnProcessor, loadGtcrnModule } from './vendor/gtcrn/index.mjs';
import { alignDenoised, measureModelDelay } from './audio-alignment.mjs';

const DSP = globalThis.VoiceAudio || dspModule.default;
const isBrowserWorker = typeof self !== 'undefined' && typeof self.postMessage === 'function';
let nodePort = null;
if (!isBrowserWorker && typeof process !== 'undefined' && process.versions?.node) {
  ({ parentPort: nodePort } = await import('node:worker_threads'));
}
const send = (message, transfer = []) => isBrowserWorker
  ? self.postMessage(message, transfer)
  : nodePort.postMessage(message, transfer);
let modelPromise;
let dfn3Promise;
const DFN3_ENGINE = 'DeepFilterNet3 neural speech enhancement (WebAssembly)';
const GTCRN_ENGINE = 'GTCRN neural speech enhancement (WebAssembly)';
// DFN3 output lags its input by fft_size - hop + 2 lookahead frames = 1440 samples at 48 kHz.
const DFN3_DELAY = 1440;
// libDF picks a path per 10 ms frame from its local-SNR estimate (defaults -10/30/20 dB). Frames
// above 20 dB skipped the deep filter, whose low band is aligned differently, so speech at 10-20 dB
// SNR was smeared (SI-SDR fell to 2-5 dB). Keep every speech frame on ERB + deep filter; frames
// below -10 dB (noise only) still get the zero mask. See tools/eval/steps/step9-dfn3-thresholds.md.
const DFN3_THRESHOLDS = [-10, 100, 100];
const DFN3_RATE = 48000;
const DFN3_HOP = 480;

function metadata(data) {
  const channels = Array.isArray(data?.channels) ? data.channels : [];
  const first = channels[0];
  const length = first?.byteLength !== undefined
    ? Math.floor(first.byteLength / Float32Array.BYTES_PER_ELEMENT)
    : Number(first?.length) || 0;
  const sampleRate = Number(data?.sampleRate) || 0;
  return {
    duration: sampleRate > 0 ? length / sampleRate : 0,
    sampleRate,
    channelCount: channels.length,
    inputLength: length,
    preset: String(data?.preset || 'studio')
  };
}

function asChannels(data) {
  if (!DSP || typeof DSP.process !== 'function') throw new Error('Audio processing engine failed to load');
  if (!data || !Array.isArray(data.channels) || data.channels.length < 1) {
    throw new TypeError('Worker request has no audio channels');
  }
  const sr = Number(data.sampleRate);
  if (!Number.isFinite(sr) || sr < 8000 || sr > 192000) {
    throw new RangeError(`Unsupported sample rate: ${data.sampleRate}`);
  }
  if (data.channels.length > 2) throw new RangeError(`Unsupported channel count: ${data.channels.length}`);
  const channels = data.channels.map((value, index) => {
    const samples = value instanceof ArrayBuffer
      ? new Float32Array(value)
      : ArrayBuffer.isView(value)
        ? new Float32Array(value.buffer, value.byteOffset, value.byteLength / Float32Array.BYTES_PER_ELEMENT)
        : null;
    if (!samples) throw new TypeError(`Channel ${index + 1} is not a Float32 audio buffer`);
    if (!samples.length) throw new Error('Audio is empty');
    for (let i = 0; i < samples.length; i++) {
      if (!Number.isFinite(samples[i])) throw new TypeError(`Channel ${index + 1} contains a non-finite sample at ${i}`);
    }
    return samples;
  });
  if (channels.some(channel => channel.length !== channels[0].length)) {
    throw new RangeError('Audio channels have different sample lengths');
  }
  return { sampleRate: sr, channels };
}

async function getModel() {
  if (!modelPromise) {
    modelPromise = (async () => {
      let wasmBinary;
      const wasmUrl = new URL('./vendor/gtcrn/gtcrn.wasm', import.meta.url);
      if (isBrowserWorker) {
        const response = await fetch(wasmUrl, { credentials: 'same-origin' });
        if (!response.ok) throw new Error(`Could not load speech model (${response.status})`);
        wasmBinary = await response.arrayBuffer();
      } else {
        const { readFile } = await import('node:fs/promises');
        wasmBinary = await readFile(wasmUrl);
      }
      return loadGtcrnModule({ wasmBinary });
    })();
  }
  return modelPromise;
}

async function readVendor(relative) {
  const url = new URL(relative, import.meta.url);
  if (isBrowserWorker) {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Could not load ${relative} (${response.status})`);
    return new Uint8Array(await response.arrayBuffer());
  }
  const { readFile } = await import('node:fs/promises');
  return new Uint8Array(await readFile(url));
}

async function getDfn3() {
  if (!dfn3Promise) {
    dfn3Promise = (async () => {
      const [df, wasm, model] = await Promise.all([
        import('./vendor/deepfilternet3/df.mjs'),
        readVendor('./vendor/deepfilternet3/df_bg.wasm'),
        readVendor('./vendor/deepfilternet3/DeepFilterNet3_onnx.model')
      ]);
      const module = await WebAssembly.compile(wasm);
      df.initSync(module);
      return { df, model, module };
    })();
    dfn3Promise.catch(() => { dfn3Promise = undefined; });
  }
  return dfn3Promise;
}

function resample(input, fromRate, toRate) {
  if (fromRate === toRate) return Float32Array.from(input);
  const length = Math.max(1, Math.round(input.length * toRate / fromRate));
  const output = new Float32Array(length);
  const radius = 24;
  const cutoff = 0.94 * Math.min(1, toRate / fromRate);
  const sinc = x => Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
  for (let i = 0; i < length; i++) {
    const center = i * fromRate / toRate;
    const left = Math.max(0, Math.ceil(center - radius));
    const right = Math.min(input.length - 1, Math.floor(center + radius));
    let sum = 0, weight = 0;
    for (let j = left; j <= right; j++) {
      const distance = center - j;
      const window = 0.5 + 0.5 * Math.cos(Math.PI * distance / radius);
      const w = cutoff * sinc(distance * cutoff) * window;
      sum += input[j] * w;
      weight += w;
    }
    output[i] = weight ? sum / weight : 0;
  }
  return output;
}

let lastModelDelay = 0;

function makeDenoiser(model, options = {}) {
  const identityMask = options.identityMask === true;
  const denoise = (channel, sourceRate, preset, requestedStrength) => {
    const modelRate = sourceRate >= 44100 ? 48000 : 16000;
    const modelInput = modelRate === sourceRate ? channel : resample(channel, sourceRate, modelRate);
    const delay = measureModelDelay(model, modelRate);
    lastModelDelay = delay;
    // Pad with the model latency so the aligned output still covers the final
    // samples instead of zeroing the last `delay` samples of the recording.
    const paddedInput = new Float32Array(modelInput.length + delay);
    paddedInput.set(modelInput);
    const processor = new GtcrnProcessor(model, { sampleRate: modelRate });
    if (identityMask) processor.setMaskOverride(true);
    let aligned;
    try {
      const cleaned = new Float32Array(paddedInput.length);
      for (let start = 0; start < paddedInput.length; start += processor.frameSize) {
        const frame = new Float32Array(processor.frameSize);
        frame.set(paddedInput.subarray(start, Math.min(start + processor.frameSize, paddedInput.length)));
        const result = processor.process(frame);
        cleaned.set(result.subarray(0, Math.min(result.length, cleaned.length - start)), start);
      }
      aligned = alignDenoised(cleaned, delay).subarray(0, modelInput.length);
    } finally {
      if (identityMask) processor.setMaskOverride(false);
      processor.destroy();
    }
    const atSourceRate = modelRate === sourceRate ? aligned : resample(aligned, modelRate, sourceRate).subarray(0, channel.length);
    return wetMix(channel, atSourceRate, preset, requestedStrength);
  };
  denoise.engineName = GTCRN_ENGINE;
  return denoise;
}

function wetMix(channel, processed, preset, requestedStrength) {
  const presetStrength = { natural: 0.62, studio: 0.84, maximum: 1 }[preset] ?? 0.84;
  const wet = Number.isFinite(requestedStrength) ? Math.max(0, Math.min(1, requestedStrength / 100)) : presetStrength;
  const mixed = new Float32Array(channel.length);
  for (let i = 0; i < mixed.length; i++) mixed[i] = channel[i] * (1 - wet) + processed[i] * wet;
  return mixed;
}

// Parallel DFN3: long clips are split into segments that run in sub-workers at the same time.
// Each segment starts DFN3_WARM samples early (output discarded) so the model state settles, and
// neighbouring segments are crossfaded over DFN3_FADE samples. Output is not bit-identical to one
// sequential pass (the recurrent state takes a different path), so the eval checks NR and SI-SDR.
const DFN3_WARM = 5 * DFN3_RATE;
const DFN3_FADE = 960;
const DFN3_PARALLEL_MIN_SECONDS = 20;
const DFN3_MIN_SEGMENT_SECONDS = 10;

function hardwareThreads() {
  if (isBrowserWorker) return Number(self.navigator?.hardwareConcurrency) || 1;
  return Number(globalThis.navigator?.hardwareConcurrency) || 1;
}

function dfn3WorkerCount(samples, requested) {
  const seconds = samples / DFN3_RATE;
  if (requested === 1 || seconds < DFN3_PARALLEL_MIN_SECONDS) return 1;
  const cap = Number.isFinite(requested) && requested > 1 ? requested : Math.min(4, Math.max(1, hardwareThreads() - 2));
  return Math.max(1, Math.min(cap, Math.floor(seconds / DFN3_MIN_SEGMENT_SECONDS)));
}

async function spawnChunkWorker() {
  const url = new URL('./dfn3-chunk-worker.mjs', import.meta.url);
  if (isBrowserWorker) {
    const w = new Worker(url, { type: 'module' });
    return { post: (m, t) => w.postMessage(m, t), on: fn => { w.onmessage = e => fn(e.data); w.onerror = e => fn({ type: 'error', id: -1, message: e.message || 'chunk worker failed' }); }, end: () => w.terminate() };
  }
  const { Worker: NodeWorker } = await import('node:worker_threads');
  const w = new NodeWorker(url);
  return { post: (m, t) => w.postMessage(m, t), on: fn => { w.on('message', fn); w.on('error', e => fn({ type: 'error', id: -1, message: e.message })); }, end: () => w.terminate() };
}

// Run DFN3 over `input` (48 kHz) with `count` sub-workers. Returns the aligned output.
async function dfn3Parallel({ model, module }, input, count, thresholds, warm = DFN3_WARM, timing = []) {
  const n = input.length, seg = Math.ceil(n / count);
  const jobs = [];
  for (let k = 0; k < count; k++) {
    const s = k * seg, e = Math.min(n, (k + 1) * seg);
    if (s >= e) break;
    // Start on the sequential pass's 480-sample frame grid: a shifted grid changes which frames
    // libDF zero-masks, and noise reduction then drifts by several dB.
    const ws = k === 0 ? 0 : Math.max(0, Math.floor((s - warm) / DFN3_HOP) * DFN3_HOP);
    const we = Math.min(n, e + (k === count - 1 ? 0 : DFN3_FADE));
    jobs.push({ id: k, s, e, ws, we });
  }
  const t0 = performance.now();
  const workers = await Promise.all(jobs.map(() => spawnChunkWorker()));
  try {
    const results = await Promise.all(jobs.map((job, i) => new Promise((resolve, reject) => {
      const w = workers[i];
      w.on(msg => {
        if (msg.type === 'ready') {
          job.readyAt = performance.now();
          const samples = input.slice(job.ws, job.we);
          w.post({ type: 'run', id: job.id, samples, delay: DFN3_DELAY, thresholds }, [samples.buffer]);
        } else if (msg.type === 'done') { timing.push({ seconds: +(msg.samples.length / DFN3_RATE).toFixed(1), readyMs: Math.round(job.readyAt - t0), createMs: Math.round(msg.createMs), runMs: Math.round(msg.runMs) }); resolve(msg.samples); }
        else if (msg.type === 'error') reject(new Error(`DFN3 segment ${job.id}: ${msg.message}`));
      });
      w.post({ type: 'init', module, model });
    })));
    const out = new Float32Array(n);
    jobs.forEach((job, i) => {
      const y = results[i];
      for (let t = job.s; t < job.we; t++) {
        const v = y[t - job.ws];
        if (job.id > 0 && t < job.s + DFN3_FADE) { const a = (t - job.s) / DFN3_FADE; out[t] = out[t] * (1 - a) + v * a; }
        else out[t] = v;
      }
    });
    return out;
  } finally {
    workers.forEach(w => w.end());
  }
}

function makeDfn3Denoiser({ df, model }, { thresholds = DFN3_THRESHOLDS, precomputed = null } = {}) {
  let call = 0;
  const denoise = (channel, sourceRate, preset, requestedStrength) => {
    const ready = precomputed?.[call++];
    if (ready && ready.length === channel.length) {
      lastModelDelay = DFN3_DELAY;
      return wetMix(channel, ready, preset, requestedStrength);
    }
    const input = sourceRate === DFN3_RATE ? channel : resample(channel, sourceRate, DFN3_RATE);
    const state = df.df_create(model, 100);
    if (thresholds) {
      if (typeof df.df_set_thresholds !== 'function') throw new Error('DeepFilterNet3 runtime is outdated (no df_set_thresholds); reload the page.');
      df.df_set_thresholds(state, ...thresholds);
    }
    const hop = df.df_get_frame_length(state);
    // Pad by the model latency so the aligned output still covers the final samples.
    const total = Math.ceil((input.length + DFN3_DELAY) / hop) * hop;
    const padded = new Float32Array(total);
    padded.set(input);
    const out = new Float32Array(total);
    for (let start = 0; start < total; start += hop) {
      out.set(df.df_process_frame(state, padded.subarray(start, start + hop)), start);
    }
    lastModelDelay = DFN3_DELAY;
    const aligned = out.subarray(DFN3_DELAY, DFN3_DELAY + input.length);
    const atSourceRate = sourceRate === DFN3_RATE ? aligned : resample(aligned, DFN3_RATE, sourceRate).subarray(0, channel.length);
    return wetMix(channel, atSourceRate, preset, requestedStrength);
  };
  denoise.engineName = DFN3_ENGINE;
  return denoise;
}

async function processMessage(data) {
  let stage = 'validation';
  const meta = metadata(data);
  try {
    const input = asChannels(data);
    stage = 'model-load';
    send({ type: 'stage', stage, meta });
    const useDfn3 = data.controls?.engine === 'dfn3';
    const dfn3 = useDfn3 ? await getDfn3() : null;
    const thresholds = Array.isArray(data.controls?.dfn3Thresholds) ? data.controls.dfn3Thresholds.map(Number) : DFN3_THRESHOLDS;
    let precomputed = null, dfn3Workers = 1;
    const dfn3Timing = [];
    let parallelStart = null;
    if (useDfn3) {
      // Same input normalization that DSP.process applies before the denoiser.
      const prepared = DSP.prepareDenoiseInput(input, data.controls || {});
      const at48 = prepared.channels.map(c => (input.sampleRate === DFN3_RATE ? c : resample(c, input.sampleRate, DFN3_RATE)));
      dfn3Workers = dfn3WorkerCount(at48[0].length, Number(data.controls?.dfn3Workers));
      if (dfn3Workers > 1 && at48.every(c => c.every(Number.isFinite))) {
        stage = 'denoise';
        send({ type: 'stage', stage, meta });
        parallelStart = performance.now();
        precomputed = [];
        for (let c = 0; c < at48.length; c++) {
          const warm = Number.isFinite(Number(data.controls?.dfn3WarmSeconds)) ? Math.round(Number(data.controls.dfn3WarmSeconds) * DFN3_RATE) : DFN3_WARM;
          const y = await dfn3Parallel(dfn3, at48[c], dfn3Workers, thresholds, warm, dfn3Timing);
          precomputed.push(input.sampleRate === DFN3_RATE ? y : resample(y, DFN3_RATE, input.sampleRate).subarray(0, prepared.channels[c].length));
        }
      }
    }
    const denoiser = useDfn3
      ? makeDfn3Denoiser(dfn3, { thresholds, precomputed })
      : makeDenoiser(await getModel(), { identityMask: data.controls?.identityMask === true });
    const result = DSP.process(input, {
      preset: data.preset,
      ...(data.controls || {}),
      denoiser,
      onStage(nextStage) {
        if (nextStage === stage) return; // the parallel DFN3 pass already announced 'denoise'
        stage = nextStage;
        send({ type: 'stage', stage, meta });
      }
    });
    // DSP.process only times its own stages; count the parallel model pass that ran before it.
    if (parallelStart !== null) result.processingMs = performance.now() - parallelStart;
    const outputBuffers = result.channels.map(channel => channel.buffer);
    send({ type: 'success', result: { ...result, denoiseDelaySamples: lastModelDelay, dfn3Workers: useDfn3 ? dfn3Workers : undefined, dfn3Timing: dfn3Timing.length ? dfn3Timing : undefined, channels: outputBuffers }, meta }, outputBuffers);
  } catch (error) {
    send({
      type: 'failure',
      error: {
        name: error?.name || 'Error',
        message: error?.message || String(error),
        stack: error?.stack || '',
        stage,
        meta
      }
    });
  }
}

if (isBrowserWorker) self.onmessage = event => { void processMessage(event.data); };
else nodePort.on('message', data => { void processMessage(data); });
