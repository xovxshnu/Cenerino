# Evaluation audio

`librispeech-dev-clean-1272-128104-0000.wav` is a short excerpt from the LibriSpeech dev-clean corpus (speaker 1272, utterance `1272-128104-0000`). The source corpus is published by OpenSLR under CC BY 4.0. Attribution: V. Panayotov, G. Chen, G. Povey and S. Khudanpur, “LibriSpeech: an ASR corpus based on public domain audio books,” ICASSP 2015, OpenSLR SLR12. Source/license: https://openslr.org/12. No endorsement is implied. The exact excerpt text is recorded in `librispeech-attribution.txt`.

Synthetic noise signals are generated deterministically by `tools/eval/run.js` and are not third-party recordings. They represent hum/fan, multi-tone babble, keyboard-like transients, wind-like low-frequency bursts, bird-like chirps, and street-like horn/traffic. They are test signals, not substitutes for diverse real acoustic conditions.

Drop user-owned WAV files in `tests/eval/real/`. The directory is intentionally ignored by Git; the harness reports `no real recordings supplied` when it is empty. Keep consent and license for each real file. Use WAV at 8–192 kHz, mono or stereo. The harness does not upload audio.
