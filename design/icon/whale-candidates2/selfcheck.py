#!/usr/bin/env python3
from PIL import Image
import os, glob

def lum(c):
    r, g, b = c[0]/255, c[1]/255, c[2]/255
    def f(x): return x/12.92 if x <= 0.03928 else ((x+0.055)/1.055)**2.4
    return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b)

def contrast(c1, c2):
    l1, l2 = lum(c1), lum(c2)
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)

def alpha_bbox(img):
    alpha = img.getchannel("A")
    bbox = alpha.getbbox()
    return bbox, (img.size[0] - bbox[0] - bbox[2]) # etc

BG_TOP = (17, 28, 46)     # #111C2E
BG_BOT = (11, 15, 20)     # #0B0F14
SKIN = (255, 227, 204)    # #FFE3CC
HAIR_HI = (191, 230, 255) # #BFE6FF
HAIR_MID = (77, 166, 255) # #4DA6FF
MAID = (247, 251, 255)    # #F7FBFF
TAIL = (47, 127, 216)     # #2F7FD8
DRESS = (30, 58, 138)     # #1E3A8A

print("== mipmap files ==")
for d in ["mdpi","hdpi","xhdpi","xxhdpi","xxxhdpi"]:
    for f in sorted(glob.glob(f"android/app/src/main/res/mipmap-{d}/*.png")):
        im = Image.open(f)
        print(f"  {f}  {im.size} {im.mode}")

print("\n== foreground safe zone (66% central) ==")
for sz in [108, 162, 216, 324, 432]:
    d = {108:"mdpi",162:"hdpi",216:"xhdpi",324:"xxhdpi",432:"xxxhdpi"}[sz]
    im = Image.open(f"android/app/src/main/res/mipmap-{d}/ic_launcher_foreground.png")
    bbox = im.getchannel("A").getbbox()
    x0, y0, x1, y1 = bbox
    w, h = x1-x0, y1-y0
    frac_w = w / im.size[0]
    frac_h = h / im.size[1]
    cx = (x0+x1)/2; cy = (y0+y1)/2
    print(f"  mipmap-{d}  {im.size[0]}px  bbox={bbox}  w={w}({frac_w:.1%}) h={h}({frac_h:.1%})  center=({cx:.1f},{cy:.1f}) vs ({im.size[0]/2})")
    safe_w = 0.66 * im.size[0]
    ok = w <= safe_w * 1.02 and h <= safe_w * 1.02
    print(f"    safe-zone limit {safe_w:.0f}px both axes -> {'OK' if ok else 'FAIL'}")

print("\n== contrast vs background ==")
checks = [
    ("skin #FFE3CC vs bg", SKIN, BG_BOT),
    ("hair hi #BFE6FF vs bg", HAIR_HI, BG_BOT),
    ("hair mid #4DA6FF vs bg", HAIR_MID, BG_BOT),
    ("white maid #F7FBFF vs bg", MAID, BG_BOT),
    ("tail #2F7FD8 vs bg", TAIL, BG_BOT),
    ("dress #1E3A8A vs bg", DRESS, BG_BOT),
    ("skin vs hair lo #1E3A8A", SKIN, (30, 58, 138)),
    ("maid vs hair lo", MAID, (30, 58, 138)),
]
for name, c1, c2 in checks:
    r = contrast(c1, c2)
    print(f"  {name}: {r:.2f}:1  {'OK' if r >= 3.0 else 'LOW'}")

print("\n== monochrome recognizability: alpha bbox ==")
for sz in [108, 216, 432]:
    d = {108:"mdpi",216:"xhdpi",432:"xxxhdpi"}[sz]
    im = Image.open(f"android/app/src/main/res/mipmap-{d}/ic_launcher_monochrome.png")
    bbox = im.getchannel("A").getbbox()
    w = bbox[2]-bbox[0]; h = bbox[3]-bbox[1]
    frac = w / im.size[0]
    print(f"  {d}: {im.size[0]}px  bbox={bbox}  w({frac:.1%}) h({(bbox[3]-bbox[1])/im.size[1]:.1%})")

print("\n== preview files ==")
for f in ["design/icon/preview-1024.png","design/icon/preview-48-white.png","design/icon/preview-48-black.png",
          "design/icon/preview-48-white@4x.png","design/icon/preview-48-black@4x.png"]:
    im = Image.open(f)
    print(f"  {f}  {im.size} {im.mode}")
