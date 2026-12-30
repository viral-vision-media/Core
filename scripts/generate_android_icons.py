"""Generate Android launcher icons + splash screens for Core from the brand mark.

Replicates public/icon.svg: dark rounded square, teal progress ring, teal core dot.
Usage: python3 scripts/generate_android_icons.py <android/res dir>
"""
import math
import os
import sys
from PIL import Image, ImageDraw

BG = (15, 23, 42, 255)        # #0F172A
RING_TRACK = (30, 41, 59, 255)  # #1E293B
TEAL = (20, 184, 166, 255)    # #14B8A6


def draw_mark(size: int, with_background: bool = True, pad_ratio: float = 0.0) -> Image.Image:
    """Draws the Core mark at `size` px. `pad_ratio` adds transparent padding (adaptive icons)."""
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    cx = cy = s / 2
    inset = s * pad_ratio
    if with_background:
        radius = s * (112 / 512)
        d.rounded_rectangle(
            [inset, inset, s - inset, s - inset], radius=radius * (1 - pad_ratio), fill=BG
        )
    r = (s - 2 * inset) * (144 / 512)
    w = (s - 2 * inset) * (28 / 512)
    # Track ring
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=RING_TRACK, width=int(w))
    # Teal arc (about 75% of the circle) starting at the top, clockwise
    arc_deg = 360 * (680 / (680 + 905))
    # PIL angles are clockwise from 3 o'clock; start at -90 (top)
    d.arc([cx - r, cy - r, cx + r, cy + r], start=-90, end=-90 + arc_deg, fill=TEAL, width=int(w))
    # Round caps
    for ang in (-90, -90 + arc_deg):
        a = math.radians(ang)
        px, py = cx + r * math.cos(a), cy + r * math.sin(a)
        rr = w / 2
        d.ellipse([px - rr, py - rr, px + rr, py + rr], fill=TEAL)
    # Core dot with inner hole
    rd = (s - 2 * inset) * (56 / 512)
    rh = (s - 2 * inset) * (24 / 512)
    d.ellipse([cx - rd, cy - rd, cx + rd, cy + rd], fill=TEAL)
    d.ellipse([cx - rh, cy - rh, cx + rh, cy + rh], fill=BG if with_background else (0, 0, 0, 0))
    return img.resize((size, size), Image.LANCZOS)


def save(img: Image.Image, path: str) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, "PNG", optimize=True)


def main(res_dir: str) -> None:
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for name, px in densities.items():
        save(draw_mark(px), os.path.join(res_dir, f"mipmap-{name}", "ic_launcher.png"))
        save(draw_mark(px), os.path.join(res_dir, f"mipmap-{name}", "ic_launcher_round.png"))
        # Adaptive foreground: mark without background, padded to the safe zone (66/108)
        save(
            draw_mark(px, with_background=False, pad_ratio=0.17),
            os.path.join(res_dir, f"mipmap-{name}", "ic_launcher_foreground.png"),
        )
    # Splash screens: dark background with a centred mark (portrait + landscape)
    for folder, (w, h) in {
        "drawable": (1280, 1280),
        "drawable-port-mdpi": (480, 800),
        "drawable-port-hdpi": (720, 1280),
        "drawable-port-xhdpi": (960, 1600),
        "drawable-port-xxhdpi": (1440, 2560),
        "drawable-port-xxxhdpi": (1920, 3200),
        "drawable-land-mdpi": (800, 480),
        "drawable-land-hdpi": (1280, 720),
        "drawable-land-xhdpi": (1600, 960),
        "drawable-land-xxhdpi": (2560, 1440),
        "drawable-land-xxxhdpi": (3200, 1920),
    }.items():
        canvas = Image.new("RGBA", (w, h), BG)
        mark_size = int(min(w, h) * 0.34)
        mark = draw_mark(mark_size, with_background=False)
        canvas.alpha_composite(mark, ((w - mark_size) // 2, (h - mark_size) // 2))
        save(canvas, os.path.join(res_dir, folder, "splash.png"))
    # Adaptive icon background colour
    os.makedirs(os.path.join(res_dir, "values"), exist_ok=True)
    with open(os.path.join(res_dir, "values", "ic_launcher_background.xml"), "w") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
            '    <color name="ic_launcher_background">#0F172A</color>\n</resources>\n'
        )
    print("icons generated in", res_dir)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "android/app/src/main/res")
