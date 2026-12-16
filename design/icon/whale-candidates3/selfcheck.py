#!/usr/bin/env python3
"""自检：dsh-portal 鲸鱼娘图标（候选 A 落地后）。"""
import os, subprocess
from PIL import Image

ROOT = "."
RES = "android/app/src/main/res"
DESIGN = "design/icon"

def lum(c):
    r, g, b = c[:3]
    def f(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)

def contrast(a, b):
    la, lb = lum(a), lum(b)
    if la < lb: la, lb = lb, la
    return (la + 0.05) / (lb + 0.05)

def check_icon(icon_path, expect_size, label):
    im = Image.open(icon_path)
    ok = im.size == (expect_size, expect_size)
    rgba = im.mode == "RGBA"
    return f"{label} ({icon_path}): size={im.size} RGBA={rgba} match={ok}", im

def main():
    print("=" * 78)
    print("1) 尺寸 / RGBA / 大小正确性（mipmap 全部）")
    print("=" * 78)
    sizes = {"mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216), "xxhdpi": (144, 324), "xxxhdpi": (192, 432)}
    all_ok = True
    for d, (icon_sz, fg_sz) in sizes.items():
        for fname, exp in [("ic_launcher.png", icon_sz), ("ic_launcher_round.png", icon_sz),
                          ("ic_launcher_foreground.png", fg_sz), ("ic_launcher_monochrome.png", fg_sz)]:
            p = f"{RES}/mipmap-{d}/{fname}"
            line, im = check_icon(p, exp, f"mipmap-{d}")
            if "match=True" not in line or not im.mode == "RGBA": all_ok = False
            print(line)
    # round: corners are transparent (circular crop)
    round_im = Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_round.png").convert("RGBA")
    corner_alpha = round_im.getpixel((0, 0))[3]
    print(f"round corner alpha (should be ~0): {corner_alpha}")

    print()
    print("=" * 78)
    print("2) 48px 白底/黑底预览（design/icon/）")
    print("=" * 78)
    for name in ["preview-48-white.png", "preview-48-white@4x.png", "preview-48-black.png", "preview-48-black@4x.png", "preview-1024.png"]:
        p = f"{DESIGN}/{name}"
        im = Image.open(p)
        print(f"{p}: {im.size} {im.mode}")

    print()
    print("=" * 78)
    print("3) 鲸鱼元素 48px 可辨像素占比（fluke+鳍耳+喷水，排除角色身体）")
    print("=" * 78)
    # build whale-only 48px via the candidates3 svg
    whale_svg = "design/icon/whale-candidates3/_whale_only_A.svg"
    subprocess.check_call(["rsvg-convert", "-w", "48", "-h", "48", whale_svg, "-o", "/tmp/_whale48.png"])
    im = Image.open("/tmp/_whale48.png").convert("RGBA")
    a = im.getdata()
    total = 48 * 48
    solid = sum(1 for px in a if px[3] > 30)
    print(f"whale-only 48px: {solid}/{total} = {solid/total*100:.1f}%")

    print()
    print("=" * 78)
    print("4) foreground 安全区（中央 66%，即 bbox 落在 [0.17, 0.83] 范围内）")
    print("=" * 78)
    fg = Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_foreground.png").convert("RGBA")
    bbox = fg.getbbox()
    w, h = fg.size
    print(f"bbox: {bbox} (canvas 0..{w})")
    safe = (0.17 * w, 0.17 * h, 0.83 * w, 0.83 * h)
    print(f"safe zone: ({safe[0]:.0f},{safe[1]:.0f}) .. ({safe[2]:.0f},{safe[3]:.0f})")
    in_safe = bbox[0] >= safe[0] - 1 and bbox[1] >= safe[1] - 1 and bbox[2] <= safe[2] + 1 and bbox[3] <= safe[3] + 1
    print(f"inside safe zone: {in_safe}")

    print()
    print("=" * 78)
    print("5) monochrome 剪影可辨（白色轮廓 + 鲸鱼体/鲸尾形状）")
    print("=" * 78)
    mono = Image.open(f"{RES}/mipmap-xxxhdpi/ic_launcher_monochrome.png").convert("RGBA")
    bbox = mono.getbbox()
    solid = sum(1 for px in mono.getdata() if px[3] > 30)
    print(f"bbox: {bbox}  solid white pixels: {solid}/{w*h} = {solid/(w*h)*100:.1f}%")
    # top strip should have a couple wing bumps + spout hint
    row_top = [mono.getpixel((x, 25)) for x in range(0, w, 12) if mono.getpixel((x, 25))[3] > 30]
    print(f"white pixels in top strip (y=25): {len(row_top)} sampled x-positions across width")

    print()
    print("=" * 78)
    print("6) 对比度（角色/鲸鱼元素 vs 深海蓝背景）")
    print("=" * 78)
    bg = (11, 15, 20)      # #0B0F14
    tail_hi = (61, 139, 224)   # #3D8BE0 (fluke top)
    hair_hi = (191, 230, 255)  # #BFE6FF
    skin = (255, 227, 204)     # #FFE3CC
    white = (247, 251, 255)    # #F7FBFF
    for name, c in [("fluke blue", tail_hi), ("hair light", hair_hi), ("skin", skin), ("white", white)]:
        print(f"{name}: contrast vs #0B0F14 = {contrast(c, bg):.2f}:1")

    print()
    print("=" * 78)
    print("7) 旧稿残留检查（design/icon 下不得有临时 _final/_preview 临时文件）")
    print("=" * 78)
    leftovers = [f for f in os.listdir(DESIGN) if f.startswith("_") or f.endswith(".tmp")]
    print(f"leftover temp files: {leftovers}")

    print()
    print("=" * 78)
    print("ALL CHECKS DONE")
    return all_ok

if __name__ == "__main__":
    ok = main()
    print(f"\nRESULT: {'OK' if ok else 'CHECK SIZES/RGBA FAILED'}")
