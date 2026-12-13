# Local enhancement evaluation

Run `npm run eval` to process the fixed LibriSpeech excerpt and deterministic noise set through the same `audio-worker.mjs` used by the app. It runs Natural, Studio, and Maximum; writes before/after PCM WAVs, `REPORT.md`, `metrics.csv`, and `run.json` under `tools/eval/results/`. This path is local-only and does not upload audio.

## Metrics and acceptance

SI-SDR is **aligned**: the harness searches ±100 ms for the best lag before scoring and records the lag in samples and milliseconds. Positive lag means the estimate is late. Clean SI-SDR uses a clean reference passed through the same 65 Hz high-pass the product applies, so the linear pre-filter is not counted as distortion. The old unaligned/unfiltered numbers under-reported clean quality by roughly 10–16 dB.

`REPORT.md` includes an acceptance table. The Maximum-preset targets (also applied to Natural/Studio for comparison) are:

- stationary noise (fan/hum) reduction ≥ 28 dB
- non-stationary noise (babble/keyboard/wind/birds/street) reduction ≥ 18 dB
- clean aligned SI-SDR ≥ 20 dB
- Whisper-small WER ≤ +2% relative to the unprocessed mix

Noise reduction is input noise-only RMS minus output noise-only RMS and therefore includes makeup gain. Synthetic results use exact generated noise-only masks; real recordings use VAD estimates.

## Optional Python metrics

The built-in JavaScript metrics require Node only. For PESQ, STOI, DNSMOS and Whisper WER, install the optional packages in an isolated environment:

```sh
python3.12 -m venv /tmp/cenerino-eval-venv
/tmp/cenerino-eval-venv/bin/python -m pip install -r tools/eval/requirements-optional.txt
```

The harness automatically uses `/tmp/cenerino-eval-venv/bin/python` if present, or set `CENERINO_EVAL_PYTHON`.

### DNSMOS P.835

Download the official `sig_bak_ovr.onnx` model and point `DNSMOS_MODEL` at it:

```sh
curl -L -o /tmp/opencode/sig_bak_ovr.onnx \
  https://raw.githubusercontent.com/microsoft/DNS-Challenge/master/DNSMOS/DNSMOS/sig_bak_ovr.onnx
sha256sum /tmp/opencode/sig_bak_ovr.onnx
# 269fbebdb513aa23cddfbb593542ecc540284a91849ac50516870e1ac78f6edd
DNSMOS_MODEL=/tmp/opencode/sig_bak_ovr.onnx npm run eval
```

The script resamples to 16 kHz and scores 9.01 s windows with a 1 s hop using the standard non-personalized polynomial calibration. Fields are marked unavailable if the model or packages are absent.

### Whisper-small WER

Download the CTranslate2 Whisper-small English model and point `WHISPER_MODEL` at the directory:

```sh
/tmp/cenerino-eval-venv/bin/hf download Systran/faster-whisper-small.en \
  --local-dir /tmp/cenerino-models/faster-whisper-small.en
WHISPER_MODEL=/tmp/cenerino-models/faster-whisper-small.en npm run eval
```

`whisper_wer.py` uses `faster-whisper` on CPU int8, resamples with SciPy, and feeds arrays directly (avoiding the PyAV 19 file-open incompatibility). Synthetic fixtures use the LibriSpeech transcript; real recordings can supply `<case>.txt` next to the before WAV or `tests/eval/real/<name>.txt`. WER is computationally expensive but stays on the host.

## Identity and re-scoring

- `node tools/eval/identity.js` runs the mask=1 path at 16, 44.1 and 48 kHz through the shipped WASM debug hook `_gtcrn_set_mask_override`, writes `tools/eval/identity.json`, and exits nonzero unless every row aligns at lag 0 and the 16 kHz row reaches 80 dB aligned SI-SDR. The 44.1/48 kHz rows include the model's internal 48->16->48 resampler, so they score lower (about 27.8 dB) even when alignment is exact.
- `CENERINO_EVAL_PYTHON=... node tools/eval/score.js <wav-dir> <out-dir>` re-scores an existing before/after WAV directory without re-running the model. Copy the directory first if you do not want the report files overwritten.

## Fixed synthetic suite

One clean speech excerpt, then six deterministic noise-like signals (fan/hum, babble-like, keyboard-like, wind-like, bird-like chirps, and street-like noise) mixed at 0, 5, and 10 dB SNR. These signals are repeatable but are not recordings of real environments. All synthetic cases retain the full speech utterance and clean reference; a 20 ms energy VAD on the clean reference defines known noise-only frames. The six reported bands are 0–300 Hz, 300 Hz–1 kHz, 1–4 kHz, 4–8 kHz, 8–16 kHz, and 16–24 kHz; unavailable bins are `NA`. Band reduction is output noise energy relative to input noise energy.

## Real recordings

Put user-owned mono/stereo PCM or float WAV files at 8–192 kHz in `tests/eval/real/`. The harness handles an empty folder. Real-file noise-only sections use the same energy VAD and have no clean reference, so SI-SDR/PESQ/STOI are not computed for those clips; WER is computed only when a transcript sidecar exists. Review the VAD masks before using their reductions to make product decisions. User recordings are ignored by Git.

## Historical reports

The baseline CSV/Markdown in `tools/eval/baseline/` predates the corrected metric and the current DSP. Its SI-SDR column is superseded; see `tools/eval/steps/step4-aligned-acceptance.md` for corrected re-scores of the baseline, wet retune, second-pass experiment and DeepFilterNet3 comparison.
