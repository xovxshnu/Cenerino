# Step 1 — measured preset wet retune

> **Corrected-metric note (2026-12-12):** the SI-SDR values below used an unfiltered reference and were dominated by the product's 65 Hz high-pass phase shift. On the corrected matched-high-pass metric, clean SI-SDR is 18.31→17.58 dB (Natural) and 15.32→15.18 dB (Studio), not 5.52→5.46 and 5.20→5.17. The retune remains a noise/quality trade-off, not a free improvement. See `step4-aligned-acceptance.md`.

This is a host-only test of the actual worker and bundled GTCRN WASM. It used one LibriSpeech clean utterance, 18 deterministic synthetic mixtures (fan/hum, babble, keyboard, wind, birds, street at 0/5/10 dB SNR), and all three presets. Noise reduction is the harness's average noise-only energy reduction relative to the corresponding input. No user recordings were present.

## Wet-strength grid

The 456-run wet grid held the model, clarity and loudness settings fixed while varying only the dry/model wet fraction. Across noisy cases, increasing wet strength monotonically improved average noise-only reduction. At the grid maximum, mean noisy SI-SDR was 4.47 dB versus 1.30 dB at zero wet; clean SI-SDR changed only from 5.59 to 5.40 dB. This supports raising Natural and Studio wet strength. Maximum was already at 100% wet and therefore could not be improved by this parameter.

| Preset | Old wet | New wet | Mean reduction before | Mean reduction after | Fan/hum before → after | Nonstationary before → after |
|---|---:|---:|---:|---:|---:|---:|
| Natural | 62% | 84% | 0.42 dB | 6.05 dB | 1.70 → 8.51 dB | 0.17 → 5.56 dB |
| Studio | 84% | 90% | 5.51 dB | 8.13 dB | 8.02 → 11.49 dB | 5.01 → 7.46 dB |
| Maximum | 100% | 100% | 15.27 dB | 15.27 dB | 22.30 → 22.30 dB | 13.86 → 13.86 dB |

## Clean speech guardrail

| Preset | SI-SDR before → after | PESQ WB before → after | STOI before → after |
|---|---:|---:|---:|
| Natural | 5.52 → 5.46 dB | 4.513 → 4.260 | 0.9911 → 0.9845 |
| Studio | 5.20 → 5.17 dB | 4.259 → 4.115 | 0.9811 → 0.9786 |
| Maximum | 4.95 → 4.95 dB | 3.663 → 3.663 | 0.9709 → 0.9709 |

The retune improves Natural and Studio noise reduction, but clean SI-SDR is far below the requested 25 dB guardrail and PESQ changes downward. The acceptance target is not met. These results are not a claim of perceptual quality and synthetic noise is not a substitute for the user's car/bird recordings.

## Changes and verification

- App defaults changed to Natural 84%, Studio 90%, Maximum 100%; the ordering remains gentler-to-stronger.
- Evaluation defaults and preset tests updated to match the app.
- Full worker pipeline generated 57 output WAVs for 19 clips × 3 presets. Detailed metrics and WAVs are under ignored `tools/eval/results/`.
- `npm test`: 41/41 passed (37 existing plus 4 evaluation tests).

Maximum remains 22.30 dB on stationary fan/hum and 13.86 dB on the average of the five nonstationary noise families, so it misses the requested additional +25 dB / +15 dB improvements over its current baseline. Step 1 does not fix that gap; the next work must target residual high bands and post-filter/model capacity, each measured against this baseline.
