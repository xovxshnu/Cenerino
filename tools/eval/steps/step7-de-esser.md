# Step 7: Voice polish, de-esser (Phase 3)

Date: 2026-12-13. Host-only synthetic eval, single LibriSpeech speaker.

## What the data showed

Long-term spectrum of speech frames after Maximum + Outdoor, relative to the clean source
(normalised at 300-1000 Hz):

| Input | 2-4 kHz | 4-6 kHz | 6-9 kHz | 9-14 kHz |
|---|---:|---:|---:|---:|
| Wind 10 dB | +2.2 | +4.3 | +5.1 | +5.1 |
| Fan/hum 10 dB | +1.2 | +2.8 | +3.3 | +3.2 |
| Babble 10 dB | +1.1 | +2.6 | +3.0 | +2.9 |
| Clean (clean mode) | 0.0 | 0.0 | 0.0 | 0.0 |

The output is brighter than the source, not duller, and sibilant peaks (5 kHz+ level versus
speech level, 98th percentile of 5 ms frames) sat 3-4 dB higher: wind 10 dB -1.1 versus clean
-5.3. So a presence boost was **not** added: the data asks for less high end, not more.

## What was added (`deEss` in `audio-processing.js`)

A zero-phase 5 kHz split, so the bands sum back exactly. In 5 ms frames where the high band
rises above speech level −4 dB, the high band is turned down at ratio 3, by up to 6 dB, with
1 ms attack and 40 ms release. It runs after compression and the clarity shelf, and is skipped
in clean mode. The app shows its activity under Audio details.

## Results (Maximum, DFN3)

| | before | after |
|---|---:|---:|
| Wind 10 dB, sibilance p98 / max | -1.1 / 3.2 | -1.9 / 2.4 |
| Fan/hum 10 dB, p98 / max | -2.7 / 2.4 | -3.2 / 0.2 |
| Babble 0 dB, p98 / max | -4.6 / 1.6 | -5.1 / -0.6 |
| Clean SI-SDR | 33.59 | 33.59 |
| Speech SI-SDR, noisy families | unchanged (±0.1 dB) | |
| Noise reduction | −0.2 to −0.6 dB (the loudness stage adds back the level the de-esser removed) | |

Stationary NR is now 27.24 dB (target 28). Non-stationary is 19.72 dB (pass), and clean
SI-SDR is 33.59 dB (pass).

## Caveats

- It is a mild change. It trims the worst peaks. It does not correct the broad +2-5 dB tilt
  above 4 kHz. A static tilt fix was not added, because one synthetic speaker is not enough
  evidence. Real clips should decide that.
- On clean LibriSpeech run through the de-esser alone, it acts on 11 of 1171 frames, with a
  mean cut of 0.9 dB.
