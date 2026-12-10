# Baseline hypothesis checks

Host-only, current worker; these are not phone measurements.

## H1 — preset limits

The neural worker does not use the spectral denoiser's floor/oversubscription mask. It blends model output with the dry input using wet strengths Natural 62%, Studio 84%, Maximum 100%. The maximum attenuation attributable to the dry component alone is Natural -8.4 dB; Studio -15.92 dB; Maximum has no dry-path component. These are mixing bounds, not a promise of total noise attenuation.

## H2 — high-band handling

Maximum noise-only residual energy in dBFS, averaged across 0/5/10 dB SNR. Band order: 0–300, 300–1k, 1–4k, 4–8k, 8–16k, 16–24k Hz.

| Noise | Natural | Studio | Maximum |
|---|---|---|---|
| fan-hum | -30.44 / -55.72 / -49.87 / -48.21 / -46.17 / -46.15 | -36.81 / -59.82 / -54.84 / -52.8 / -53.01 / -53 | -53.56 / -64.03 / -60.42 / -57.52 / -91.41 / -126.02 |
| babble | -28 / -32.66 / -46.62 / -44.89 / -42.74 / -42.75 | -30.74 / -37.07 / -51.83 / -49.76 / -49.55 / -49.57 | -32.7 / -42.15 / -58.64 / -55.42 / -89.12 / -122.55 |
| keyboard | -47.13 / -42.74 / -36.56 / -34.84 / -32.12 / -32.12 | -51.44 / -48.04 / -42.34 / -40.31 / -38.49 / -38.49 | -57.43 / -58.26 / -56.21 / -49.83 / -85.77 / -118.76 |
| wind | -32.93 / -48.4 / -52.57 / -57.33 / -63.24 / -66.36 | -38.41 / -53.39 / -57.09 / -59.78 / -70.04 / -73.18 | -45.62 / -59.55 / -61.99 / -61.62 / -97.96 / -131.52 |
| birds | -48.2 / -38.56 / -34.85 / -31.24 / -31.64 / -39.05 | -52.13 / -44.22 / -40.87 / -37.23 / -37.85 / -45.38 | -57.69 / -59.44 / -60.91 / -55.54 / -85.52 / -122.8 |
| street | -29.75 / -31.08 / -35.15 / -40.09 / -37.61 / -37.62 | -34.06 / -32.17 / -41.51 / -45.46 / -44.27 / -44.28 | -38.57 / -32.66 / -56.16 / -53.1 / -87.86 / -123.21 |

## H3 — GTCRN model residual

Maximum is already 100% wet. Direct GTCRN without dry blend or post-processing:

| Noise | Noise-only reduction dB | SI-SDR dB | Input noise dBFS | Model output noise dBFS |
|---|---:|---:|---:|---:|
| fan-hum | 33.14 | 8.59 | -23.17 | -56.32 |
| babble | 9.49 | 1.99 | -23.18 | -32.66 |
| keyboard | 31.35 | 11.42 | -23.1 | -54.45 |
| wind | 19.53 | 10.87 | -21.11 | -40.63 |
| birds | 36.29 | 12.32 | -22.33 | -58.62 |
| street | 13.88 | 5.53 | -22.57 | -36.45 |

## H4 — pipeline alignment and seams

Measured GTCRN delay: 890 samples at 48 kHz. The worker aligns the denoised output before dry/wet mixing. Neural worker processing is a continuous frame loop, with no 24-second chunk boundary; existing 35-second worker test validates completion/length but not audible seams.

## H5 — input level

| Input scale | Input level dBFS | Noise-only input dBFS | Noise-only output dBFS | Reduction dB | SI-SDR dB | Applied loudness gain dB |
|---:|---:|---:|---:|---:|---:|---:|
| 0.25 | -32.63 | -35.21 | -46.09 | 10.88 | 4.69 | 20.52 |
| 1 | -20.59 | -23.17 | -48.54 | 25.37 | 4.27 | 10.53 |
| 2 | -14.57 | -17.15 | -48.87 | 31.72 | 4 | 7.82 |

Direct machine-readable data: `diagnosis.json`.
