#!/usr/bin/env python3
"""Run a configured local whisper.cpp small.en model and compute reference WER."""
import csv
import json
import os
import re
import subprocess
import sys
from pathlib import Path

results = Path(sys.argv[1]).resolve()
cli = os.environ.get("WHISPER_CLI")
model = os.environ.get("WHISPER_SMALL_MODEL")
if not cli or not model or not Path(cli).is_file() or not Path(model).is_file():
    print("Whisper-small WER unavailable: set WHISPER_CLI and WHISPER_SMALL_MODEL to local files", file=sys.stderr)
    raise SystemExit(2)

audio = sorted([*results.glob("*-before.wav"), *results.glob("*-*-after.wav")])
command = [cli, "--model", model, "--no-gpu", "--language", "en", "--no-prints", "--output-txt", *map(str, audio)]
run = subprocess.run(command, capture_output=True, text=True)
if run.returncode:
    print((run.stderr or run.stdout)[-6000:], file=sys.stderr)
    raise SystemExit(run.returncode)

def words(text):
    return re.findall(r"[a-z0-9]+", text.lower())

def wer(reference, hypothesis):
    a, b = words(reference), words(hypothesis)
    previous = list(range(len(b) + 1))
    for i, aw in enumerate(a, 1):
        current = [i]
        for j, bw in enumerate(b, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j-1] + (aw != bw)))
        previous = current
    return previous[-1] / max(1, len(a))

reference = "Mister Quilter is the apostle of the middle classes and we are glad to welcome his gospel"
data = {}
for row in csv.DictReader(open(results / "metrics.csv", newline="")):
    case, preset = row["case"], row["preset"]
    before_path = results / f"{case}-before.wav.txt"
    after_path = results / f"{case}-{preset}-after.wav.txt"
    if not before_path.exists() or not after_path.exists():
        continue
    before = wer(reference, before_path.read_text(errors="replace"))
    after = wer(reference, after_path.read_text(errors="replace"))
    relative = ((after - before) / before * 100) if before else (0.0 if after == 0 else None)
    data[f"{case}|{preset}"] = {"werBefore": before, "werAfter": after, "werRelativeChangePct": relative}
print(json.dumps(data))
