#!/usr/bin/env python3
"""Compute DNSMOS P.835 (SIG/BAK/OVRL) for every before/after eval WAV.

The official DNSMOS P.835 ONNX model is used directly with the standard
non-personalized polynomial calibration. Audio is resampled to 16 kHz and scored
in 9.01 s windows with a 1 s hop, matching the reference implementation.
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
import soundfile as sf
from scipy.signal import resample_poly

RESULTS = Path(sys.argv[1]).resolve()
MODEL = Path(os.environ.get("DNSMOS_MODEL", "/tmp/opencode/sig_bak_ovr.onnx"))
if not MODEL.is_file():
    print(f"DNSMOS model not found: {MODEL}", file=sys.stderr)
    raise SystemExit(2)

SAMPLING_RATE = 16000
INPUT_LENGTH = 9.01
POLY = {
    "sig": np.poly1d([-0.08397278, 1.22083953, 0.0052439]),
    "bak": np.poly1d([-0.13166888, 1.60915514, -0.39604546]),
    "ovr": np.poly1d([-0.06766283, 1.11546468, 0.04602535]),
}

session = ort.InferenceSession(str(MODEL), providers=["CPUExecutionProvider"])
input_name = session.get_inputs()[0].name
expected = session.get_inputs()[0].shape
segment_samples = int(INPUT_LENGTH * SAMPLING_RATE)


def load_16k(path):
    audio, rate = sf.read(str(path), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if rate != SAMPLING_RATE:
        audio = resample_poly(audio, SAMPLING_RATE, rate).astype(np.float32)
    if len(audio) < segment_samples:
        reps = int(np.ceil(segment_samples / max(1, len(audio))))
        audio = np.tile(audio, reps)[:segment_samples]
    return np.asarray(audio, dtype=np.float32)


def score(path):
    audio = load_16k(path)
    hop = SAMPLING_RATE
    windows = max(1, int(np.floor((len(audio) - segment_samples) / hop)) + 1)
    sig, bak, ovr = [], [], []
    for index in range(windows):
        start = index * hop
        segment = audio[start:start + segment_samples]
        if len(segment) < segment_samples:
            continue
        prediction = session.run(None, {input_name: segment[np.newaxis, :]})[0][0]
        sig.append(float(POLY["sig"](prediction[0])))
        bak.append(float(POLY["bak"](prediction[1])))
        ovr.append(float(POLY["ovr"](prediction[2])))
    if not sig:
        return None
    return {"sig": float(np.mean(sig)), "bak": float(np.mean(bak)), "ovr": float(np.mean(ovr)), "windows": len(sig)}


def main():
    presets = ["natural", "studio", "maximum"]
    befores = {path.name[:-len("-before.wav")]: path for path in RESULTS.glob("*-before.wav")}
    data = {}
    for name, before_path in sorted(befores.items()):
        before = score(before_path)
        if before is None:
            continue
        for preset in presets:
            after_path = RESULTS / f"{name}-{preset}-after.wav"
            if not after_path.is_file():
                continue
            after = score(after_path)
            if after is None:
                continue
            data[f"{name}|{preset}"] = {
                "dnsmosSigBefore": before["sig"],
                "dnsmosBakBefore": before["bak"],
                "dnsmosOvrBefore": before["ovr"],
                "dnsmosSig": after["sig"],
                "dnsmosBak": after["bak"],
                "dnsmosOvr": after["ovr"],
                "dnsmosWindowsBefore": before["windows"],
                "dnsmosWindowsAfter": after["windows"],
            }
    print(json.dumps(data))


if __name__ == "__main__":
    main()
