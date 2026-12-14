# Phase 0 — Native Android engine integration

## Status and scope

This branch starts Phase 0 from the existing `main` baseline. It is intentionally documentation-first. No runtime path, audio worker, native DSP code, package identity, or existing UI is changed by this commit.

## Verified repository architecture

- Android shell: Capacitor 8.
- App identity currently remains `com.voiceforge.app`; do not rename it as part of this phase.
- Web enhancement UI: `index.html` + `app.js`.
- Web processing: `audio-worker.mjs`, bundled GTCRN WASM, and `audio-processing.js`.
- Android native target: `android/app/src/main/cpp/CMakeLists.txt`.
- Native dependencies: Oboe and ONNX Runtime Android 1.23.2.
- Native source includes `jni_bridge.cpp`, `latency_probe.cpp`, `native_golden.cpp`, `golden_checks.cpp`, `streaming_model.h`, `stream_stft.h`, and `resample3.h`.
- Existing Capacitor plugin: `LatencyProbePlugin`.
- Existing instrumented model test: `GoldenOnDeviceTest`.

## Existing audio-quality status

The current host evaluation is synthetic-only because `tests/eval/real/` has no user-provided real recordings. The latest reported run covers 19 clips and 57 worker outputs. Whisper-small WER and DNSMOS are unavailable. Android device timing and Oboe loopback CSV have not been verified.

Maximum has not met its acceptance thresholds. Do not market or label it as meeting the target. DeepFilterNet3 post-filter and a second spectral pass are evaluation candidates/rejected experiments, not production defaults.

The baseline report defines six synthetic noise cases and reports GTCRN's weakness on babble/street-like noise. The 890-sample/48-kHz delay is a host worker measurement; do not assume it is the delay of the Android native pipeline.

## Phase 0 work packages

### P0.1 — Device golden test

Run `./gradlew connectedDebugAndroidTest` on the target ARM64 Android device.

Record:
- device manufacturer/model and Android build;
- ABI;
- test outcome;
- STFT relative error;
- model maximum absolute error;
- end-to-end maximum absolute error;
- cache reset replay error;
- inference mean and p95;
- thermal state and repeated-run variation where possible.

Inference time is not end-to-end pipeline latency. Keep both measurements distinct.

### P0.2 — Oboe latency probe

Run the diagnostics-enabled probe on the same device with built-in microphone and speaker, then repeat with other routes only as separate tests.

Collect:
- generated CSV including `failing_step`;
- `adb logcat -s CenerinoLatency`;
- sample rate, burst size, buffer frames;
- input/output sharing modes, audio API and route IDs;
- valid trial count and error step.

Do not infer that the probe is fixed merely because it compiles. A valid measurement requires successful trials and a usable median.

### P0.3 — Native inference API

The existing JNI bridge is currently dedicated to the latency probe. Add a separate, lifecycle-safe native engine API rather than overloading the latency probe.

Required contract:
- initialize from an app-private model file or Android asset;
- validate model metadata and expected tensor names/shapes;
- process bounded PCM blocks off the real-time callback;
- preserve GTCRN streaming caches across consecutive frames;
- explicitly reset caches on model/rate/session changes;
- return output sample count, sample rate, status and timing diagnostics;
- serialize access to one model session or use independent session instances;
- deterministic close/release and error propagation.

Do not load ONNX models, allocate tensors, run inference, log, or perform file I/O inside the Oboe real-time callback.

### P0.4 — Capacitor native enhancement plugin

Add a new plugin, separate from `LatencyProbePlugin`, for offline file/block enhancement.

The plugin must:
- accept a staged app-private PCM/WAV input reference, not unbounded base64 audio;
- execute processing on a dedicated executor;
- report progress and cancellation;
- save output as a new asset, never overwrite the original;
- return output URI, format metadata, checksum and timing metrics;
- handle permission, lifecycle, memory and cancellation errors.

Keep the current WASM worker as the fallback until native parity and device regression tests pass.

### P0.5 — Engine selection coordinator

Implement an explicit local/cloud/WASM strategy later through a common interface. In this phase, only expose the local native path behind a diagnostics/developer flag. Do not claim online-default functionality until a real cloud backend exists.

### P0.6 — Local project foundation

Before cloud integration, define and implement the local project persistence boundary:
- project metadata;
- original/imported assets;
- enhanced versions;
- edit-operation history;
- processing jobs;
- export records.

Keep audio bytes in app-private files. Use a transactional local database for metadata. Use UUIDs and SHA-256 checksums. Preserve recovery after process death and avoid destructive asset replacement.

## Acceptance gates

Phase 0 is complete only when:

1. Existing host tests pass, including the 41-test suite reported by the owner.
2. Existing Android debug build still succeeds.
3. Instrumented native golden test passes on a real ARM64 device.
4. Oboe probe produces a real CSV with valid trials, or a precisely localized unresolved platform failure.
5. Native file enhancement can be invoked through Capacitor behind a flag.
6. WASM path remains functional and regression-tested.
7. Original input asset remains byte-identical after enhancement.
8. Local project metadata and output asset survive app restart.
9. Documentation separates host measurements, Android measurements and assumptions.

## Non-goals for this phase

- Do not train a new denoising model.
- Do not implement a cloud GPU service.
- Do not replace GTCRN with DeepFilterNet3.
- Do not rewrite the frontend in Compose.
- Do not build the full timeline editor yet.
- Do not implement AEC/ANC.
- Do not change app ID or package namespace.
- Do not delete ignored evaluation result data or local user recordings.

## Device evidence required from the owner

The target device is reported as OnePlus CPH2717. Ask for:
- `adb devices -l`;
- `./gradlew connectedDebugAndroidTest` output;
- `adb logcat -d -s CenerinoGolden CenerinoLatency oboe AAudio`;
- latest latency probe CSV.

Do not ask for these again if they are already attached in the active task context.
