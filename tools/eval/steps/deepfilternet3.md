# DeepFilterNet3 ONNX candidate check

> **Corrected-metric note (2026-12-12):** re-scored against a matched 65 Hz high-pass reference, DeepFilterNet3 clean SI-SDR is 29.24 dB vs 20.76 dB for GTCRN Maximum (not 5.13 vs 4.95). Stationary NR is 25.66 vs 22.82 dB and non-stationary 17.47 vs 15.43 dB, but birds collapse to 1.43 dB vs 25.44 dB. It is still not adopted: it misses 28/18 dB and has not been tested on real clips. See `step4-aligned-acceptance.md`.

Host-only local comparison. The official DeepFilterNet v0.5.6 Linux x86_64 CLI and its `DeepFilterNet3_onnx.tar.gz` package were downloaded to `/tmp/cenerino-deepfilter/`; no model or executable was added to the project. The 19 fixed inputs (clean speech plus six synthetic noise families at 0/5/10 dB) were processed by the official CLI at 48 kHz. Its output was passed through Cenerino's existing shared high-pass/compressor/loudness/limiter stage before measuring, to compare with the app's current Maximum output. The CLI's `-D` delay compensation was used; its output is 1,440 samples (30 ms) shorter, and metrics use the common aligned portion.

## Mean noise-only reduction by noise family

| Noise family | GTCRN Maximum | DeepFilterNet3 default | DeepFilterNet3 `--pf` |
|---|---:|---:|---:|
| Fan/hum (stationary) | 22.30 dB | 22.54 dB | 25.04 dB |
| Babble | 3.80 dB | 13.75 dB | 14.23 dB |
| Keyboard | 19.37 dB | 25.99 dB | 27.92 dB |
| Wind | 18.73 dB | 26.42 dB | 27.76 dB |
| Birds | 23.61 dB | -1.60 dB | -1.51 dB |
| Street | 3.81 dB | 6.54 dB | 6.70 dB |

Across the five nonstationary families, DeepFilterNet3 averages 14.22 dB (default) or 15.02 dB (`--pf`), against 13.86 dB for GTCRN Maximum. The target implied by the request is +25 dB beyond the stationary baseline (47.30 dB total) and +15 dB beyond the nonstationary baseline (28.86 dB total); this candidate reaches neither. It increases the bird-noise energy in this test set despite improvements on babble, keyboard and wind. The built-in post-filter barely changes that result.

## Speech quality and operational check

On the clean fixture, DeepFilterNet3 default scored SI-SDR 5.13 dB, PESQ-WB 4.350 and STOI 0.9841; Cenerino Maximum scored 4.95 dB, 3.663 and 0.9709. This is a small objective quality improvement, but the SI-SDR acceptance criterion is above 25 dB (or DNSMOS OVRL within 0.05), so it is not met. DNSMOS and complete Whisper-small WER were unavailable. At 0 dB SNR, default DeepFilterNet3 raised PESQ/STOI versus noisy input for fan/hum (1.108→2.680 / 0.950→0.954), babble (1.086→1.483 / 0.835→0.896), birds (1.179→1.615 / 0.868→0.907), and street (1.055→1.628 / 0.868→0.900); the post-filter reduced those speech-quality scores versus default in these same cases.

The benchmark ran on desktop Linux, not an Android phone. CLI wall time is not an Android real-time/p95 measurement, so the phone latency budget remains unverified. No candidate was adopted. This is a comparative research result, not a product-quality claim.

## Reproduction and provenance

- CLI: `deep-filter 0.5.6`, official release asset `deep-filter-0.5.6-x86_64-unknown-linux-musl` (36,417,296 bytes; SHA-256 `70775e251eee44c0f2451a1e833326cf8bcbbe304d3e7cd12851e6fce72ef7da`).
- Model: upstream `models/DeepFilterNet3_onnx.tar.gz` (7,983,136 bytes; SHA-256 `c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616`).
- Upstream README documents full-band 48 kHz processing and states that code and model weights are dual-licensed MIT or Apache-2.0. Commit `7b14b89` changed the license statement to explicitly include model weights.
- Main command: `/tmp/cenerino-deepfilter/deep-filter -m /tmp/cenerino-deepfilter/DeepFilterNet3_onnx.tar.gz -o /tmp/cenerino-deepfilter/out -D tools/eval/results/*-before.wav`; repeat with `--pf` and another output directory for the post-filter results.
- Metrics script and all candidate WAVs remained in `/tmp/cenerino-deepfilter/`; nothing was copied into `vendor/gtcrn/`.

Upstream sources: [DeepFilterNet README](https://github.com/Rikorose/DeepFilterNet/blob/main/README.md), [official v0.5.6 release](https://github.com/Rikorose/DeepFilterNet/releases/tag/v0.5.6), [upstream license clarification commit](https://github.com/Rikorose/DeepFilterNet/commit/7b14b895fe7fc42cab72b4a4c1e49c982bd6404b).
