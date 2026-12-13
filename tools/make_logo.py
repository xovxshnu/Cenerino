#!/usr/bin/env python3
"""Cut the Cenerino parrot logo out of its black background.

Input: assets/brand/cenerino-logo-source.png (parrot on near-black).
Output: assets/cenerino-emblem.png (transparent, full size) and assets/cenerino-mark.png (256 px).
The source's shadows run into the black background, so a hard cut-out leaves holes. Instead
this is a colour-to-alpha pass against black: brightness sets opacity (dark shadows become
translucent and take on whatever background the logo sits on), and colours are
un-premultiplied so the visible tones match the original when shown on a dark background.
Run from the repository root: python3 tools/make_logo.py
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LOW, HIGH = 10, 95  # brightness (max channel): transparent at or below LOW, opaque at or above HIGH

src = Image.open(ROOT / 'assets/brand/cenerino-logo-source.png').convert('RGB')
out = Image.new('RGBA', src.size)
pixels = []
for r, g, b in src.get_flattened_data() if hasattr(src, 'get_flattened_data') else src.getdata():
    t = (max(r, g, b) - LOW) / (HIGH - LOW)
    a = 0.0 if t <= 0 else 1.0 if t >= 1 else t * t * (3 - 2 * t)
    if a <= 0.01:
        pixels.append((0, 0, 0, 0))
    else:
        pixels.append((min(255, round(r / a)), min(255, round(g / a)), min(255, round(b / a)), round(a * 255)))
out.putdata(pixels)

# Trim to the visible logo (ignore near-invisible specks when finding the box).
box = out.getchannel('A').point(lambda v: 255 if v > 24 else 0).getbbox()
out = out.crop(box)
out.save(ROOT / 'assets/cenerino-emblem.png', optimize=True)
mark = out.copy()
mark.thumbnail((256, 256), Image.LANCZOS)
mark.save(ROOT / 'assets/cenerino-mark.png', optimize=True)
print('emblem', out.size, 'mark', mark.size)
