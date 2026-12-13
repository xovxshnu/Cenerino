# Step 6: Adaptive low-cut for wind and vehicle rumble (Phase 3)

Date: 2026-12-13. Host-only synthetic eval; no real outdoor clips yet.

## Why

After DeepFilterNet3 (Maximum), the residual noise in the fan/hum, babble, wind and street
fixtures sat mostly in the 0-300 Hz band (for example fan/hum -59 dBFS there versus about
-76 dBFS in 1-4 kHz). Wind and vehicle noise on real phone recordings behave the same way.

## What it does (`adaptiveLowCut` in `audio-processing.js`)

After the model and the existing 65 Hz high-pass, it looks only at non-speech frames:

- low-frequency dominance = energy below 150 Hz versus energy above 300 Hz
- audibility = how far that noise sits below the speech level

If the noise is audible (within 45 dB of speech) and low-dominant by 6 dB or more, it adds a
zero-phase high-pass (forward and backward, 4th-order magnitude): 80 Hz, or 100 Hz from 12 dB.
Clean recordings (the existing clean mode) and short clips skip it. The app shows the decision
under Audio details.

First attempt: causal 90/120 Hz 4th-order. Rejected. It cut noise but dropped SI-SDR by 4-7 dB,
mostly from phase rotation. On clean speech alone, causal 80 Hz 4th-order scored 2.6 dB SI-SDR,
while zero-phase 80 Hz scored 20.9 dB and cost 0.38 dB of speech energy (100 Hz: 15.5 dB, 0.69 dB).

## Results, Maximum preset

| Noise | DFN3 NR before → after | DFN3 SI-SDR before → after | GTCRN NR before → after | GTCRN SI-SDR before → after |
|---|---|---|---|---|
| Clean | — | 33.59 → 33.59 | — | 20.76 → 20.76 |
| Fan/hum | 26.79 → 27.63 | 9.30 → 8.93 | 22.82 → 22.82 | 10.76 → 10.76 |
| Babble | 13.55 → 16.78 | 6.32 → 6.04 | 6.16 → 6.16 | 6.75 → 6.75 |
| Keyboard | 33.60 → 33.60 | 11.74 → 11.74 | 20.27 → 20.32 | 11.92 → 11.23 |
| Wind | 31.90 → 33.78 | 6.84 → 6.16 | 20.15 → 23.81 | 13.41 → 12.70 |
| Birds | 9.25 → 9.25 | 8.69 → 8.69 | 25.44 → 25.44 | 12.39 → 12.39 |
| Street | 6.47 → 6.47 | 9.10 → 9.10 | 5.14 → 5.14 | 8.44 → 8.44 |

DFN3 Maximum acceptance: stationary 27.63 dB (target 28, 0.37 short), non-stationary 19.98 dB
(target 18, pass), clean SI-SDR 33.59 dB (pass).

## Caveats

- The synthetic babble has tones at 117/203 Hz, so the low-cut helps it more than it will help
  real crowds. Street did not trigger (its residual is a 480 Hz horn tone).
- A deep male voice loses a little low end when the 100 Hz stage fires. Listen on real clips.
- Reproduce: `CENERINO_ENGINE=dfn3 node tools/eval/run.js`; turn the stage off with
  `CENERINO_CONTROLS='{"adaptiveLowCut":false}'`.
