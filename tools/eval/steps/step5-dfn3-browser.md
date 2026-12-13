# Step 5: DeepFilterNet3 in the browser (Outdoor engine, beta)

Date: 2026-12-13. Quality numbers are host-only; speed was also measured on one phone.

## What shipped

- `vendor/deepfilternet3/`: upstream libDF compiled to WebAssembly by
  `.github/workflows/dfn3-wasm.yml` from commit `7b14b89`, plus the unmodified
  upstream `DeepFilterNet3_onnx.tar.gz`, stored as `DeepFilterNet3_onnx.model` because the Android
  build decompresses `.gz` assets. Hashes in `SHA256SUMS`, licenses MIT/Apache-2.0.
- `audio-worker.mjs`: `controls.engine = 'dfn3'` runs DFN3 at 48 kHz (other rates are
  resampled), compensates its 1,440-sample (30 ms) latency, then uses the same wet mix,
  compression, loudness and limiter as GTCRN. GTCRN stays the default.
- UI: an "AI engine" choice, Standard (GTCRN) or Outdoor (DFN3, beta), on the website and
  the Android screen.

## Synthetic eval, Maximum preset (`CENERINO_ENGINE=dfn3 node tools/eval/run.js`)

Same 19 fixtures and scoring as step 4. Mean of 0/5/10 dB SNR. Alignment lag was 0 samples for
every row on both engines.

| Measure | GTCRN | DFN3 |
|---|---:|---:|
| Clean speech SI-SDR | 20.76 | **33.59** |
| Fan/hum NR | 22.82 | 26.79 |
| Babble NR | 6.16 | **13.55** |
| Keyboard NR | 20.27 | **33.60** |
| Wind NR | 20.15 | **31.90** |
| Birds NR | **25.44** | 9.25 |
| Street NR | 5.14 | 6.47 |
| Wind SI-SDR | **13.41** | 6.84 |
| Birds SI-SDR | **12.39** | 8.69 |

Acceptance (Maximum): stationary 26.79 dB (target 28, miss), non-stationary 18.96 dB (target 18,
pass), clean SI-SDR 33.59 dB (target 20, pass). WER/DNSMOS not run this time (Python tools
not installed on this host).

Read with care: the synthetic babble and street fixtures are tone mixes, not recorded crowds or
traffic, and the wind SI-SDR drop needs listening on real wind before trusting the NR gain.
Birds clearly regress. That is why DFN3 is an opt-in engine and not the default.

## Speed (desktop, x86_64 laptop)

| Where | Clip | GTCRN total | DFN3 total | DFN3 denoise stage |
|---|---|---:|---:|---:|
| Node worker | 5.9 s | — | — | RTF 0.14–0.30 |
| Chromium worker | 20 s | 1.4 s | 4.7 s | ~3.8 s (RTF ~0.19) |

## Speed on a phone (measured 2026-12-13)

OnePlus CPH2717 (MediaTek MT6897, 8 cores, Android 16), Chrome 159, live GitHub Pages site,
driven over USB DevTools. Maximum preset, synthetic 48 kHz input. "Denoise" is the model stage only.

| Clip | Engine | Total | Denoise | Denoise RTF |
|---|---|---:|---:|---:|
| 20 s | DFN3, first use (download + init) | 14.2 s | 5.8 s | 0.29 |
| 20 s | DFN3, cached | 7.6 s | 5.7 s | 0.29 |
| 20 s | GTCRN | 4.1 s | 2.2 s | 0.11 |
| 60 s | DFN3, cached | 19.0 s | 15.0 s | 0.25 |
| 60 s | GTCRN | 9.2 s | 5.6 s | 0.09 |

DFN3 is about 2x slower than GTCRN end to end and still well under real time on this phone.
Audio quality on the phone was not judged here; that needs real recordings and listening.

First load in the browser fetches the WASM (8.5 MB, ~2.3 MB gzipped on Pages) and the
8 MB model. Phone speed is not measured; expect it to be several times slower.

## Still open

- Real outdoor clips in `tests/eval/real/` (vehicle, wind, background speakers).
- Phone timing inside the APK WebView (Chrome is measured above).
- Birds regression: decide between per-clip engine choice or a blend.
