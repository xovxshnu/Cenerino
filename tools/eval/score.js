#!/usr/bin/env node
'use strict';

// Score an existing before/after WAV directory with the corrected aligned SI-SDR.
// Useful for re-scoring the committed baseline and prior step experiments without
// re-running the model.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const Eval = require('./run.js');
const DSP = require('../../audio-processing.js');

const root = path.resolve(__dirname, '../..');
const fixtures = path.join(root, 'tests/eval');
const cleanFile = path.join(fixtures, 'librispeech-dev-clean-1272-128104-0000.wav');
const presets = ['natural', 'studio', 'maximum'];
const sampleRate = 48000;

function parseName(file) {
  const base = path.basename(file);
  if (base.endsWith('-before.wav')) return { case: base.slice(0, -'-before.wav'.length), kind: 'before' };
  if (!base.endsWith('-after.wav')) return null;
  const stem = base.slice(0, -'-after.wav'.length);
  for (const preset of presets) if (stem.endsWith(`-${preset}`)) return { case: stem.slice(0, -(preset.length + 1)), preset };
  return null;
}

function caseInfo(id, beforePath) {
  if (id === 'clean-speech') {
    const decoded = Eval.decodeWav(cleanFile);
    const clean = decoded.channels[0];
    return { kind: 'clean', snrDb: null, hasReference: true, clean, noiseOnly: new Uint8Array(clean.length), active: new Uint8Array(clean.length).fill(1), rate: decoded.sampleRate };
  }
  const m = id.match(/^(fan-hum|babble|keyboard|wind|birds|street)-(0|5|10)db$/);
  if (m) {
    const decoded = Eval.decodeWav(cleanFile);
    const clean = decoded.channels[0];
    const c = Eval.makeCase(clean, m[1], Number(m[2]));
    return { kind: m[1], snrDb: Number(m[2]), hasReference: true, clean, noiseOnly: c.noiseOnly, active: c.active, rate: decoded.sampleRate, mix: c.mix };
  }
  const audio = Eval.decodeWav(beforePath);
  const mono = audio.channels.length === 1 ? audio.channels[0] : Float32Array.from({ length: audio.channels[0].length }, (_, i) => audio.channels.reduce((s, ch) => s + ch[i], 0) / audio.channels.length);
  const analysis = DSP.speechAnalysis(mono, audio.sampleRate);
  const noiseOnly = new Uint8Array(mono.length);
  for (let i = 0; i < mono.length; i++) noiseOnly[i] = analysis.active[i] ? 0 : 1;
  return { kind: id.startsWith('real-') ? 'real' : 'external', snrDb: null, hasReference: false, clean: null, noiseOnly, active: analysis.active, rate: audio.sampleRate, mix: mono, vad: { method: 'energy VAD (20 ms frames, 10 ms hop, noise-floor-relative threshold, 180 ms hangover)', activeRatio: analysis.activeRatio, noiseFloorDb: analysis.noiseFloorDb, thresholdDb: analysis.thresholdDb, speechLevelDb: analysis.speechLevelDb } };
}

function main() {
  const dir = path.resolve(process.argv[2] || path.join(__dirname, 'results'));
  const outDir = path.resolve(process.argv[3] || dir);
  if (!fs.existsSync(cleanFile)) throw new Error(`Missing licensed speech fixture: ${cleanFile}`);
  fs.mkdirSync(outDir, { recursive: true });
  const files = fs.readdirSync(dir);
  const befores = new Map();
  const afters = [];
  for (const file of files) {
    const parsed = parseName(file);
    if (!parsed) continue;
    if (parsed.kind === 'before') befores.set(parsed.case, path.join(dir, file));
    else afters.push({ ...parsed, file: path.join(dir, file) });
  }
  afters.sort((a, b) => a.case.localeCompare(b.case) || presets.indexOf(a.preset) - presets.indexOf(b.preset));
  const rows = [];
  for (const after of afters) {
    const beforePath = befores.get(after.case);
    if (!beforePath) continue;
    const info = caseInfo(after.case, beforePath);
    const input = Eval.decodeWav(beforePath);
    const x = input.channels.length === 1 ? input.channels[0] : Float32Array.from({ length: input.channels[0].length }, (_, i) => input.channels.reduce((s, ch) => s + ch[i], 0) / input.channels.length);
    const enhanced = Eval.decodeWav(after.file);
    const y = enhanced.channels.length === 1 ? enhanced.channels[0] : Float32Array.from({ length: enhanced.channels[0].length }, (_, i) => enhanced.channels.reduce((s, ch) => s + ch[i], 0) / enhanced.channels.length);
    const rate = info.rate;
    const refClean = info.clean ? DSP.highpass(info.clean, rate, 65) : null;
    const aligned = info.hasReference ? Eval.alignedSiSdr(refClean, y, null, rate) : null;
    const alignedSpeech = info.hasReference ? Eval.alignedSiSdr(refClean, y, info.active, rate) : null;
    const noise = Eval.noiseStats(x, y, info.noiseOnly, rate);
    const spectral = Eval.bandEnergies(y, rate, info.noiseOnly);
    const bandIn = Eval.bandEnergies(x, rate, info.noiseOnly);
    rows.push({
      case: after.case, kind: info.kind, snrDb: info.snrDb, preset: after.preset, noise,
      siSdr: aligned?.siSdr ?? null, siSdrLagSamples: aligned?.lag ?? null, siSdrLagMs: aligned?.lagMs ?? null,
      siSdrCorrelation: aligned?.correlation ?? null, siSdrSpeech: alignedSpeech?.siSdr ?? null,
      siSdrUnfiltered: info.hasReference ? Eval.siSdr(info.clean, y) : null,
      bands: spectral.bands,
      bandReduction: bandIn.bands.map((v, i) => v === null || spectral.bands[i] === null ? null : v - spectral.bands[i]),
      flatnessVariance: spectral.flatnessVariance,
      pesq: null, stoi: null, werBefore: null, werAfter: null,
      dnsmosSigBefore: null, dnsmosBakBefore: null, dnsmosOvrBefore: null,
      dnsmosSig: null, dnsmosBak: null, dnsmosOvr: null,
      vad: info.vad ?? null
    });
  }
  let qualityNote = 'PESQ/STOI unavailable';
  const python = process.env.CENERINO_EVAL_PYTHON || '/tmp/cenerino-eval-venv/bin/python';
  if (fs.existsSync(python)) {
    const quality = spawnSync(python, [path.join(__dirname, 'quality_metrics.py'), dir], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (quality.status === 0) {
      try {
        const values = JSON.parse(quality.stdout);
        for (const row of rows) { const result = values[`${row.case}|${row.preset}`]; if (result) Object.assign(row, result); }
        qualityNote = 'PESQ wideband/STOI computed locally';
      } catch (error) { qualityNote = `PESQ/STOI output invalid: ${error.message}`; }
    } else qualityNote = (quality.stderr || quality.error?.message || `Python evaluator exited ${quality.status}`).trim();
  }
  const header = 'case,preset,noise,snr_db,noise_reduction_db,si_sdr_db,si_sdr_lag_samples,si_sdr_lag_ms,si_sdr_speech_db,si_sdr_unfiltered_db,band_residual_dbfs_0_300|300_1k|1_4k|4_8k|8_16k|16_24k,band_reduction_db_0_300|300_1k|1_4k|4_8k|8_16k|16_24k,mean_noise_frame_gain_db,min_noise_frame_gain_db,flatness_variance,input_gain_db,output_gain_db,expander_mean_noise_gain_db,expander_min_noise_gain_db,pesq,stoi,whisper_wer_before,whisper_wer_after,whisper_wer_relative_pct,dnsmos_sig_before,dnsmos_bak_before,dnsmos_ovr_before,dnsmos_sig_after,dnsmos_bak_after,dnsmos_ovr_after';
  fs.writeFileSync(path.join(outDir, 'metrics.csv'), `${header}\n${rows.map(Eval.statsTableRow).join('\n')}\n`);
  const meta = {
    createdAt: new Date().toISOString(),
    sourceDirectory: dir,
    scoredRows: rows.length,
    presets,
    qualityMetrics: qualityNote,
    notes: [
      'Aligned SI-SDR searches ±100 ms for the best lag before scoring.',
      'Clean SI-SDR uses the clean reference passed through the same 65 Hz high-pass as the product.',
      'Positive lag means the estimate is late relative to the reference.'
    ]
  };
  fs.writeFileSync(path.join(outDir, 'score.json'), JSON.stringify(meta, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'REPORT.md'), `# Re-scored enhancement results\n\n- Source: \`${dir}\`\n- Rows: ${rows.length}\n- ${qualityNote}.\n\n## Noise and alignment\n\n${Eval.markdownTable(rows)}\n\n## Perceptual quality\n\n${Eval.qualityTable(rows)}\n`);
  console.log(`Scored ${rows.length} rows from ${dir} -> ${outDir}`);
  console.log(qualityNote);
}

main();
