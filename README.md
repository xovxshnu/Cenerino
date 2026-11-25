# VoiceForge — local voice recording and enhancement

VoiceForge records or imports audio, runs speech enhancement in a WebAssembly worker on this device, lets you compare the original and enhanced versions, and exports audio for sharing. No account or cloud audio service is used.

## Enhancement engine

The app now uses **GTCRN**, a compact, neural speech-enhancement model. It is bundled locally as `vendor/gtcrn/index.mjs` and `vendor/gtcrn/gtcrn.wasm`; it runs inside `audio-worker.mjs`. There is no network model download and no fake-output fallback. If the model or worker cannot load, enhancement reports an error and keeps the original audio available.

The processing path is: validate and decode → GTCRN speech enhancement → 65 Hz rumble filter → gentle compression → gated loudness normalization toward −16 LUFS → true-peak limiter near −1 dBTP → 16-bit PCM WAV. The input rate is kept in the output. GTCRN runs at 48 kHz for 48 kHz sources and at 16 kHz for other rates, with local resampling where needed. Stereo channels are processed independently.

The three presets mix different amounts of the model output with the original signal: Natural 62%, Studio 84%, Maximum 100%. They are strength choices, not separate trained models. The output keeps the source duration and sample rate.

GTCRN is a lightweight single-channel speech enhancer, not an Adobe Podcast implementation and not a source-separation system. Adobe describes newer Enhance Speech features that can separately adjust speech, background, and music. VoiceForge does not produce those separate stems. Horns, birds, echo, music, competing voices, wind, or clipped speech can still be audible, especially when they overlap speech. Compare the result with the original and choose the gentler preset if speech sounds artificial.

### Model and licenses

The bundled runtime is `@sapphi-red/gtcrn-wasm` 0.0.3, MIT licensed. Its model is derived from the official Xiaobin-Rong GTCRN implementation, also MIT licensed; the bundled FFT includes pffft/UCAR notices retained in the runtime file. See `vendor/gtcrn/NOTICE.txt` and `vendor/gtcrn/LICENSE`.

## Run VoiceForge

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

## Live monitoring and Android

The **Live voice enhancement** panel processes the microphone locally through a persistent GTCRN WASM worker. It provides Natural, Studio, and Maximum wet mixes, a manual raw-microphone bypass, input/output RMS meters, bounded frame buffering, and a live stats CSV export. Natural uses the model's 16 kHz frame mode (lower CPU, less high-frequency detail); Studio and Maximum use 48 kHz. The lag guard moves to Natural when the last-50-frame average exceeds 12 ms, and restores the requested preset only after 200 consecutive frames average below 8 ms. If Natural still exceeds 12 ms, enhancement pauses and routes the raw mic until Resume is pressed. The status reports average, maximum, p95 processing time, path rate, and real-time factor. Export stats saves the latest 3,600 measurements as CSV with `frame,timestamp_ms,preset,path_rate,process_ms,dropped` columns. Android must be granted microphone permission when prompted. Stopping the monitor closes the audio context and releases the mic track. Live mode is for monitoring while recording; offline enhancement and download/export remain available.

The Android shell uses Capacitor. Build web assets and sync them with:

```sh
npm run build:www
npx cap sync android
```

Build a debug APK with `cd android && ./gradlew assembleDebug`. The APK will be at `android/app/build/outputs/apk/debug/app-debug.apk`; install it with `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` or transfer the APK to the phone and open it. If local Gradle/Android tools are unavailable, push the project to GitHub and run the **Android debug APK** workflow; download its `voiceforge-debug-apk` artifact.

This project includes `.github/workflows/android.yml` for that build. This development environment did not produce an APK: the Gradle wrapper could not download Gradle from `https://services.gradle.org/distributions/gradle-8.14.3-all.zip` (connection timeout), no Android SDK platform/build-tools are installed, and ADB could not start its daemon (`could not install *smartsocket* listener: Operation not permitted`). A physical Android mic session therefore still needs verification after installing the CI artifact.

### Live audio limits

Realtime GTCRN is a speech denoiser. **Echo and reverb, background speakers, and car horns are not removed reliably in realtime mode.** Browser and phone echo cancellation may reduce some room echo, but behavior depends on the device. Live and offline modes do not provide source separation.

The regression suite includes a 10-second stream of 625 consecutive 768-sample frames through the same persistent realtime worker, all three live presets, finite/output-length checks, lag-guard selection and recovery, automatic raw-mic bypass/resume, CSV schema and buffer limit, and manual bypass identity. `npm test` reports the desktop harness average and maximum per-frame time; these timings are desktop-only and are not phone performance claims. The suite also checks runtime delay estimation and offset application in the offline worker. A physical microphone and Android device still need testing.
