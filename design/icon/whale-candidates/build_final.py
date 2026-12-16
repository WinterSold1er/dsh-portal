#!/usr/bin/env python3
"""Render the chosen whale-girl art into Android icons + design/icon previews."""
import os
import subprocess
import sys

sys.path.insert(0, "design/icon/whale-candidates")
from gen_candidates import (POSE_A, candidate_svg, foreground_svg, monochrome_svg)

RES = "android/app/src/main/res"
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
FOGG = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}

def render(svg_path, out_png, size):
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), svg_path, "-o", out_png], check=True)

def main():
    # 1) main SVG (candidate A, squircle) + round variant
    main_svg = os.path.join("design/icon", "ic_launcher.svg")
    round_svg = os.path.join("design/icon", "ic_launcher_round.svg")
    with open(main_svg, "w") as f: f.write(candidate_svg(POSE_A, round_=False))
    with open(round_svg, "w") as f: f.write(candidate_svg(POSE_A, round_=True))
    print("wrote", main_svg)
    print("wrote", round_svg)

    # 2) foreground + monochrome SVGs (pose A, rounded-bottom bust)
    fg_svg, s_fg, tx_fg, ty_fg, bbox_fg = foreground_svg(POSE_A)
    mono_svg, s_mono, tx_mono, ty_mono, bbox_mono = monochrome_svg(POSE_A)
    fg_path = os.path.join("design/icon", "ic_launcher_foreground.svg")
    mono_path = os.path.join("design/icon", "ic_launcher_monochrome.svg")
    with open(fg_path, "w") as f: f.write(fg_svg)
    with open(mono_path, "w") as f: f.write(mono_svg)
    print("wrote", fg_path, f"s={s_fg:.4f} bbox={bbox_fg}")
    print("wrote", mono_path, f"s={s_mono:.4f}")

    # 3) previews + Android icons
    preview_1024 = "design/icon/preview-1024.png"
    render(main_svg, preview_1024, 1024)
    print("rendered", preview_1024)

    for density, size in SIZES.items():
        icon_path = os.path.join(RES, f"mipmap-{density}", "ic_launcher.png")
        round_path = os.path.join(RES, f"mipmap-{density}", "ic_launcher_round.png")
        fg_png = os.path.join(RES, f"mipmap-{density}", "ic_launcher_foreground.png")
        mono_png = os.path.join(RES, f"mipmap-{density}", "ic_launcher_monochrome.png")
        render(main_svg, icon_path, size)
        render(round_svg, round_path, size)
        render(fg_path, fg_png, FOGG[density])
        render(mono_path, mono_png, FOGG[density])
        print("wrote", icon_path, round_path)

    # 4) previews 48-white / 48-black + 4x upscales
    from PIL import Image
    im48 = Image.open(preview_1024).convert("RGBA").resize((48, 48), Image.LANCZOS)
    for bg_hex, name in [((255, 255, 255), "white"), ((0, 0, 0), "black")]:
        bg = Image.new("RGBA", (48, 48), bg_hex + (255,))
        bg.paste(im48, (0, 0), im48)
        bg.convert("RGB").save(f"design/icon/preview-48-{name}.png")
        bg.convert("RGB").resize((192, 192), Image.LANCZOS).save(f"design/icon/preview-48-{name}@4x.png")
        print(f"wrote design/icon/preview-48-{name}.png")

if __name__ == "__main__":
    main()
