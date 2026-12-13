#!/usr/bin/env python3
"""Generate the Android launcher icons and splash images from assets/cenerino-emblem.png.

Dark studio background (#0b0d12) with the emblem kept inside the adaptive-icon safe zone,
so launchers that mask the icon to a circle or squircle never clip the beak.
Run from the repository root: python3 tools/make_app_icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / 'android/app/src/main/res'
BG = (11, 13, 18, 255)
DENSITIES = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}

emblem = Image.open(ROOT / 'assets/cenerino-emblem.png').convert('RGBA')
emblem = emblem.crop(emblem.getbbox())


def place(canvas_px, fraction, background=None, shape=None):
    """Emblem centred on a square canvas; its larger side is `fraction` of the canvas."""
    canvas = Image.new('RGBA', (canvas_px, canvas_px), (0, 0, 0, 0))
    if background:
        mask = Image.new('L', (canvas_px, canvas_px), 0)
        draw = ImageDraw.Draw(mask)
        if shape == 'circle':
            draw.ellipse((0, 0, canvas_px - 1, canvas_px - 1), fill=255)
        else:
            draw.rounded_rectangle((0, 0, canvas_px - 1, canvas_px - 1), radius=round(canvas_px * 0.22), fill=255)
        canvas.paste(Image.new('RGBA', (canvas_px, canvas_px), background), (0, 0), mask)
    art = emblem.copy()
    art.thumbnail((round(canvas_px * fraction),) * 2, Image.LANCZOS)
    # Optical centre: the beak pushes the visual weight right, so nudge slightly left.
    x = (canvas_px - art.width) // 2 - round(canvas_px * 0.01)
    y = (canvas_px - art.height) // 2
    canvas.alpha_composite(art, (x, y))
    return canvas


for name, scale in DENSITIES.items():
    folder = RES / f'mipmap-{name}'
    layer = round(108 * scale)
    # Adaptive foreground: 108dp layer, 66dp safe zone. 0.58 keeps the art inside it.
    place(layer, 0.58).save(folder / 'ic_launcher_foreground.png', optimize=True)
    legacy = round(48 * scale)
    place(legacy, 0.74, BG).save(folder / 'ic_launcher.png', optimize=True)
    place(legacy, 0.70, BG, 'circle').save(folder / 'ic_launcher_round.png', optimize=True)

# Android 12+ splash icon: 240dp canvas, content must fit the inner 160dp circle.
splash_icon_dir = RES / 'drawable-xxxhdpi'
splash_icon_dir.mkdir(exist_ok=True)
place(960, 0.5).save(splash_icon_dir / 'splash_icon.png', optimize=True)

# Legacy (pre-12) full-screen splash images.
for path in RES.glob('drawable*/splash.png'):
    with Image.open(path) as old:
        w, h = old.size
    img = Image.new('RGBA', (w, h), BG)
    art = emblem.copy()
    art.thumbnail((round(min(w, h) * 0.32),) * 2, Image.LANCZOS)
    img.alpha_composite(art, ((w - art.width) // 2, (h - art.height) // 2))
    img.convert('RGB').save(path, optimize=True)

print('icons and splash written')
