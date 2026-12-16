#!/usr/bin/env python3
"""Generate chibi-whale-girl icon candidates (1024 canvas) for dsh-portal."""
import math
import os

SKIN = "#FFE0C7"
NAVY_STROKE = "#0E1B2A"
TORSO = "#1E3A5F"
COLLAR = "#E8F4FF"
COLLAR_TRIM = "#4DA6FF"
GLOW_CYAN = "#4DA6FF"
GLOW_VIOLET = "#8B5CF6"
EYE_DARK = "#12233A"
BLUSH = "#FF9BA8"
SMILE = "#A85C36"
TAIL_DEEP = "#2B6CB0"
BTN_CHEV = "#56BCFF"

FLUKE_D = ("M 0 0 C -20 -2, -44 -16, -56 -44 C -30 -40, -8 -32, 0 -20 "
           "C 8 -32, 30 -40, 56 -44 C 44 -16, 20 -2, 0 0 Z")


def fluke_group(x, y, ang, scale, fill, stroke_w, stroke=NAVY_STROKE):
    return (f'<g transform="translate({x} {y}) rotate({ang})">'
            f'<path transform="scale({scale})" d="{FLUKE_D}" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="{stroke_w}" stroke-linejoin="round"/></g>')


def defs(with_halo=True, round_=False):
    halo_stops = ""
    halo_glow_el = ""
    if with_halo:
        halo_stops = '''<radialGradient id="haloGlow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#4DA6FF" stop-opacity="0.26"/>
      <stop offset="0.55" stop-color="#7E7AFC" stop-opacity="0.14"/>
      <stop offset="1" stop-color="#8B5CF6" stop-opacity="0"/>
    </radialGradient>'''
        halo_glow_el = '''<circle cx="512" cy="490" r="330" fill="url(#haloGlow)"/>
    <circle cx="512" cy="490" r="316" fill="none" stroke="url(#haloRing)" stroke-width="34" opacity="0.14"/>
    <circle cx="512" cy="490" r="316" fill="none" stroke="url(#haloRing)" stroke-width="14" opacity="0.34"/>'''
    # halo ring stroke uses haloRing (linear) — defined always
    clip_def = ('<clipPath id="sq"><circle cx="512" cy="512" r="512"/></clipPath>'
                if round_ else
                '<clipPath id="sq"><rect x="0" y="0" width="1024" height="1024" rx="262" ry="262"/></clipPath>')
    return f'''<defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="0.30" y2="1">
      <stop offset="0" stop-color="#111C2E"/>
      <stop offset="1" stop-color="#0B0F14"/>
    </linearGradient>
    <linearGradient id="hairGrad" gradientUnits="userSpaceOnUse" x1="512" y1="170" x2="512" y2="500">
      <stop offset="0" stop-color="#9FD9FF"/>
      <stop offset="0.45" stop-color="#5FA8E8"/>
      <stop offset="1" stop-color="#1E3A5F"/>
    </linearGradient>
    <linearGradient id="haloRing" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4DA6FF"/>
      <stop offset="1" stop-color="#8B5CF6"/>
    </linearGradient>
    {halo_stops}
    <linearGradient id="tailGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#56BCFF"/>
      <stop offset="1" stop-color="#2B6CB0"/>
    </linearGradient>
    <linearGradient id="flukeGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#7FD4FF"/>
      <stop offset="1" stop-color="#2B6CB0"/>
    </linearGradient>
    {clip_def}
  </defs>''', halo_glow_el


def pose_params(pose):
    return dict(
        tilt=pose.get("tilt", 0.0),
        shift_y=pose.get("shift_y", 0),
        head_rx=pose.get("head_rx", 222),
        head_ry=pose.get("head_ry", 210),
        hair_ry=pose.get("hair_ry", 132),
        eye_dx=pose.get("eye_dx", 0),
        fluke_top_y=pose.get("fluke_top_y", 205),
        fluke_ang=pose.get("fluke_ang", 30),
        fluke_scale=pose.get("fluke_scale", 1.05),
        tail_side=pose.get("tail_side", "right"),
        tail_ang=pose.get("tail_ang", 40),
        tail_scale=pose.get("tail_scale", 2.2),
        tail_off=pose.get("tail_off", 0),
        tail_x=pose.get("tail_x", None),
        tail_y=pose.get("tail_y", 790),
        smile_mode=pose.get("smile_mode", "smile"),
        nose=pose.get("nose", True),
        head_scale=pose.get("head_scale", 1.0),
        halo_r=pose.get("halo_r", 330),
        bust_full=pose.get("bust_full", True),
    )


def torso_path(p, shift_y):
    if p["bust_full"]:
        return (f"M 512 {592 + shift_y}"
                f" C 664 {592 + shift_y}, 752 {648 + shift_y}, 766 {790 + shift_y}"
                f" L 780 1024 L 244 1024 L 258 {790 + shift_y}"
                f" C 272 {648 + shift_y}, 360 {592 + shift_y}, 512 {592 + shift_y} Z")
    # rounded-bottom bust (foreground)
    return (f"M 512 {592 + shift_y}"
            f" C 664 {592 + shift_y}, 752 {648 + shift_y}, 766 {788 + shift_y}"
            f" C 774 {830 + shift_y}, 762 {852 + shift_y}, 726 {858 + shift_y}"
            f" L 298 {858 + shift_y}"
            f" C 262 {852 + shift_y}, 250 {830 + shift_y}, 258 {788 + shift_y}"
            f" C 272 {648 + shift_y}, 360 {592 + shift_y}, 512 {592 + shift_y} Z")


def character_group(p, monochrome=False):
    """Character group in 1024 canvas coords."""
    shift_y = p["shift_y"]
    head_cy = 450 + shift_y
    head_tx = (f'translate(512 {head_cy}) rotate({p["tilt"]}) scale({p["head_scale"]}) '
               f'translate(-512 -{head_cy})')
    tail_x = p["tail_x"] if p["tail_x"] is not None else (750 if p["tail_side"] == "right" else 274)
    tail_y = p["tail_y"] + shift_y
    tail_transform = (f'translate({tail_x + p["tail_off"]} {tail_y}) rotate({p["tail_ang"] * (1 if p["tail_side"] == "right" else -1)}) '
                      f'scale({p["tail_scale"]})')
    head_rx = p["head_rx"]
    head_ry = p["head_ry"]
    hair_ry = p["hair_ry"]
    eye_dx = p["eye_dx"]
    fluke_top_y = p["fluke_top_y"] + shift_y
    fluke_ang = p["fluke_ang"]
    fluke_scale = p["fluke_scale"]

    if p["smile_mode"] == "smile":
        smile_d = f'M 470 {592 + shift_y} Q 512 {620 + shift_y} 554 {592 + shift_y}'
    elif p["smile_mode"] == "smirk":
        smile_d = f'M 470 {598 + shift_y} Q 508 {618 + shift_y} 560 {586 + shift_y}'
    else:
        smile_d = f'M 464 {590 + shift_y} Q 512 {622 + shift_y} 560 {590 + shift_y}'

    fringe = (f'<circle cx="380" cy="{425 + shift_y}" rx="66" ry="56"/>'
              f'<circle cx="512" cy="{418 + shift_y}" rx="74" ry="58"/>'
              f'<circle cx="644" cy="{425 + shift_y}" rx="66" ry="56"/>')
    eyes_l = (f'<ellipse cx="{437 + eye_dx}" cy="{528 + shift_y}" rx="40" ry="44"/>'
              f'<ellipse cx="{427 + eye_dx}" cy="{512 + shift_y}" rx="13" ry="18" fill="#FFFFFF"/>'
              f'<circle cx="{448 + eye_dx}" cy="{546 + shift_y}" r="7" fill="#FFFFFF" opacity="0.85"/>')
    eyes_r = (f'<ellipse cx="{587 + eye_dx}" cy="{528 + shift_y}" rx="40" ry="44"/>'
              f'<ellipse cx="{577 + eye_dx}" cy="{512 + shift_y}" rx="13" ry="18" fill="#FFFFFF"/>'
              f'<circle cx="{598 + eye_dx}" cy="{546 + shift_y}" r="7" fill="#FFFFFF" opacity="0.85"/>')
    nose_el = f'<ellipse cx="512" cy="{566 + shift_y}" rx="7" ry="5" fill="#E8A87C"/>' if p["nose"] else ''
    blush = (f'<ellipse cx="{418 + eye_dx}" cy="{580 + shift_y}" rx="28" ry="15"/>'
             f'<ellipse cx="{606 + eye_dx}" cy="{580 + shift_y}" rx="28" ry="15"/>')

    tofu_tails = (f'<g transform="{tail_transform}"><path d="{FLUKE_D}" stroke-width="6"/></g>')

    if monochrome:
        return f'''<g id="char" fill="#FFFFFF" stroke="#FFFFFF" stroke-linejoin="round">
      <g transform="{tail_transform}"><path d="{FLUKE_D}" stroke-width="6"/></g>
      <path d="{torso_path(p, shift_y)}" stroke-width="12"/>
      <g transform="{head_tx}">
        <ellipse cx="512" cy="{head_cy}" rx="{head_rx}" ry="{head_ry}" stroke-width="10"/>
        <ellipse cx="512" cy="{308 + shift_y}" rx="{head_rx + 16}" ry="{hair_ry}" stroke-width="8"/>
        <g stroke="#FFFFFF" stroke-width="6">{fringe}</g>
        {fluke_group(350, fluke_top_y, -fluke_ang, fluke_scale, "#FFFFFF", 14, "#FFFFFF")}
        {fluke_group(674, fluke_top_y, fluke_ang, fluke_scale, "#FFFFFF", 14, "#FFFFFF")}
      </g>
    </g>'''

    return f'''<g id="char">
      <g transform="{tail_transform}"><path d="{FLUKE_D}" fill="url(#tailGrad)" stroke="{NAVY_STROKE}" stroke-width="4.5" stroke-linejoin="round"/></g>
      <path d="{torso_path(p, shift_y)}" fill="{TORSO}" stroke="{NAVY_STROKE}" stroke-width="12" stroke-linejoin="round"/>
      <path d="M 330 {800 + shift_y} Q 512 {702 + shift_y} 694 {800 + shift_y} L 694 {856 + shift_y} Q 512 {764 + shift_y} 330 {856 + shift_y} Z"
            fill="{COLLAR}" stroke="{COLLAR_TRIM}" stroke-width="5" stroke-linejoin="round"/>
      <path d="M 494 {884 + shift_y} L 514 {900 + shift_y} L 494 {918 + shift_y}" fill="none"
            stroke="{BTN_CHEV}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M 534 {902 + shift_y} L 560 {902 + shift_y}" fill="none"
            stroke="{BTN_CHEV}" stroke-width="8" stroke-linecap="round"/>
      <g transform="{head_tx}">
        <ellipse cx="512" cy="{head_cy}" rx="{head_rx}" ry="{head_ry}" fill="{SKIN}" stroke="{NAVY_STROKE}" stroke-width="10"/>
        <ellipse cx="512" cy="{308 + shift_y}" rx="{head_rx + 16}" ry="{hair_ry}" fill="url(#hairGrad)" stroke="{NAVY_STROKE}" stroke-width="8"/>
        <g fill="url(#hairGrad)">{fringe}</g>
        {fluke_group(350, fluke_top_y, -fluke_ang, fluke_scale, "url(#flukeGrad)", 11)}
        {fluke_group(674, fluke_top_y, fluke_ang, fluke_scale, "url(#flukeGrad)", 11)}
        <g fill="{EYE_DARK}">{eyes_l}</g>
        <g fill="{EYE_DARK}">{eyes_r}</g>
        <g fill="{BLUSH}" opacity="0.6">{blush}</g>
        {nose_el}
        <path d="{smile_d}" fill="none" stroke="{SMILE}" stroke-width="9" stroke-linecap="round"/>
      </g>
    </g>'''


def candidate_svg(pose, round_=False):
    p = pose_params(pose)
    defs_xml, halo_glow_el = defs(with_halo=True, round_=round_)
    inner_ring = ('<circle cx="512" cy="512" r="498" fill="none" stroke="#4DA6FF" stroke-opacity="0.16" stroke-width="6"/>'
                  if round_ else
                  '<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="none" stroke="#4DA6FF" stroke-opacity="0.18" stroke-width="6"/>')
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  {defs_xml}
  <g clip-path="url(#sq)">
    <rect width="1024" height="1024" fill="url(#bgGrad)"/>
    {halo_glow_el}
    {character_group(p, monochrome=False)}
    {inner_ring}
  </g>
</svg>'''


def _safe_zone_transform(p, target_radius=32.5, margin=1.2):
    shift_y = p["shift_y"]
    head_cy = 450 + shift_y
    head_ry = p["head_ry"]
    head_rx = p["head_rx"]
    tail_x = p["tail_x"] if p["tail_x"] is not None else (750 if p["tail_side"] == "right" else 274)
    tail_y = p["tail_y"] + shift_y
    tail_half = 60 * p["tail_scale"]
    bb_x0 = min(258, tail_x - tail_half) if p["tail_side"] == "left" else 258
    bb_x1 = max(766, tail_x + tail_half) if p["tail_side"] == "right" else 766
    bb_x0 = min(bb_x0, 512 - head_rx - 40)
    bb_x1 = max(bb_x1, 512 + head_rx + 40)
    fluke_top_y = p["fluke_top_y"] + shift_y
    bb_y0 = min(fluke_top_y - 58 * p["fluke_scale"], head_cy - head_ry - 40)
    bb_y1 = 862 if not p["bust_full"] else 1024
    corners = [(bb_x0, bb_y0), (bb_x1, bb_y0), (bb_x0, bb_y1), (bb_x1, bb_y1)]
    max_d = max(math.hypot(cx - 512, cy - 512) for cx, cy in corners)
    bb_cx = (bb_x0 + bb_x1) / 2
    bb_cy = (bb_y0 + bb_y1) / 2
    s = (target_radius - margin) / max_d
    s = min(s, 1.0)
    tx = 54 - s * bb_cx
    ty = 54 - s * bb_cy
    return s, tx, ty, (bb_x0, bb_y0, bb_x1, bb_y1)


def foreground_svg(pose):
    p = pose_params(pose)
    p["bust_full"] = False
    s, tx, ty, bbox = _safe_zone_transform(p, 32.5, 1.2)
    defs_xml, _ = defs(with_halo=False)
    return (f'''<svg xmlns="http://www.w3.org/2000/svg" width="108" height="108" viewBox="0 0 108 108">
  {defs_xml}
  <g transform="translate({tx:.4f} {ty:.4f}) scale({s:.6f})">
    {character_group(p, monochrome=False)}
  </g>
</svg>'''), s, tx, ty, bbox


def monochrome_svg(pose):
    p = pose_params(pose)
    p["bust_full"] = False
    s, tx, ty, bbox = _safe_zone_transform(p, 32.5, 1.2)
    return (f'''<svg xmlns="http://www.w3.org/2000/svg" width="108" height="108" viewBox="0 0 108 108">
  <g transform="translate({tx:.4f} {ty:.4f}) scale({s:.6f})">
    {character_group(p, monochrome=True)}
  </g>
</svg>'''), s, tx, ty, bbox


POSE_A = dict(tilt=0.0, eye_dx=0, tail_side="right", tail_ang=40, tail_scale=2.2, tail_x=750, tail_y=790,
              smile_mode="smile", nose=True, fluke_ang=30, fluke_top_y=205, fluke_scale=1.05,
              hair_ry=132, halo_r=330, shift_y=0, head_scale=1.0, bust_full=True)
POSE_B = dict(tilt=-4.0, eye_dx=-8, tail_side="left", tail_ang=40, tail_scale=2.2, tail_x=274, tail_y=790,
              smile_mode="smirk", nose=True, fluke_ang=20, fluke_top_y=195, fluke_scale=1.12,
              hair_ry=142, halo_r=330, shift_y=6, head_scale=1.0, bust_full=True)
POSE_C = dict(tilt=0.0, eye_dx=0, tail_side="right", tail_ang=44, tail_scale=2.35, tail_x=750, tail_y=795,
              smile_mode="happy", nose=True, fluke_ang=34, fluke_top_y=195, fluke_scale=0.85,
              hair_ry=140, halo_r=350, shift_y=-6, head_scale=1.12, bust_full=True)


def main():
    import argparse
    outdir = os.path.join("design", "icon", "whale-candidates")
    os.makedirs(outdir, exist_ok=True)
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-main", default="design/icon/ic_launcher.svg")
    parser.add_argument("--out-fg", default="design/icon/ic_launcher_foreground.svg")
    parser.add_argument("--out-mono", default="design/icon/ic_launcher_monochrome.svg")
    parser.add_argument("--pose", default="A")
    parser.add_argument("--candidates-only", action="store_true")
    args = parser.parse_args()

    poses = {"A": POSE_A, "B": POSE_B, "C": POSE_C}
    for name, pose in poses.items():
        svg = candidate_svg(pose)
        out = os.path.join(outdir, f"candidate-{name}.svg")
        with open(out, "w") as f:
            f.write(svg)
        print("wrote", out, len(svg), "bytes")

    if args.candidates_only:
        return

    p = poses[args.pose]
    with open(args.out_main, "w") as f:
        f.write(candidate_svg(p))
    print("wrote", args.out_main)

    fg_svg, s_fg, tx_fg, ty_fg, bbox_fg = foreground_svg(p)
    with open(args.out_fg, "w") as f:
        f.write(fg_svg)
    print("wrote", args.out_fg, f"scale={s_fg:.4f} tx={tx_fg:.2f} ty={ty_fg:.2f} bbox={bbox_fg}")

    mono_svg, s_mono, tx_mono, ty_mono, bbox_mono = monochrome_svg(p)
    with open(args.out_mono, "w") as f:
        f.write(mono_svg)
    print("wrote", args.out_mono, f"scale={s_mono:.4f} tx={tx_mono:.2f} ty={ty_mono:.2f} bbox={bbox_mono}")


if __name__ == "__main__":
    main()
