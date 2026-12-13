# Step 8: Bird noise, the eval generator was the bug

Date: 2026-12-13.

## Finding

The Outdoor (DFN3) engine looked weak on birds (Maximum NR 9.25 dB, versus 25.44 dB for GTCRN).
The cause was the synthetic noise. The old bird generator was `sin(2*pi*(2100+680*sin(2*pi*7*t))*t)`.
Because it multiplies a time-varying frequency by `t`, its instantaneous frequency drifts with time.
Measured over one 8 s case, the chirps sat at 5 kHz, then 8 kHz, then 12-14 kHz, and they aliased.
That is a loud, high, wandering tone, not a bird. GTCRN "won" because it cuts most energy above
8 kHz.

## Fix

`birdSong()` in `tools/eval/run.js`: two birds sing bouts of 3-8 syllables. Each syllable is a
40-150 ms sweep in the 1.8-7.2 kHz range, phase-integrated so it cannot alias, with a second
harmonic and an occasional 45 Hz trill, over a light ambient bed. A test checks that the median
syllable frequency stays in the bird band.

## Results with realistic birds (Maximum)

| Case | DFN3 NR | DFN3 SI-SDR | GTCRN NR | GTCRN SI-SDR |
|---|---:|---:|---:|---:|
| birds 0 dB | 41.7 | 9.47 | 32.8 | 11.99 |
| birds 5 dB | 40.0 | 7.69 | 27.8 | 13.08 |
| birds 10 dB | 36.0 | 4.74 | 22.3 | 11.98 |

Outdoor removes 8-14 dB more bird noise than Standard, so no engine change is needed. The app
code is unchanged.

## Open, not bird-specific

With DFN3, SI-SDR at 10 dB input SNR comes out lower than at 0 dB for fan, babble, wind and birds
alike (for example wind 8.24 at 0 dB and 4.11 at 10 dB), while GTCRN improves with SNR. The lag is 0,
so alignment is not the cause. This needs its own investigation.

Other generators share the same `f(t)*t` pattern, with smaller drift: babble is about 100 Hz/s,
and the street horn is about 290 Hz/s. They are left unchanged for now, so that older results stay
comparable.
