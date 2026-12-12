# Step 3 — second denoising pass experiment

> **Corrected-metric note (2026-12-12):** re-scored with aligned SI-SDR, the second pass improves noise reduction (stationary 22.49→27.48 dB, non-stationary 14.95→18.28 dB) but collapses clean SI-SDR from 20.76 to 6.25 dB. The rejection stands, but the reason is speech damage rather than a non-stationary noise regression. See `step4-aligned-acceptance.md`.

I tested the existing local spectral denoiser as a second pass after the full GTCRN Maximum app pipeline. It was applied to the already enhanced output and followed by the same high-pass, compression, loudness normalization and limiter. This was a host-only experiment on the same 19 fixed clips. No product DSP was changed.

## Noise-only reduction by family

| Noise family | GTCRN Maximum | GTCRN + spectral second pass |
|---|---:|---:|
| Fan/hum | 22.30 dB | 22.93 dB |
| Babble | 3.80 dB | 0.86 dB |
| Keyboard | 19.37 dB | 19.72 dB |
| Wind | 18.73 dB | 20.79 dB |
| Birds | 23.61 dB | 22.30 dB |
| Street | 3.81 dB | 1.66 dB |

The average across nonstationary noise families fell from 13.86 dB to 13.07 dB. The small fan/hum and wind gains did not offset regressions on babble, birds and street noise.

## Clean speech and intelligibility metrics

| Metric | GTCRN Maximum | Second pass |
|---|---:|---:|
| Clean SI-SDR | 4.95 dB | -2.73 dB |
| Clean PESQ-WB | 3.663 | 2.685 |
| Clean STOI | 0.9709 | 0.9303 |

At 0 dB SNR, PESQ/STOI also fell for fan/hum (1.641 / 0.895), babble (1.160 / 0.795), and birds (1.382 / 0.850). This second pass is rejected and must not be added to the app.

Candidate WAVs and metrics were written only under `/tmp/cenerino-deepfilter/gtcrn-spectral2/`. The full current output remains in ignored `tools/eval/results/`. The 37 original plus 4 evaluation tests still pass from the most recent `npm test` run (41/41); no source code changed in this experiment.
