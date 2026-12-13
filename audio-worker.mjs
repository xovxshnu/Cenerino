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
      df.initSync(wasm);
      return { df, model };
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

function makeDfn3Denoiser({ df, model }, { thresholds = DFN3_THRESHOLDS } = {}) {
  const denoise = (channel, sourceRate, preset, requestedStrength) => {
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
    const denoiser = useDfn3
      ? makeDfn3Denoiser(await getDfn3(), { thresholds: Array.isArray(data.controls?.dfn3Thresholds) ? data.controls.dfn3Thresholds.map(Number) : DFN3_THRESHOLDS })
      : makeDenoiser(await getModel(), { identityMask: data.controls?.identityMask === true });
    const result = DSP.process(input, {
      preset: data.preset,
      ...(data.controls || {}),
      denoiser,
      onStage(nextStage) {
        stage = nextStage;
        send({ type: 'stage', stage, meta });
      }
    });
    const outputBuffers = result.channels.map(channel => channel.buffer);
    send({ type: 'success', result: { ...result, denoiseDelaySamples: lastModelDelay, channels: outputBuffers }, meta }, outputBuffers);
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
