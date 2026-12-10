#!/usr/bin/env python3
"""Optional local PESQ/STOI calculation for npm run eval output."""
import json
import os
import sys
from pathlib import Path

try:
    import numpy as np
    import soundfile as sf
    from scipy.signal import resample_poly
    from pesq import pesq
    from pystoi import stoi
except Exception as exc:
    print(f"PESQ/STOI unavailable: {type(exc).__name__}: {exc}", file=sys.stderr)
    raise SystemExit(2)

root = Path(__file__).resolve().parents[2]
fixtures = root / "tests" / "eval"
results = Path(sys.argv[1]).resolve()
speech_path = fixtures / "librispeech-dev-clean-1272-128104-0000.wav"
reference, rate = sf.read(speech_path, dtype="float32", always_2d=False)
if reference.ndim > 1:
    reference = reference.mean(axis=1)

def metric_pair(ref, degraded, sample_rate):
    n = min(len(ref), len(degraded))
    ref = np.asarray(ref[:n], dtype=np.float32)
    degraded = np.asarray(degraded[:n], dtype=np.float32)
    if sample_rate != 16000:
        ref16 = resample_poly(ref, 16000, sample_rate).astype(np.float32)
        deg16 = resample_poly(degraded, 16000, sample_rate).astype(np.float32)
    else:
        ref16, deg16 = ref, degraded
    return {
        "pesq": float(pesq(16000, ref16, deg16, "wb")),
        "stoi": float(stoi(ref, degraded, sample_rate, extended=False)),
    }

output = {}
for after in sorted(results.glob("*-*-after.wav")):
    case_and_preset = after.name[:-len("-after.wav")]
    case, preset = case_and_preset.rsplit("-", 1)
    if case == "clean-speech":
        clean = reference
        source = reference
    elif case.startswith("real-"):
        continue
    else:
        kind, snr = case.rsplit("-", 1)
        source, sample_rate = sf.read(results / f"{case}-before.wav", dtype="float32", always_2d=False)
        if source.ndim > 1:
            source = source.mean(axis=1)
        clean, sample_rate = reference, rate
        # Mix construction gates the utterance at these exact source times.
        t = np.arange(len(clean), dtype=np.float32) / rate
        gate = ((t >= .2) & (t < 1.78)) | ((t >= 2.12) & (t < 3.73)) | ((t >= 3.95) & (t < 4.82))
        clean = clean * gate
    enhanced, sample_rate = sf.read(after, dtype="float32", always_2d=False)
    if enhanced.ndim > 1:
        enhanced = enhanced.mean(axis=1)
    baseline = metric_pair(clean, source, sample_rate)
    processed = metric_pair(clean, enhanced, sample_rate)
    output[f"{case}|{preset}"] = {"pesq_input": baseline["pesq"], "pesq": processed["pesq"], "stoi_input": baseline["stoi"], "stoi": processed["stoi"]}

print(json.dumps(output))
