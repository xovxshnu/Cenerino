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
  return (channel, sourceRate, preset, requestedStrength) => {
    const modelRate = sourceRate >= 44100 ? 48000 : 16000;
    const modelInput = modelRate === sourceRate ? channel : resample(channel, sourceRate, modelRate);
    const delay = measureModelDelay(model, modelRate);
    lastModelDelay = delay;
    // Pad with the model latency so the aligned output still covers the final
    // samples instead of zeroing the last `delay` samples of the recording.
    const paddedInput = new Float32Array(modelInput.length + delay);
    paddedInput.set(modelInput);
    let aligned;
    if (identityMask) {
      // The shipped WASM exposes no mask override. Emulate mask=1 by delaying the
      // input by the measured model latency and then applying the same alignment
      // step the real model output uses. This exercises the resampler, delay and
      // dry/wet path without changing the compiled artifact.
      const cleaned = new Float32Array(paddedInput.length);
      cleaned.set(paddedInput.subarray(0, Math.max(0, paddedInput.length - delay)), delay);
      aligned = alignDenoised(cleaned, delay).subarray(0, modelInput.length);
    } else {
      const processor = new GtcrnProcessor(model, { sampleRate: modelRate });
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
        processor.destroy();
      }
    }
    const atSourceRate = modelRate === sourceRate ? aligned : resample(aligned, modelRate, sourceRate).subarray(0, channel.length);
    const presetStrength = { natural: 0.62, studio: 0.84, maximum: 1 }[preset] ?? 0.84;
    const wet = Number.isFinite(requestedStrength) ? Math.max(0, Math.min(1, requestedStrength / 100)) : presetStrength;
    const mixed = new Float32Array(channel.length);
    for (let i = 0; i < mixed.length; i++) mixed[i] = channel[i] * (1 - wet) + atSourceRate[i] * wet;
    return mixed;
  };
}

async function processMessage(data) {
  let stage = 'validation';
  const meta = metadata(data);
  try {
    const input = asChannels(data);
    stage = 'model-load';
    send({ type: 'stage', stage, meta });
    const model = await getModel();
    const result = DSP.process(input, {
      preset: data.preset,
      ...(data.controls || {}),
      denoiser: makeDenoiser(model, { identityMask: data.controls?.identityMask === true }),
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
