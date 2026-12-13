# Step 9: DFN3 speech damage at moderate SNR (libDF stage switching)

Date: 2026-12-13.

## Symptom

With the Outdoor engine, speech SI-SDR at 10 dB input SNR was lower than at 0 dB for fan, babble,
wind and birds. GTCRN did not show this.

## Diagnosis

- Bypassing every stage after the denoiser did not help, so the cause is the DFN3 output itself.
- An SNR sweep of the denoiser alone (fan/hum, SI-SDR): input 12.5 → 5.5 at 10 dB, 17.5 → 1.9 at
  15 dB, 22.5 → 8.5 at 20 dB. The output was worse than the input, and it also depended on the input level.
- Cause: libDF (`tract.rs`) picks a path for each 10 ms frame from its local-SNR estimate. Below
  -10 dB it applies a zero mask, between 20 and 30 dB ERB gains only, above 30 dB nothing, otherwise
  ERB gains plus the deep filter. The deep-filtered low band (about 0-4.8 kHz) is built from a
  different frame alignment than the gain-only path. When speech frames hover around 20-30 dB local
  SNR, the low band jumps back and forth in time.

## Fix

The `wasm` build gets one additive binding, `df_set_thresholds`, appended to
`libDF/src/wasm.rs` in `.github/workflows/dfn3-wasm.yml`. The worker sets the thresholds to
`[-10, 100, 100]`, so every speech frame takes the ERB plus deep-filter path. Frames that are only
noise keep the zero mask. A `dfn3Thresholds` control can override the values for experiments.

## Results (Maximum, full chain, realistic birds from step 8)

| | before | after |
|---|---:|---:|
| Mean SI-SDR, 18 noisy cases | 8.22 | **11.44** |
| Mean NR, 18 noisy cases | 25.93 | **26.44** |
| Clean SI-SDR | 33.59 | **39.83** |
| Stationary NR, target 28 | 27.24 | **28.74, pass** |
| Non-stationary NR, target 18 | 19.72 | **25.98** |
| wind 10 dB, NR / SI-SDR | 20.8 / 4.11 | 24.1 / 15.12 |
| birds 10 dB, NR / SI-SDR | 36.0 / 4.74 | 38.0 / 13.63 |
| fan/hum 10 dB, NR / SI-SDR | 17.4 / 4.98 | 21.8 / 12.31 |

The other setting tried, `[-100, 100, 100]`, drops the zero mask too. It gave mean NR 22.45 and
SI-SDR 11.20, so it was rejected.

Speed: the deep-filter decoder now runs on every frame. A 17.6 s clip denoised on the laptop in
3.1 s before and 3.4 s after, about +7%.

A test checks that SI-SDR stays above 15 dB at 15 dB input SNR (it was about 2 dB before the fix).
