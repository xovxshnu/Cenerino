#!/usr/bin/env python3
"""Measure Whisper-small WER before and after enhancement.

Uses faster-whisper with a local CTranslate2 model directory. The synthetic
fixtures are all built from the same LibriSpeech utterance, so its transcript is
the reference. Real recordings can supply ``<case>.txt`` next to the before WAV
or ``tests/eval/real/<name>.txt`` beside the source clip.
"""
import json
import os
import re
import sys
from pathlib import Path

import numpy as np

RESULTS = Path(sys.argv[1]).resolve()
ROOT = RESULTS.parents[2]
MODEL = Path(os.environ.get("WHISPER_MODEL", os.environ.get("WHISPER_SMALL_MODEL", "/tmp/cenerino-models/faster-whisper-small.en")))
if not MODEL.is_dir():
    print(f"faster-whisper model directory not found: {MODEL}", file=sys.stderr)
    raise SystemExit(2)

FIXTURE_TRANSCRIPT = "Mister Quilter is the apostle of the middle classes and we are glad to welcome his gospel"

import soundfile as sf
from scipy.signal import resample_poly

from faster_whisper import WhisperModel  # noqa: E402

model = WhisperModel(str(MODEL), device="cpu", compute_type="int8", cpu_threads=max(1, min(8, os.cpu_count() or 4)))


def words(text):
    tokens = re.findall(r"[a-z0-9]+", text.lower())
    # Whisper writes titles as "Mr."/"Mrs."; the LibriSpeech reference spells them out.
    return ["mister" if token == "mr" else "missus" if token == "mrs" else token for token in tokens]


def wer(reference, hypothesis):
    a, b = words(reference), words(hypothesis)
    previous = list(range(len(b) + 1))
    for i, aw in enumerate(a, 1):
        current = [i]
        for j, bw in enumerate(b, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j - 1] + (aw != bw)))
        previous = current
    return previous[-1] / max(1, len(a))


def transcribe(path):
    audio, rate = sf.read(str(path), dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if rate != 16000:
        audio = resample_poly(audio, 16000, rate).astype(np.float32)
    segments, _ = model.transcribe(
        np.asarray(audio, dtype=np.float32),
        language="en",
        beam_size=5,
        vad_filter=False,
        condition_on_previous_text=False,
        word_timestamps=False,
    )
    return " ".join(segment.text.strip() for segment in segments).strip()


def reference_for(case):
    if not case.startswith("real-"):
        return FIXTURE_TRANSCRIPT
    name = case[len("real-"):]
    for candidate in (RESULTS / f"{case}.txt", ROOT / "tests/eval/real" / f"{name}.txt", RESULTS / f"{name}.txt"):
        if candidate.is_file():
            return candidate.read_text(errors="replace").strip()
    return None


def main():
    presets = ["natural", "studio", "maximum"]
    befores = {path.name[:-len("-before.wav")]: path for path in RESULTS.glob("*-before.wav")}
    data = {}
    cache = {}
    for case, before_path in sorted(befores.items()):
        reference = reference_for(case)
        if not reference:
            continue
        for preset in presets:
            after_path = RESULTS / f"{case}-{preset}-after.wav"
            if not after_path.is_file():
                continue
            for path in (before_path, after_path):
                if path not in cache:
                    cache[path] = transcribe(path)
            before_wer = wer(reference, cache[before_path])
            after_wer = wer(reference, cache[after_path])
            if before_wer > 0:
                relative = (after_wer - before_wer) / before_wer * 100.0
            else:
                relative = 0.0 if after_wer == 0 else None
            data[f"{case}|{preset}"] = {
                "werBefore": before_wer,
                "werAfter": after_wer,
                "werRelativeChangePct": relative,
            }
    print(json.dumps(data))


if __name__ == "__main__":
    main()
