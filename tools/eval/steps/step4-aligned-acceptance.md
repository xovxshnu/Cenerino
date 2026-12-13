# Step 4 — aligned metric, level normalization, VAD expander, acceptance

Host-only evaluation on the fixed LibriSpeech excerpt plus 18 deterministic synthetic mixes (six noise families at 0/5/10 dB SNR). No phone test, no real recordings.

## 1. Identity / alignment probe

`tools/eval/identity.js` forces `mask=1` through the debug hook compiled into `vendor/gtcrn/gtcrn.wasm` (`_gtcrn_set_mask_override`). The hook copies the model's input spectrum to its output spectrum inside `gtcrn_process_model`, so the real wrapper, resampler, alignment and dry/wet path are exercised. Compression, loudness, limiter and expander are bypassed, and the reference is passed through the same 65 Hz high-pass so the product's linear pre-filter is not counted as distortion.

| Path | Aligned SI-SDR | Best lag | Raw-reference SI-SDR | Model delay |
|---|---:|---:|---:|---:|
| 16 kHz identity | **137.19 dB** | 0 samples / 0.000 ms | 5.93 dB | 256 samples |
| 48 kHz identity | **27.76 dB** | 0 samples / 0.000 ms | 5.90 dB | 890 samples |
| 44.1 kHz identity | **27.76 dB** | 0 samples / 0.000 ms | 5.90 dB | 890 samples |

The identity path passes: 16 kHz is transparent (no resampler), and all three rates align at lag 0 with correlation >= 0.999999. The 48/44.1 kHz residual is the model's internal 48->16->48 resampler, not misalignment; the earlier 147 dB figure came from a JS-side bypass that skipped the resampler entirely. The earlier low clean SI-SDR was not an alignment failure: the 65 Hz high-pass rotates low-frequency phase, and the old metric compared that filtered output to an unfiltered reference.

## 2. Corrected metric and re-scores

The harness now searches ±100 ms for the best lag before SI-SDR, reports the lag in samples and milliseconds, and scores clean SI-SDR against a reference passed through the same high-pass. Positive lag means the estimate is late.

| Run | Natural clean SI-SDR | Studio clean SI-SDR | Maximum clean SI-SDR |
|---|---:|---:|---:|
| Old metric (unfiltered reference) | 5.52 dB | 5.20 dB | 4.95 dB |
| Legacy wet 62/84/100, corrected | 18.31 dB | 15.32 dB | 13.81 dB |
| Retuned wet 84/90/100, corrected | 17.58 dB | 15.18 dB | 13.81 dB |
| Current pipeline (normalization + speech gain + expander), corrected | **22.30 dB** | **21.69 dB** | **20.76 dB** |

### Conclusions that change

- **The old absolute SI-SDR numbers were wrong by roughly 10–16 dB.** They measured the 65 Hz high-pass phase shift, not enhancement damage. Any earlier statement that clean speech was near 5 dB is superseded.
- **The wet retune is not quality-neutral.** It improves noise reduction (Natural 0.42→6.05 dB, Studio 5.51→8.13 dB mean) but corrected clean SI-SDR falls 18.31→17.58 dB for Natural and 15.32→15.18 dB for Studio, not the 0.06/0.03 dB previously reported. It remains a defensible noise/quality trade-off, but not a free one.
- **The second-pass spectral denoiser conclusion changes.** On the corrected metric it *improves* mean noise reduction (stationary 22.49→27.48 dB, non-stationary 14.95→18.28 dB), whereas the old metric showed non-stationary regression. It is still rejected because clean SI-SDR collapses 20.76→6.25 dB. The reason is speech damage, not lack of noise reduction.
- **DeepFilterNet3's clean advantage is much larger than reported.** Re-scored on the same corrected chain: clean SI-SDR 29.24 dB vs 20.76 dB for GTCRN Maximum; stationary NR 25.66 vs 22.82 dB; non-stationary NR 17.47 vs 15.43 dB. It still loses badly on bird noise (1.43 vs 25.44 dB), misses 28/18 dB, and cannot be adopted until it wins on real clips as required. The old “small SI-SDR improvement” (5.13 vs 4.95) was a metric artifact.
- **Step 2's high-band conclusion is unchanged.** That decision used band-energy reduction, not SI-SDR alignment. Maximum still shows very large 8–16 kHz and 16–24 kHz reduction (48.11/82.29 dB mean), so there is no missing dry high band to restore.

## 3. Input normalization and speech-level gain

Before the model, speech level is normalized toward −23 dBFS frame level with a ±18 dB clamp. On the clean fixture the applied input gain is −2.24 dB. After the model, gain is based on VAD-gated speech loudness rather than whole-signal loudness, then the −1 dBTP limiter runs. On the clean fixture the output speech gain is +8.46 dB.

For clean input (input speech-to-noise estimate ≥30 dB), compression and clarity shelf are bypassed and makeup gain is capped at the peak headroom. This prevents the limiter from modulating an already clean signal. The clean output lands at −17.75 LUFS and −1.00 dBTP instead of the −16 LUFS target; the 0.75 dB loudness sacrifice buys a transparent clean path.

## 4. Maximum-only VAD expander

`softExpander` uses the same energy VAD (20 ms frames, 10 ms hop, noise-floor-relative threshold, 180 ms hangover), ratio 2, max 12 dB reduction, 5 ms attack, 150 ms release. It is enabled by default for Maximum only and can be disabled with `expander: false` or `bypass.expander`.

- Mean gain in VAD-identified pauses during the full suite: about −11.9 dB; minimum −12 dB.
- On the clean fixture it is bypassed by clean mode, so clean SI-SDR is unchanged.
- On noisy speech it costs about 0.3–0.6 dB SI-SDR (for example fan/hum 10 dB: 13.5→13.1 dB; babble 10 dB: 11.0→10.7 dB).
- Net noise-only reduction gain is small because the conservative VAD leaves loud babble/street frames active: in a 0/10 dB sweep, stationary 22.07→22.54 dB and non-stationary 15.46→15.70 dB. Raising max reduction to 18 or 24 dB did not improve these figures because the limiting factor is VAD/threshold selection, not the expansion depth.

The expander therefore does what it was asked to do in true pauses without gating speech, but it cannot close the non-stationary gap.

## 5. Acceptance against the absolute targets

Targets are the Maximum-preset targets and are applied to every preset for comparison. `—` means not measurable.

| Preset | Stationary NR (≥28 dB) | Non-stationary NR (≥18 dB) | Clean SI-SDR (≥20 dB) | WER relative (≤+2%) | Result |
|---|---:|---:|---:|---:|---|
| Natural | 9.09 | 6.48 | 22.30 | 0.00% | FAIL |
| Studio | 12.20 | 8.72 | 21.69 | 0.00% | FAIL |
| Maximum | 22.82 | 15.43 | **20.76** | **0.00%** | FAIL |

Maximum passes the clean-SI-SDR and WER gates, and misses stationary by 5.18 dB and non-stationary by 2.57 dB. Per-family Maximum noise reduction: fan/hum 22.82, babble 6.16, keyboard 20.27, wind 20.15, birds 25.44, street 5.14 dB. The gap is concentrated in speech-like babble and street noise; the current GTCRN model preserves those as speech. Closing it requires a stronger model or a different post-filter, not more expander depth.

WER is measured but saturated: Whisper-small transcribes every before and after file at 0% WER, including 0 dB babble and street. The synthetic noise does not break the recognizer, so this gate cannot discriminate between presets. It is reported as a ceiling, not as evidence of robustness.

## 6. DNSMOS and Whisper installation

- Whisper: `Systran/faster-whisper-small.en` CTranslate2 model at `/tmp/cenerino-models/faster-whisper-small.en`, run with `faster-whisper` 1.2.1 on CPU int8. The harness resamples with SciPy and feeds arrays to avoid the PyAV 19 path incompatibility.
- DNSMOS: official P.835 `sig_bak_ovr.onnx` (SHA-256 `269fbebdb513aa23cddfbb593542ecc540284a91849ac50516870e1ac78f6edd`) at `/tmp/opencode/sig_bak_ovr.onnx`; 9.01 s windows, 1 s hop, 16 kHz, standard non-personalized polynomial calibration.
- Clean-fixture DNSMOS Maximum: SIG 3.692, BAK 4.217, OVRL 3.500. Noisy means rise from Natural OVRL 2.687 to Maximum 3.159, mostly through BAK (2.859→3.942), while PESQ mean falls slightly (1.991→1.963).

## 7. Real clips

`tests/eval/real/` still contains only `.gitkeep`. The harness now labels real-file noise-only regions with the same VAD and records its method, active ratio, noise floor, threshold and speech level in `run.json`, but no real recording has been evaluated. The DFN3 adoption rule is therefore not satisfied.

## Reproduction

```sh
CENERINO_EVAL_PYTHON=/tmp/cenerino-eval-venv/bin/python \
DNSMOS_MODEL=/tmp/opencode/sig_bak_ovr.onnx \
WHISPER_MODEL=/tmp/cenerino-models/faster-whisper-small.en \
node tools/eval/run.js

node tools/eval/identity.js
CENERINO_EVAL_PYTHON=/tmp/cenerino-eval-venv/bin/python node tools/eval/score.js <wav-dir> <out-dir>
```

Host-only. No remote audio processing.
