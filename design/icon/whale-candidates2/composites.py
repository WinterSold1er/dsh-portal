#!/usr/bin/env python3
"""Compose 48px previews on white/black backgrounds + 4x variants."""
import subprocess, sys
from PIL import Image

HERE = "design/icon/whale-candidates2"
for mood in ["A", "B", "C"]:
    src = f"{HERE}/preview-{mood}-48.png"
    for bg_name, bg_color in [("white", (255, 255, 255, 255)), ("black", (0, 0, 0, 255))]:
        icon = Image.open(src).convert("RGBA")
        canvas = Image.new("RGB", (48, 48), bg_color)
        canvas.paste(icon, (0, 0), icon)
        canvas.save(f"{HERE}/preview-{mood}-48-{bg_name}.png")
        big = canvas.resize((192, 192), Image.LANCZOS)
        big.save(f"{HERE}/preview-{mood}-48-{bg_name}@4x.png")
print("composites done")
