#!/usr/bin/env python3
"""Create streaming GTCRN golden vectors using the ONNX CPU runtime.

Usage: python tools/make_golden.py tests/golden/noisy_16k.wav \
       assets/models/gtcrn_simple.onnx tests/golden
"""
import os
import sys

import numpy as np
import onnxruntime as ort
import soundfile as sf

NFFT, HOP = 512, 256
INPUT_NAMES = ["mix", "conv_cache", "tra_cache", "inter_cache"]
OUTPUT_NAMES = ["enh", "conv_cache_out", "tra_cache_out", "inter_cache_out"]


def main():
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    wav_path, model_path, output_dir = sys.argv[1:]
    audio, sample_rate = sf.read(wav_path, dtype="float32")
    if sample_rate != 16000 or audio.ndim != 1:
        raise ValueError("golden input must be mono 16 kHz WAV")
    audio = audio[: (len(audio) // HOP) * HOP]
    session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    inputs = {item.name: item for item in session.get_inputs()}
    outputs = {item.name: item for item in session.get_outputs()}
    if list(inputs) != INPUT_NAMES or list(outputs) != OUTPUT_NAMES:
        raise ValueError(f"unexpected model interface: inputs={list(inputs)}, outputs={list(outputs)}")

    caches = {}
    for name in INPUT_NAMES[1:]:
        shape = tuple(1 if dim < 0 else dim for dim in inputs[name].shape)
        caches[name] = np.zeros(shape, dtype=np.float32)
    window = np.sqrt(0.5 - 0.5 * np.cos(2 * np.pi * np.arange(NFFT) / NFFT)).astype(np.float32)
    buffer = np.zeros(NFFT, dtype=np.float32)
    overlap = np.zeros(NFFT, dtype=np.float32)
    spectra_in, spectra_out, audio_out = [], [], []

    for frame in range(len(audio) // HOP):
        start = frame * HOP
        buffer[:-HOP] = buffer[HOP:]
        buffer[-HOP:] = audio[start : start + HOP]
        spectrum = np.fft.rfft(buffer * window)
        mix = np.stack((spectrum.real, spectrum.imag), axis=-1).astype(np.float32)[None, :, None, :]
        feeds = {"mix": mix, **caches}
        enhanced, conv, tra, inter = session.run(OUTPUT_NAMES, feeds)
        caches.update({"conv_cache": conv, "tra_cache": tra, "inter_cache": inter})
        spectrum_out = enhanced[0, :, 0, 0] + 1j * enhanced[0, :, 0, 1]
        block = (np.fft.irfft(spectrum_out, NFFT) * window).astype(np.float32)
        overlap += block
        audio_out.append(overlap[:HOP].copy())
        overlap[:-HOP] = overlap[HOP:]
        overlap[-HOP:] = 0
        spectra_in.append(mix.ravel())
        spectra_out.append(enhanced.ravel())

    os.makedirs(output_dir, exist_ok=True)
    vectors = {
        "in": audio,
        "spec_in": np.concatenate(spectra_in),
        "spec_out": np.concatenate(spectra_out),
        "out": np.concatenate(audio_out),
    }
    for name, values in vectors.items():
        values.astype("<f4", copy=False).tofile(os.path.join(output_dir, f"golden_{name}.f32"))
    print(f"frames: {len(audio) // HOP}; samples: {len(audio)}")


if __name__ == "__main__":
    main()
