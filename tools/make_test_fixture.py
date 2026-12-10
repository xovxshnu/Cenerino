#!/usr/bin/env python3
"""Write a deterministic, synthetic speech-like 16 kHz noisy WAV test fixture."""
import wave
import numpy as np

RATE = 16000
SECONDS = 5
t = np.arange(RATE * SECONDS, dtype=np.float32) / RATE
phase = 2 * np.pi * (118 * t + 8 * np.sin(2 * np.pi * 0.23 * t))
voiced = (np.sin(phase) + 0.45 * np.sin(2 * phase) + 0.2 * np.sin(3 * phase))
envelope = np.where((t % 2.8) < 2.1, 0.22 * (0.62 + 0.38 * np.sin(2 * np.pi * 2.3 * t) ** 2), 0.0)
rng = np.random.default_rng(20261207)
noise = 0.018 * rng.standard_normal(len(t))
traffic = 0.012 * np.sin(2 * np.pi * 93 * t) + 0.006 * np.sin(2 * np.pi * 147 * t)
horn = np.where((t > 2.95) & (t < 3.2), 0.045 * np.sin(2 * np.pi * 610 * t), 0.0)
samples = np.clip((envelope * voiced + noise + traffic + horn) * 0.7, -0.95, 0.95)
pcm = np.round(samples * 32767).astype("<i2")
with wave.open("tests/golden/noisy_16k.wav", "wb") as output:
    output.setnchannels(1)
    output.setsampwidth(2)
    output.setframerate(RATE)
    output.writeframes(pcm.tobytes())
