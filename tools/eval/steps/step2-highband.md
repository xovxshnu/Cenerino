# Step 2 — high-band handling hypothesis

Question: does the app restore/copy original audio above 8 kHz after denoising? The host harness runs the actual worker and measures noise-only residual energy by band. Maximum is 100% wet, so its output has no direct dry component.

## Measured mean band reduction

Averages across 18 synthetic mixes (six noise families × three SNR levels). Positive values mean less noise energy after the full pipeline; negative values mean more energy.

| Preset | 8–16 kHz before retune | 8–16 kHz after retune | 16–24 kHz before retune | 16–24 kHz after retune |
|---|---:|---:|---:|---:|
| Natural | -1.00 dB | 6.18 dB | -0.96 dB | 6.22 dB |
| Studio | 5.62 dB | 9.64 dB | 5.68 dB | 9.71 dB |
| Maximum | 46.36 dB | 46.36 dB | 79.17 dB | 79.17 dB |

The current worker does not copy the dry high band back into Maximum. The measured high-band reduction is already large, and raises from Natural/Studio came from the wet-strength retune. H2's proposed dry high-band restoration bug is not present in the tested path. Adding another high-band attenuator would duplicate processing without evidence it addresses the remaining horns/birds noise, which is concentrated in other bands and/or nonstationary behavior.

## Decision

No high-band DSP change was made. This is a measured rejection of H2 as the cause, not a claim that noise is gone. Remaining noise is consistent with the model-capacity results in `baseline/diagnosis.md`: at 0 dB SNR, direct GTCRN leaves 9.49 dB reduction for babble, 13.88 dB for street-like noise, and 19.53 dB for wind. These nonstationary residuals are the next target.

Commands: `CENERINO_EVAL_PYTHON=/tmp/cenerino-eval-venv/bin/python npm run eval`; metrics are in ignored `tools/eval/results/metrics.csv`, with baseline in `tools/eval/baseline/metrics.csv`. Host-only; no phone measurement.
