# Local enhancement evaluation

Run `npm run eval` to process the fixed LibriSpeech excerpt and deterministic noise set through the same `audio-worker.mjs` used by the app. It runs Natural, Studio, and Maximum; writes before/after PCM WAVs, `REPORT.md`, `metrics.csv`, and `run.json` under `tools/eval/results/`. This path is local-only and does not upload audio.

The built-in JavaScript metrics require Node only. For PESQ wideband and STOI, install the optional Python metrics in an isolated environment, then set `CENERINO_EVAL_PYTHON` when running the command:

```sh
python3.12 -m venv /tmp/cenerino-eval-venv
/tmp/cenerino-eval-venv/bin/python -m pip install -r tools/eval/requirements-optional.txt
CENERINO_EVAL_PYTHON=/tmp/cenerino-eval-venv/bin/python npm run eval
```

PESQ/STOI fields are explicitly marked unavailable if those optional packages are absent. Whisper-small WER is optional and is marked unavailable unless a local model and CLI are configured; the harness does not substitute another recognizer.

To run the optional Whisper-small WER pass, use a local `whisper.cpp` CLI build and its English small model; set `WHISPER_CLI` and `WHISPER_SMALL_MODEL`. The harness sends all generated WAV paths to that local executable, writes its text sidecars inside the ignored results directory, and calculates WER against the LibriSpeech transcript. This CPU-only pass is computationally expensive; model inference stays on the host.

The fixed synthetic suite has one clean speech excerpt, then six deterministic noise-like signals (fan/hum, babble-like, keyboard-like, wind-like, bird-like chirps, and street-like noise) mixed at 0, 5, and 10 dB SNR. These generated signals are repeatable but are not recordings of real environments. All synthetic cases retain the full speech utterance and clean reference; a 20 ms energy VAD on the clean reference defines known noise-only frames. The six reported bands are 0–300 Hz, 300 Hz–1 kHz, 1–4 kHz, 4–8 kHz, 8–16 kHz, and 16–24 kHz; unavailable bins are `NA`. Band reduction is output noise energy relative to input noise energy.

Put user-owned mono/stereo PCM or float WAV files at 8–192 kHz in `tests/eval/real/`. The harness handles an empty folder. Real-file noise-only sections use a simple 20 ms energy VAD and have no clean reference, so SI-SDR/PESQ/STOI/WER are not computed for those clips. Review the VAD masks before using their reductions to make product decisions. User recordings are ignored by Git.

The baseline CSV and Markdown in `tools/eval/baseline/` were generated before denoising-code changes. The baseline run generated WAVs for every input and preset under the ignored results folder; rerun `npm run eval` to regenerate them.
