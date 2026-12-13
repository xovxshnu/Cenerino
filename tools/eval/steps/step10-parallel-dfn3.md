# Step 10: Phase 6, faster DeepFilterNet3 (native probe, then parallel WASM)

Date: 2026-12-13. Phone: OnePlus CPH2717 (MediaTek MT6897, 8 cores, Android 16), Chrome 159.

## Native probe (not shipped)

`native/dfn3` wraps upstream libDF (same pinned commit and runtime settings as the WASM build,
thresholds [-10, 100, 100]) with a JNI API and a bench binary. `.github/workflows/dfn3-android.yml`
builds it for arm64-v8a (run 49111187369).

| Engine on the phone | Model RTF (20 s clip) |
|---|---:|
| WASM in Chrome (step 5) | 0.25-0.29 |
| Native arm64 (tract, NEON) | 0.185 |

Native is only ~1.4x faster, and the stripped `.so` is 13.3 MB (the APK would grow from 17 MB to
~30 MB). A WASM SIMD build was no faster than the plain one on the laptop (1.31-1.39 s vs
1.35-1.39 s for 20 s). Neither was worth shipping. The crate and workflow stay in the repo for
reference; the workflow only runs on manual dispatch.

## Parallel WASM (shipped)

`audio-worker.mjs` splits clips of 20 s or more into up to 4 segments (at least 10 s each; cap is
`hardwareConcurrency - 2`) and runs each in `dfn3-chunk-worker.mjs`. The compiled WASM module is
shared; each sub-worker builds its own model state.

- Each segment after the first starts 5 s early and discards that output, so the recurrent state
  settles. Neighbouring segments are crossfaded over 20 ms.
- Segment starts are snapped to the sequential pass's 480-sample frame grid. Without that, noise
  reduction dropped by up to 5 dB: libDF's zero mask depends on where frames fall (shifting the
  whole clip by 240 samples moved bird-noise NR from 59 to 19 dB).
- Output is not bit-identical to one sequential pass; the recurrent state takes a different path.

Quality, laptop, 59 s mix of 10 noise cases at 0-10 dB SNR, Maximum:

| Run | SI-SDR | NR (pooled) | Mean NR |
|---|---:|---:|---:|
| Sequential | 11.38 | 15.6 | 25.0 |
| 4 workers, 2 s warm-up | 11.37 | 14.8 | 23.8 |
| 4 workers, 5 s warm-up (shipped) | 11.40 | 15.6 | 25.2 |
| 4 workers, 8 s warm-up | 11.39 | 15.4 | 24.7 |

Per-case NR moves by up to ±2 dB either way, the same size as the frame-grid effect.

Speed on the phone, Chrome, Maximum + Outdoor:

| Clip | Sequential total | Parallel total (4 workers) |
|---|---:|---:|
| 60 s | 16.2-17.0 s | 12.0-12.4 s |
| 180 s | 46.8 s | 27.5 s |

Each sub-worker spends about 1.5 s building the model state; the gain grows with clip length.
The eval set (6 s clips) is below the 20 s threshold, so eval numbers are unchanged.
`tests/audio-processing.test.js` checks that a 47 s clip on 3 workers stays within 0.5 dB SI-SDR
of the sequential run.
