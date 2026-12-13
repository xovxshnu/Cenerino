#!/usr/bin/env node
'use strict';

// Builds the website's "Hear the Difference" sample:
// LibriSpeech speech (CC BY 4.0) + simulated wind gusts and traffic rumble,
// enhanced by the real worker pipeline (Maximum preset, Outdoor/DFN3 engine).
// Writes assets/demo/{before,after}.mp3 and assets/demo/demo.json (waveform peaks + facts).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const Eval = require('./eval/run.js');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'assets/demo');
const speechFile = path.join(root, 'tests/eval/librispeech-dev-clean-1272-128104-0000.wav');
const SNR_DB = 3;
const LEAD_S = 1.2, TAIL_S = 1.0, BARS = 96;

function rms(x, from = 0, to = x.length) { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, to - from)); }
function seeded(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2147483648 - 1; }; }

function buildMix() {
  const { sampleRate: sr, channels } = Eval.decodeWav(speechFile);
  const speech = channels[0];
  const lead = Math.round(LEAD_S * sr), tail = Math.round(TAIL_S * sr), n = lead + speech.length + tail;
  const clean = new Float32Array(n); clean.set(speech, lead);
  // Wind gusts from the eval generator, plus a slow traffic rumble (heavily low-passed noise).
  const wind = Eval.noiseSignal('wind', n, sr, 21);
  const rand = seeded(77); let lp1 = 0, lp2 = 0;
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lp1 = 0.997 * lp1 + 0.003 * rand(); lp2 = 0.995 * lp2 + 0.005 * lp1;
    const swell = 0.6 + 0.4 * Math.sin(2 * Math.PI * 0.12 * i / sr);
    noise[i] = wind[i] + 6 * swell * lp2;
  }
  const speechRms = rms(clean, lead, lead + speech.length);
  const gain = speechRms / (rms(noise) * Math.pow(10, SNR_DB / 20));
  const mix = new Float32Array(n);
  for (let i = 0; i < n; i++) mix[i] = clean[i] + gain * noise[i];
  let peak = 0; for (const v of mix) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.89) for (let i = 0; i < n; i++) mix[i] *= 0.89 / peak;
  return { sr, mix, lead, speechLength: speech.length };
}

function enhance(mix, sr) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(root, 'audio-worker.mjs'));
    worker.on('message', m => {
      if (m.type === 'stage') return;
      worker.terminate();
      m.type === 'success' ? resolve(m.result) : reject(new Error(m.error?.message || 'worker failed'));
    });
    worker.on('error', reject);
    const copy = mix.slice();
    worker.postMessage({ sampleRate: sr, channels: [copy.buffer], preset: 'maximum', controls: { engine: 'dfn3', noiseReduction: 100, voiceClarity: 60, targetLufs: -16 } }, [copy.buffer]);
  });
}

function peaks(x) {
  const out = [], step = Math.floor(x.length / BARS);
  for (let b = 0; b < BARS; b++) { let m = 0; for (let i = b * step; i < (b + 1) * step; i++) m = Math.max(m, Math.abs(x[i])); out.push(m); }
  return out;
}

function toMp3(channels, sr, file) {
  const tmp = path.join(os.tmpdir(), `cenerino-demo-${process.pid}-${path.basename(file)}.wav`);
  fs.writeFileSync(tmp, Eval.encodeWav(channels, sr));
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', tmp, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '128k', '-map_metadata', '-1', file]);
  fs.rmSync(tmp, { force: true });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
}

(async () => {
  const { sr, mix, lead } = buildMix();
  // Loudness-match the original to the enhanced output so the comparison is fair (louder sounds "better").
  const result = await enhance(mix, sr);
  const after = new Float32Array(result.channels[0]);
  const speechSpan = [lead, lead + Math.round(4 * sr)];
  const match = rms(after, ...speechSpan) / rms(mix, ...speechSpan);
  let before = Float32Array.from(mix, v => v * match);
  let peak = 0; for (const v of before) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.97) before = Float32Array.from(before, v => v * 0.97 / peak);
  const noiseBefore = 20 * Math.log10(rms(before, 0, lead - Math.round(0.1 * sr)));
  const noiseAfter = 20 * Math.log10(rms(after, 0, lead - Math.round(0.1 * sr)));
  fs.mkdirSync(outDir, { recursive: true });
  toMp3([before], sr, path.join(outDir, 'before.mp3'));
  toMp3([after], sr, path.join(outDir, 'after.mp3'));
  const pb = peaks(before), pa = peaks(after), top = Math.max(...pb, ...pa);
  const meta = {
    source: 'LibriSpeech dev-clean 1272-128104-0000 (CC BY 4.0) + simulated wind gusts and traffic rumble',
    snrDb: SNR_DB, preset: 'maximum', engine: result.engine, lowCut: result.lowCut,
    durationSeconds: +(mix.length / sr).toFixed(2),
    leadInNoiseDbfs: { before: +noiseBefore.toFixed(1), after: +noiseAfter.toFixed(1) },
    loudnessMatched: true,
    peaks: { before: pb.map(v => +(v / top).toFixed(3)), after: pa.map(v => +(v / top).toFixed(3)) }
  };
  fs.writeFileSync(path.join(outDir, 'demo.json'), JSON.stringify(meta) + '\n');
  console.log(JSON.stringify({ ...meta, peaks: undefined }, null, 2));
})().catch(e => { console.error(e); process.exitCode = 1; });
