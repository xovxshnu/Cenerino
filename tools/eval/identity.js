#!/usr/bin/env node
'use strict';

// Identity / alignment probe for the eval path. The shipped GTCRN WASM has no
// public mask override, so mask=1 is emulated by delaying the input by the
// measured model latency and then running the same alignment step. Dynamics are
// bypassed; the 65 Hz high-pass stays in the path and is also applied to the
// reference so it cannot masquerade as misalignment.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const Eval = require('./run.js');
const DSP = require('../../audio-processing.js');

const root = path.resolve(__dirname, '../..');
const cleanFile = path.join(root, 'tests/eval/librispeech-dev-clean-1272-128104-0000.wav');
const outputFile = path.join(__dirname, 'identity.json');

function resampleFile(input, rate, output) {
  const run = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', input, '-ar', String(rate), '-ac', '1', '-c:a', 'pcm_s16le', output], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`ffmpeg resample failed: ${run.stderr || run.error?.message}`);
}

async function runIdentity(label, samples, rate) {
  const controls = {
    noiseReduction: 100,
    voiceClarity: 50,
    targetLufs: -16,
    identityMask: true,
    bypass: { compression: true, loudness: true, limiter: true, expander: true }
  };
  const worker = new (require('node:worker_threads').Worker)(path.join(root, 'audio-worker.mjs'));
  let result;
  try {
    result = await Eval.runOne(worker, samples, 'maximum', rate, controls);
  } finally {
    await worker.terminate();
  }
  const y = new Float32Array(result.channels[0]);
  const reference = DSP.highpass(samples, rate, 65);
  const aligned = Eval.alignedSiSdr(reference, y, null, rate);
  const unfiltered = Eval.alignedSiSdr(samples, y, null, rate);
  const out = {
    label,
    sampleRate: rate,
    modelDelaySamples: result.denoiseDelaySamples,
    alignedSiSdrDb: aligned.siSdr,
    lagSamples: aligned.lag,
    lagMs: aligned.lagMs,
    correlation: aligned.correlation,
    unfilteredSiSdrDb: unfiltered.siSdr,
    unfilteredLagSamples: unfiltered.lag,
    inputGainDb: result.inputNormalization?.gainDb,
    appliedGainDb: result.appliedGainDb,
    engine: result.engine
  };
  console.log(`${label}: aligned ${out.alignedSiSdrDb?.toFixed(2)} dB at lag ${out.lagSamples} (${out.lagMs.toFixed(3)} ms), raw-reference ${out.unfilteredSiSdrDb?.toFixed(2)} dB, model delay ${out.modelDelaySamples}`);
  return out;
}

async function main() {
  const decoded = Eval.decodeWav(cleanFile);
  const clean = decoded.channels[0];
  const rows = [];
  rows.push(await runIdentity('48 kHz identity mask=1', clean, 48000));

  const rate = 44100;
  const tmp = path.join(os.tmpdir(), `cenerino-identity-${process.pid}-44100.wav`);
  try {
    resampleFile(cleanFile, rate, tmp);
    const r = Eval.decodeWav(tmp);
    rows.push(await runIdentity('44.1 kHz identity mask=1', r.channels[0], rate));
  } finally {
    fs.rmSync(tmp, { force: true });
  }

  const report = {
    createdAt: new Date().toISOString(),
    note: 'mask=1 is emulated because the compiled GTCRN WASM exposes no mask override; the path under test is resample -> measured delay -> align -> wet mix. Dynamics are bypassed; the 65 Hz high-pass is matched on the reference.',
    rows,
    pass: rows.every(r => Number.isFinite(r.alignedSiSdrDb) && r.alignedSiSdrDb >= 40)
  };
  fs.writeFileSync(outputFile, JSON.stringify(report, null, 2) + '\n');
  console.log(`Identity pass: ${report.pass}`);
  if (!report.pass) process.exitCode = 1;
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
