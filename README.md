# Cenerino — local voice recording and enhancement

Cenerino records or imports audio, runs speech enhancement in a WebAssembly worker on this device, lets you compare the original and enhanced versions, and exports audio for sharing. No account or cloud audio service is used.

## Enhancement engine

The app now uses **GTCRN**, a compact, neural speech-enhancement model. It is bundled locally as `vendor/gtcrn/index.mjs` and `vendor/gtcrn/gtcrn.wasm`; it runs inside `audio-worker.mjs`. There is no network model download and no fake-output fallback. If the model or worker cannot load, enhancement reports an error and keeps the original audio available.

The processing path is: validate and decode → GTCRN speech enhancement → 65 Hz rumble filter → gentle compression → gated loudness normalization toward −16 LUFS → true-peak limiter near −1 dBTP → 16-bit PCM WAV. The input rate is kept in the output. GTCRN runs at 48 kHz for 48 kHz sources and at 16 kHz for other rates, with local resampling where needed. Stereo channels are processed independently.

### Outdoor engine (DeepFilterNet3, default)

The **AI engine** choice has **Outdoor**, which runs DeepFilterNet3 in the same worker, and **Standard** (GTCRN). Outdoor is the default in the app and website since 1.4.0, chosen after phone listening tests; Standard stays available and is faster. A worker request with no `engine` still uses GTCRN. DFN3 is built from upstream source by `.github/workflows/dfn3-wasm.yml` and vendored in `vendor/deepfilternet3/` with its MIT/Apache-2.0 licenses and checksums. It works at 48 kHz, so other rates are resampled, and its 30 ms latency is compensated. libDF's per-frame stage switching is pinned (`df_set_thresholds`, an additive binding in our wasm build), so speech at 10-20 dB SNR is not smeared. On the synthetic eval it beats GTCRN on noise reduction for every noise type, birds included, and on mean speech SI-SDR. Clips of 20 s or more are split across up to 4 CPU cores (`dfn3-chunk-worker.mjs`), which cut a 3-minute clip from 47 s to 28 s on a mid-range phone with the same measured quality. See `tools/eval/steps/step5-dfn3-browser.md`, `step8-birds.md`, `step9-dfn3-thresholds.md` and `step10-parallel-dfn3.md` (which also records why a native engine was not shipped). The first use downloads about 10 MB.

The three presets mix different amounts of the model output with the original signal: Natural 62%, Studio 84%, Maximum 100%. They are strength choices, not separate trained models. Since 1.7.0 the app and website always use Maximum; the other two remain for the worker API, tests and eval. The output keeps the source duration and sample rate.

GTCRN is a lightweight single-channel speech enhancer, not an Adobe Podcast implementation and not a source-separation system. Adobe describes newer Enhance Speech features that can separately adjust speech, background, and music. Cenerino does not produce those separate stems. Horns, birds, echo, music, competing voices, wind, or clipped speech can still be audible, especially when they overlap speech. Compare the result with the original and choose the gentler preset if speech sounds artificial.

### Video (MP4)

Import a phone video (MP4/MOV) like an audio file. The app decodes its audio track and enhances it as usual. After that, **Enhanced video (MP4)** writes a new MP4. The video stream is copied packet by packet, so there is no re-encode and no quality loss, and the rotation is kept. The audio is encoded as AAC when the device supports it (Android Chrome and WebView) or as Opus otherwise. The AAC priming samples are trimmed, so the audio stays in sync. All of this runs on the device through WebCodecs and [Mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0, unmodified, bundled into `video-remux.js` with its license header). The bundle is about 140 KB gzipped and loads only when a video is opened. In the APK, large files are saved in 3 MB chunks.

### Steady volume and Soft voice

Both run after the denoiser in `audio-processing.js`. `evenLevel()` finds phrases with the VAD and gives each one a slow gain toward the middle phrase level; `tameSpikes()` turns down moments far above the speech level. Soft voice lowers the band above 3 kHz by 4 dB and uses a stronger de-esser. `process()` leaves all three off unless asked, so the eval baseline is unchanged; the app and website switch Steady volume on.

### Version lock

`version-gate.js` downloads `app-manifest.json` from the website, checks the owner's signature and blocks versions below `minVersion`. The Android app also needs one successful check every 7 days. Versions before 1.7.0 have no lock. To retire old versions, publish the new release first, then:

```sh
node scripts/sign-manifest.js sign --min 1.8.0
node scripts/sign-manifest.js check
```

Commit `app-manifest.json` and deploy the website. The private key is `~/cenerino-signing/manifest-private.pem` on the owner's computer. Back it up; it must never be committed or added to CI. The website build stops if the manifest is missing, badly signed, or would lock the version being built. The lock stops normal use of old versions; it cannot stop someone who modifies the app.

### Model and licenses

The bundled runtime is `@sapphi-red/gtcrn-wasm` 0.0.3, MIT licensed. Its model is derived from the official Xiaobin-Rong GTCRN implementation, also MIT licensed; the bundled FFT includes pffft/UCAR notices retained in the runtime file. See `vendor/gtcrn/NOTICE.txt` and `vendor/gtcrn/LICENSE`.

### Design assets

Icons come from [Lucide](https://lucide.dev) (ISC license, `lucide-static`), built into `assets/icons.svg` by `scripts/build-icons.js`. The interface font is [Inter](https://rsms.me/inter/) (SIL Open Font License 1.1), self-hosted in `assets/fonts/` with its license file. The logo source is `assets/brand/cenerino-logo-source.png`; `tools/make_logo.py` removes its black background to make `assets/cenerino-emblem.png` and `assets/cenerino-mark.png`, and `tools/make_app_icons.py` builds the Android launcher icons and splash images from the emblem.

## Run Cenerino

From this project folder:

```sh
./run.sh
```

Open the localhost URL printed by the launcher. The server binds only to `127.0.0.1`, uses port 8000 when available, and selects the next free port if needed. Press **Ctrl+C** in the launcher terminal to stop it. To choose a starting port, use `PORT=8100 ./run.sh`.

The app and worker must share an HTTP origin. Opening `index.html` directly with `file://` blocks Worker/WASM loading; the page explains how to start `run.sh`.

## Record, compare, and save

- Recording requests browser echo cancellation and noise suppression where supported. Device and browser behavior varies.
- Import supported audio formats or record in the browser.
- **Download original** is available as soon as a clip is loaded. Imported audio is saved byte-for-byte in its original format. Microphone recordings are saved in the browser recorder format.
- After enhancement, compare Original and Enhanced playback. **Enhanced WAV** exports 16-bit PCM WAV. **Share** shares the enhanced WAV; for Drive, choose Drive in the share sheet or save the file and upload it in Drive.
- Audio processing stays on the device. No direct Drive API/OAuth integration is configured.

## Checks

Run:

```sh
npm test
```

The suite covers DSP validation, WAV encoding, the real GTCRN WASM worker for all presets, a 15-second voice-like recording, 35-second processing, 44.1 kHz resampling, a measurable synthetic voice-to-pause-noise improvement, finite output, and worker errors. The current deterministic synthetic case improved its pause-to-voice SNR by about 10 dB; this is one test signal, not a promise for all recordings.

A 19.08-second, 48 kHz mono user recording was also processed through the same worker for all three presets. Each output stayed 19.08 seconds at 48 kHz with finite samples; Studio and Maximum measured near −16.5 LUFS with peaks near −1.1 dBFS. The local development machine took about 2.1 seconds to process it; mobile timing and subjective quality still need checking on the target phone. There is no test that can guarantee every horn or bird sound will disappear.

## Separate Android app and website

The website remains the Cenerino product overview. The APK has its own mobile-first entry screen in `mobile/`, and starts directly at recording and editing. Both builds reuse the same on-device speech engine, original/enhanced comparison, and file save/share modules.

Build the website bundle with:

```sh
npm run build:www
```

Build or sync the dedicated Android app with:

```sh
npm run build:android-www
npm run android:sync
```

Build a local debug APK with `npm run android:build`. The output is `android/app/build/outputs/apk/debug/app-debug.apk`. It is a test build, not a release-signed Play Store package.

The website’s **View Android APK builds** button links to the project’s GitHub Releases page. The `Cenerino Android test release` workflow publishes a test APK there when a `v*` tag is pushed. The regular **Android debug APK** workflow uploads a downloadable `cenerino-android-test-apk` artifact for QA. The website link remains stable while new test builds are added to Releases.

The mobile app opens to a dedicated Studio screen with microphone recording, a live input waveform, pause/resume, import, and quick enhance. Enhancement always runs at full strength and includes adjustable noise-reduction mix, voice-presence EQ, loudness target, original/enhanced comparison, and WAV export/share. Edit supports trim, fades, gain, and speed; edits create a new clip. The Library stores clip audio locally in the app's IndexedDB database for reopening, playback, and editing. Library selection supports multi-file share, bulk delete, and moving clips between local collections. Per-clip download saves to Android Documents or downloads from a web browser. Native share opens Android's share sheet; choose Drive there to send exported files. There is no Cenerino cloud audio sync or Drive API integration. These screens still need hands-on phone verification.

A device installation and microphone session still need testing on the target Android phone.

## Android acoustic latency diagnostics (experimental)

The Android APK includes a hidden-by-default **On-device latency diagnostics** section near the bottom of the mobile screen. It uses Oboe full-duplex input/output and short, low-level pseudorandom pulses to estimate **acoustic speaker-to-microphone loopback latency**. It also reports sample rate, stream burst and buffer sizes, stream mode, available MMAP status, device/route inventory, and the number of valid trials. Export the result as a CSV from the panel.

Run it on the phone in a quiet room, grant microphone permission when prompted, and keep the phone speaker close to its microphone. Wired headset routes can be tried separately. Bluetooth is likely to give unreliable acoustic timing. Results with a max-minus-min spread above 2 ms are flagged for a repeat. The measurement is not electronic round-trip latency, does not assess denoising quality, and does not establish real-time enhancement capability. Run the test on each target phone and route; desktop tests cannot provide phone performance data.

To build the Android app with the Oboe probe, install Android SDK platform 36, NDK 27.2.12479018, and CMake 3.22.1, then run `npm run android:build`. The native estimator has a synthetic delayed-pulse regression test included in `npm test`.

The native `stream_stft.h` is an isolated STFT building block and is not connected to the current enhancement path. `npm test` checks square-root Hann analysis/synthesis reconstruction with one-hop delay and a separate ONNX Runtime Python-to-C++ golden comparison. This is not a PyTorch parity test, and the native streaming model is still not connected to the app. Upstream describes its separate streaming GTCRN deployment as ONNX-based; the bundled browser runtime remains the existing path ([upstream streaming notes](https://github.com/Xiaobin-Rong/gtcrn/blob/main/stream/README.md)).

The native golden harness now uses the upstream `gtcrn_simple.onnx` streaming graph and CPU ONNX Runtime against a deterministic, synthetic 5-second 16 kHz speech-like/noise fixture. `npm test` runs four parity checks: STFT spectra, stateful model frames, end-to-end audio after the first two frames, and cache reset/replay. The test headers are under `tests/onnxruntime/include`; Linux builds need `g++` and the ONNX Runtime C++ shared library (`libonnxruntime-dev` on the CI runner). The Python golden generator uses `tools/requirements-golden.txt`; rerun `tools/make_test_fixture.py` and `tools/make_golden.py` only when intentionally refreshing the fixture or reference vectors. These host golden checks do not mean the native streaming model is wired into the Android app or measured on a phone.

APKs are built for **arm64-v8a only** and **without ONNX Runtime** by default, since 1.5.1, which took the APK from about 78 MB to about 19 MB. The app enhances audio in the WebView, so it never used ORT. To build the golden checks, pass `-PwithGolden=true`, and pass `-Pabis=arm64-v8a,x86_64` for other ABIs. Without the flag, the golden test is skipped. With it, the build pins `com.microsoft.onnxruntime:onnxruntime-android:1.23.2`. Gradle extracts its AAR headers and ABI libraries for CMake. `./gradlew :app:assembleDebug :app:assembleDebugAndroidTest -PwithGolden=true` builds the app and isolated golden-test APK. `./gradlew :app:connectedDebugAndroidTest -PwithGolden=true` runs the shared C++ parity checks on a connected Android device; it reports ABI/device and per-frame inference mean and p95. The model and golden vectors are test-APK assets only, and this instrumentation runner does not connect the native model to the app's enhancement path. Until the test runs on a physical arm64 phone, no phone parity or performance result is established.

`android/app/src/main/cpp/resample3.h` adds a streaming 3:1 Kaiser-windowed sinc resampler for 48 kHz ↔ 16 kHz. Its checks cover 500 Hz, 1 kHz, and 3 kHz round-trip gain, 10 kHz alias rejection, uneven chunk boundaries, and reset replay. At the default 144 taps, each stage has 71.5 samples of 48 kHz group delay; the round-trip adds 143 samples (about 3 ms). The resampler is not yet wired into the app callback.
