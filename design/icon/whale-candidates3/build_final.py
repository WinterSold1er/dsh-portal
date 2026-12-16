#!/usr/bin/env python3
"""Build final whale-girl icon assets for dsh-portal (from candidate A)."""
import os, subprocess, sys
from PIL import Image, ImageDraw
import importlib.util

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))  # workspace root
CAND = "design/icon/whale-candidates3"
RES = "android/app/src/main/res"
DESIGN = "design/icon"

def render(svg_path, png_path, width=1024):
    subprocess.check_call(["rsvg-convert", "-w", str(width), "-h", str(width), svg_path, "-o", png_path])

def main():
    os.chdir(ROOT)
    spec = importlib.util.spec_from_file_location("gen", f"{CAND}/gen.py")
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)

    # --- final SVGs (candidate A = chosen)
    final_svg = f"{DESIGN}/ic_launcher.svg"
    fg_svg = f"{CAND}/final-foreground.svg"
    mono_svg = f"{CAND}/final-monochrome.svg"
    os.makedirs(CAND, exist_ok=True)
    with open(final_svg, "w") as f:
        f.write(gen.candidate_svg("A"))
    with open(fg_svg, "w") as f:
        f.write(gen.foreground_svg("A"))
    with open(mono_svg, "w") as f:
        f.write(gen.monochrome_svg("A"))
    with open(f"{DESIGN}/ic_launcher_foreground.svg", "w") as f:
        f.write(gen.foreground_svg("A"))
    with open(f"{DESIGN}/ic_launcher_monochrome.svg", "w") as f:
        f.write(gen.monochrome_svg("A"))
    # round keeps the same source design; circular crop applied at export time
    with open(f"{DESIGN}/ic_launcher_round.svg", "w") as f:
        f.write(gen.candidate_svg("A"))

    # --- render masters
    full = f"{CAND}/_final_1024.png"
    render(final_svg, full, 1024)
    full_img = Image.open(full).convert("RGBA")

    fg = f"{CAND}/_final_fg_1024.png"
    render(fg_svg, fg, 1024)
    fg_img = Image.open(fg).convert("RGBA")

    mono = f"{CAND}/_final_mono_1024.png"
    render(mono_svg, mono, 1024)
    mono_img = Image.open(mono).convert("RGBA")

    # --- android resources
    sizes = [("mdpi", 48, 108), ("hdpi", 72, 162), ("xhdpi", 96, 216), ("xxhdpi", 144, 324), ("xxxhdpi", 192, 432)]
    for d, icon_sz, fg_sz in sizes:
        folder = f"{RES}/mipmap-{d}"
        icon_img = full_img.resize((icon_sz, icon_sz), Image.LANCZOS)
        icon_img.save(f"{folder}/ic_launcher.png")
        # round crop (circle alpha mask)
        round_img = icon_img.copy()
        mask = Image.new("L", (icon_sz, icon_sz), 0)
        dr = ImageDraw.Draw(mask)
        dr.ellipse((0, 0, icon_sz, icon_sz), fill=255)
        round_img.putalpha(Image.composite(round_img.getchannel("A"), Image.new("L", (icon_sz, icon_sz), 0), mask))
        round_img.save(f"{folder}/ic_launcher_round.png")
        fg_img.resize((fg_sz, fg_sz), Image.LANCZOS).save(f"{folder}/ic_launcher_foreground.png")
        mono_img.resize((fg_sz, fg_sz), Image.LANCZOS).save(f"{folder}/ic_launcher_monochrome.png")

    # --- design/icon previews (root)
    full_img.save(f"{DESIGN}/preview-1024.png")
    w192 = full_img.resize((192, 192), Image.LANCZOS)
    w48 = full_img.resize((48, 48), Image.LANCZOS)
    w48_bg = w48.convert("RGBA")
    for bg_color, name in [((255, 255, 255), "white"), ((0, 0, 0), "black")]:
        bg = Image.new("RGB", (48, 48), bg_color)
        bg.paste(w48, (0, 0), w48_bg)
        bg.save(f"{DESIGN}/preview-48-{name}.png")
        bg.resize((192, 192), Image.LANCZOS).save(f"{DESIGN}/preview-48-{name}@4x.png")
    w192_white = Image.new("RGB", (192, 192), (255, 255, 255))
    w192_white.paste(w192, (0, 0), w192.convert("RGBA"))
    w192_white.save(f"{DESIGN}/preview-192-white.png")
    w192_black = Image.new("RGB", (192, 192), (0, 0, 0))
    w192_black.paste(w192, (0, 0), w192.convert("RGBA"))
    w192_black.save(f"{DESIGN}/preview-192-black.png")
    print("final build done")

if __name__ == "__main__":
    main()
