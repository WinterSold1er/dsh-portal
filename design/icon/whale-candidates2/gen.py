#!/usr/bin/env python3
"""原创 鲸鱼娘 Q 版图标生成器（dsh-portal）。三候选 + foreground/monochrome 变体。"""
import os, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
CANVAS = 1024

SKIN = "#FFE3CC"
OUTLINE = "#0E1B2A"
HAIR_MID = "#4DA6FF"
HAIR_LO = "#1E3A8A"
DRESS_HI = "#1E3A8A"
DRESS_LO = "#0E1B2A"
MAID = "#F7FBFF"
MAID_LINE = "#A8BFD8"
BROW = "#5A3A22"
TILT = {"A": 0, "B": 7, "C": 0}

def scallop_edge(x0, x1, y, sag, step):
    seg = []
    x = x0
    while x < x1 - 0.5:
        nx = min(x + step, x1)
        seg.append(f"Q {(x+nx)/2:.1f} {y + 2*sag:.1f} {nx:.1f} {y:.1f}")
        x = nx
    return " ".join(seg)

def lock(x, top_y, tip_y, half_w, shift=6):
    left = x - half_w
    right = x + half_w
    tip_x = x + shift
    return (f"M {left:.1f} {top_y} "
            f"C {left:.1f} {(top_y+tip_y)/2:.1f}, {tip_x - 5:.1f} {tip_y - 15:.1f}, {tip_x:.1f} {tip_y:.1f} "
            f"C {tip_x + 11:.1f} {tip_y - 15:.1f}, {right:.1f} {(top_y+tip_y)/2:.1f}, {right:.1f} {top_y:.1f} Z")

def build_svg(mood, foreground=False, monochrome=False):
    mono = monochrome
    fg = foreground
    W = "#FFFFFF" if mono else None

    def stroke(col=OUTLINE, w=8):
        return '' if mono else f'stroke="{col}" stroke-width="{w}" stroke-linejoin="round" stroke-linecap="round"'

    def tail():
        left = ('M 424 772 C 270 796, 124 858, 56 930 C 116 972, 252 992, 400 1000 '
                'C 412 1001, 424 940, 424 772 Z')
        right = ('M 600 772 C 754 796, 900 858, 968 930 C 908 972, 772 992, 624 1000 '
                 'C 612 1001, 600 940, 600 772 Z')
        groove_l = 'M 360 834 C 260 850, 180 890, 120 925'
        groove_r = 'M 664 834 C 764 850, 844 890, 904 925'
        sheen_l = 'M 330 838 C 246 852, 170 890, 118 920'
        sheen_r = 'M 694 838 C 778 852, 854 890, 906 920'
        if mono:
            return f'<path d="{left}" fill="{W}"/><path d="{right}" fill="{W}"/>'
        return (f'<path d="{left}" fill="url(#tailGrad)" {stroke(OUTLINE, 10)}/>'
                f'<path d="{right}" fill="url(#tailGrad)" {stroke(OUTLINE, 10)}/>'
                f'<path d="{groove_l}" fill="none" stroke="#123E73" stroke-width="7" stroke-linecap="round"/>'
                f'<path d="{groove_r}" fill="none" stroke="#123E73" stroke-width="7" stroke-linecap="round"/>'
                f'<path d="{sheen_l}" fill="none" stroke="#8FC6FF" stroke-width="5" stroke-linecap="round" opacity="0.55"/>'
                f'<path d="{sheen_r}" fill="none" stroke="#8FC6FF" stroke-width="5" stroke-linecap="round" opacity="0.55"/>')

    def ear_fins():
        left = ('M 302 442 C 244 410, 172 410, 138 452 '
                'C 174 482, 240 492, 300 480 Z')
        right = ('M 722 442 C 780 410, 852 410, 886 452 '
                 'C 850 482, 784 492, 724 480 Z')
        groove_l = 'M 152 448 C 205 430, 254 436, 296 456'
        groove_r = 'M 872 448 C 819 430, 770 436, 728 456'
        if mono:
            return f'<path d="{left}" fill="{W}"/><path d="{right}" fill="{W}"/>'
        return (f'<path d="{left}" fill="{HAIR_MID}" {stroke(OUTLINE, 8)}/>'
                f'<path d="{right}" fill="{HAIR_MID}" {stroke(OUTLINE, 8)}/>'
                f'<path d="{groove_l}" fill="none" stroke="{HAIR_LO}" stroke-width="6" stroke-linecap="round"/>'
                f'<path d="{groove_r}" fill="none" stroke="{HAIR_LO}" stroke-width="6" stroke-linecap="round"/>')

    def torso():
        dress = ('M 292 1012 L 292 806 C 292 696, 376 652, 512 652 '
                 'C 648 652, 732 696, 732 806 L 732 1012 Z')
        scallop_s = scallop_edge(404, 620, 812, 11, 52)
        apron = ('M 398 1012 L 404 812 ' + scallop_s + ' L 628 1012 Z')
        if mono:
            return (f'<path d="{dress}" fill="{W}"/>'
                    f'<ellipse cx="330" cy="770" rx="42" ry="40" fill="{W}"/>'
                    f'<ellipse cx="694" cy="770" rx="42" ry="40" fill="{W}"/>'
                    f'<path d="{apron}" fill="{W}"/>')
        return (f'<path d="{dress}" fill="url(#dressGrad)" stroke="{OUTLINE}" stroke-width="9" stroke-linejoin="round"/>'
                f'<path d="{dress}" fill="none" stroke="#4DA6FF" stroke-opacity="0.35" stroke-width="4" stroke-linejoin="round"/>'
                f'<ellipse cx="330" cy="770" rx="42" ry="40" fill="url(#dressGrad)" stroke="{OUTLINE}" stroke-width="9"/>'
                f'<ellipse cx="694" cy="770" rx="42" ry="40" fill="url(#dressGrad)" stroke="{OUTLINE}" stroke-width="9"/>'
                f'<path d="{apron}" fill="{MAID}" stroke="{MAID_LINE}" stroke-width="5" stroke-linejoin="round"/>')

    def collar():
        collar = ('M 428 670 Q 512 634 596 670 Q 512 694 428 670 Z')
        if mono:
            return ''  # keep monochrome silhouette continuous at the neck
        return f'<path d="{collar}" fill="{MAID}" stroke="{MAID_LINE}" stroke-width="5" stroke-linejoin="round"/>'

    def neck():
        if mono:
            return f'<path d="M 482 596 L 542 596 L 540 656 L 484 656 Z" fill="{W}"/>'
        return f'<path d="M 482 596 L 542 596 L 540 656 L 484 656 Z" fill="{SKIN}" stroke="{OUTLINE}" stroke-width="6" stroke-linejoin="round"/>'

    def hair_back():
        hair = ('M 324 332 '
                'C 228 384, 222 510, 254 622 '
                'C 268 690, 330 722, 398 724 '
                'C 428 725, 444 700, 452 662 '
                'C 460 628, 490 612, 512 612 '
                'C 534 612, 564 628, 572 662 '
                'C 580 700, 596 725, 626 724 '
                'C 694 722, 756 690, 770 622 '
                'C 800 510, 794 384, 698 332 '
                'C 682 232, 606 178, 512 178 '
                'C 418 178, 342 232, 324 332 Z')
        if mono:
            # fill the center notch at the neck so the silhouette is continuous
            return f'<path d="{hair}" fill="{W}"/><ellipse cx="512" cy="610" rx="88" ry="28" fill="{W}"/>'
        return (f'<path d="{hair}" fill="url(#hairGrad)" stroke="{OUTLINE}" stroke-width="8" stroke-linejoin="round"/>'
                f'<path d="M 262 552 C 252 636, 288 692, 352 712" fill="none" stroke="{HAIR_LO}" stroke-width="7" stroke-opacity="0.5" stroke-linecap="round"/>'
                f'<path d="M 760 552 C 770 636, 736 692, 672 712" fill="none" stroke="{HAIR_LO}" stroke-width="7" stroke-opacity="0.5" stroke-linecap="round"/>')

    def head():
        if mono:
            return f'<ellipse cx="512" cy="425" rx="195" ry="186" fill="{W}"/>'
        return f'<ellipse cx="512" cy="425" rx="195" ry="186" fill="{SKIN}" stroke="{OUTLINE}" stroke-width="9"/>'

    def brows():
        if mono: return ''
        return (f'<path d="M 384 400 Q 430 382 466 400" fill="none" stroke="{BROW}" stroke-width="6" stroke-linecap="round"/>'
                f'<path d="M 558 400 Q 594 382 630 400" fill="none" stroke="{BROW}" stroke-width="6" stroke-linecap="round"/>')

    def eyeshadow():
        if mono or mood == "B": return ''
        return (f'<ellipse cx="428" cy="430" rx="40" ry="13" fill="#F0A8C8" opacity="0.32"/>'
                f'<ellipse cx="596" cy="430" rx="40" ry="13" fill="#F0A8C8" opacity="0.32"/>')

    def eyes():
        if mono: return ''
        if mood == "B":
            return (f'<path d="M 394 468 Q 428 490 460 468" fill="none" stroke="{OUTLINE}" stroke-width="9" stroke-linecap="round"/>'
                    f'<path d="M 564 468 Q 596 490 628 468" fill="none" stroke="{OUTLINE}" stroke-width="9" stroke-linecap="round"/>'
                    f'<path d="M 394 468 Q 428 484 460 468" fill="none" stroke="{HAIR_MID}" stroke-width="3" stroke-linecap="round" opacity="0.6"/>'
                    f'<path d="M 564 468 Q 596 484 628 468" fill="none" stroke="{HAIR_MID}" stroke-width="3" stroke-linecap="round" opacity="0.6"/>')
        if mood == "C":
            return (f'<g><ellipse cx="428" cy="474" rx="38" ry="50" fill="{MAID}" stroke="{OUTLINE}" stroke-width="7"/>'
                    f'<path d="M 393 448 Q 428 430 463 448 L 463 462 Q 428 448 393 462 Z" fill="{HAIR_MID}"/>'
                    f'<ellipse cx="428" cy="496" rx="20" ry="16" fill="url(#eyeGrad)"/>'
                    f'<circle cx="421" cy="489" r="7" fill="#FFFFFF"/></g>'
                    f'<g><ellipse cx="596" cy="474" rx="38" ry="50" fill="{MAID}" stroke="{OUTLINE}" stroke-width="7"/>'
                    f'<path d="M 558 448 Q 596 430 634 448 L 634 462 Q 596 448 558 462 Z" fill="{HAIR_MID}"/>'
                    f'<ellipse cx="596" cy="496" rx="20" ry="16" fill="url(#eyeGrad)"/>'
                    f'<circle cx="589" cy="489" r="7" fill="#FFFFFF"/></g>')
        return (f'<ellipse cx="428" cy="472" rx="38" ry="50" fill="url(#eyeGrad)" stroke="{OUTLINE}" stroke-width="8"/>'
                f'<ellipse cx="596" cy="472" rx="38" ry="50" fill="url(#eyeGrad)" stroke="{OUTLINE}" stroke-width="8"/>'
                f'<circle cx="417" cy="450" r="15" fill="#FFFFFF"/>'
                f'<circle cx="585" cy="450" r="15" fill="#FFFFFF"/>'
                f'<circle cx="443" cy="488" r="8" fill="#FFFFFF" opacity="0.9"/>'
                f'<circle cx="611" cy="488" r="8" fill="#FFFFFF" opacity="0.9"/>')

    def lashes():
        if mono or mood == "B": return ''
        w = 7 if mood == "C" else 9
        return (f'<path d="M 394 452 Q 428 430 462 452" fill="none" stroke="{OUTLINE}" stroke-width="{w}" stroke-linecap="round"/>'
                f'<path d="M 560 452 Q 596 430 630 452" fill="none" stroke="{OUTLINE}" stroke-width="{w}" stroke-linecap="round"/>')

    def nose():
        if mono: return ''
        return f'<ellipse cx="512" cy="516" rx="6" ry="5" fill="#E8A87C"/>'

    def blush():
        if mono: return ''
        return (f'<ellipse cx="394" cy="538" rx="32" ry="14" fill="#FF9BA8" opacity="0.55"/>'
                f'<ellipse cx="630" cy="538" rx="32" ry="14" fill="#FF9BA8" opacity="0.55"/>')

    def mouth():
        if mono: return ''
        if mood == "B":
            return (f'<path d="M 486 558 Q 512 580 538 558" fill="none" stroke="#B4552F" stroke-width="7" stroke-linecap="round"/>')
        if mood == "C":
            return (f'<path d="M 486 560 Q 512 568 538 552" fill="none" stroke="#B4552F" stroke-width="7" stroke-linecap="round"/>'
                    f'<path d="M 532 557 L 545 553 L 541 568 Z" fill="#FFFFFF" stroke="#B4552F" stroke-width="2.5" stroke-linejoin="round"/>')
        return (f'<path d="M 484 556 Q 512 578 540 556" fill="none" stroke="#B4552F" stroke-width="7" stroke-linecap="round"/>'
                f'<path d="M 535 556 L 547 556 L 541 570 Z" fill="#FFFFFF" stroke="#B4552F" stroke-width="2.5" stroke-linejoin="round"/>')

    def bangs():
        band = ('M 322 392 '
                'C 338 278, 428 240, 512 240 '
                'C 596 240, 686 278, 702 392 '
                'L 700 406 L 324 406 Z')
        if mood == "C":
            locks = [(368, 380, 428, 26), (440, 386, 448, 30), (520, 392, 452, 30), (610, 386, 440, 28), (678, 380, 424, 24)]
        else:
            locks = [(362, 382, 434, 26), (438, 388, 452, 30), (512, 394, 472, 32), (588, 388, 452, 30), (664, 382, 434, 26)]
        if mono:
            return f'<path d="{band}" fill="{W}"/>' + ''.join(f'<path d="{lock(*l)}" fill="{W}"/>' for l in locks)
        locks_paths = ''.join(f'<path d="{lock(*l)}" fill="url(#hairGrad)" stroke="{OUTLINE}" stroke-width="7" stroke-linejoin="round"/>' for l in locks)
        return (f'<path d="{band}" fill="url(#hairGrad)" stroke="{OUTLINE}" stroke-width="8" stroke-linejoin="round"/>'
                + locks_paths
                + f'<path d="M 362 336 C 420 292, 606 292, 662 336" fill="none" stroke="#E8F6FF" stroke-width="13" stroke-linecap="round" opacity="0.42"/>')

    def ahoge():
        if mono:
            return f'<path d="M 508 228 C 522 138, 610 100, 668 104" fill="none" stroke="{W}" stroke-width="20" stroke-linecap="round"/>'
        return (f'<path d="M 508 228 C 522 138, 610 100, 668 104" fill="none" stroke="{OUTLINE}" stroke-width="20" stroke-linecap="round"/>'
                f'<path d="M 508 228 C 522 138, 610 100, 668 104" fill="none" stroke="url(#hairGrad)" stroke-width="13" stroke-linecap="round"/>'
                f'<path d="M 514 218 C 530 152, 596 122, 650 118" fill="none" stroke="#E8F6FF" stroke-width="4" stroke-linecap="round" opacity="0.75"/>')

    def headdress():
        # white cap body
        top = ('M 306 318 '
               'C 314 210, 410 160, 512 160 '
               'C 614 160, 710 210, 718 318 '
               'L 306 318 Z')
        # scalloped lace band directly below the cap edge (right-to-left)
        lace = ""
        x = 718
        while x > 306:
            nx = max(x - 58, 306)
            lace += f" Q {(x+nx)/2:.1f} 348 {nx:.1f} 318"
            x = nx
        band = "M 306 318 L 306 318" + lace + " L 718 318 Z"
        # actually draw band as its own shape: top straight, bottom scalloped
        lace_band = "M 306 316 " + scallop_edge(306, 718, 318, 10, 58) + " Z"
        if mono:
            return f'<path d="{top}" fill="{W}"/><path d="{lace_band}" fill="{W}"/>'
        bow = (f'<g stroke="{MAID_LINE}" stroke-width="4" stroke-linejoin="round">'
               f'<path d="M 512 236 C 486 208, 456 210, 452 236 C 456 262, 486 260, 512 246 Z" fill="#FFFFFF"/>'
               f'<path d="M 512 236 C 538 208, 568 210, 572 236 C 568 262, 538 260, 512 246 Z" fill="#FFFFFF"/>'
               f'<circle cx="512" cy="240" r="10" fill="#E5EFFB"/></g>')
        return (f'<path d="{top}" fill="{MAID}" stroke="{MAID_LINE}" stroke-width="7" stroke-linejoin="round"/>'
                f'<path d="{lace_band}" fill="{MAID}" stroke="{MAID_LINE}" stroke-width="5" stroke-linejoin="round"/>'
                + bow)

    def extra_egg():
        if mono or mood != "A": return ''
        return ('<g fill="none" stroke="#1E3A8A" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity="0.85">'
                '<path d="M 470 872 L 492 886 L 470 900"/>'
                '<path d="M 502 902 L 546 902"/></g>')

    def extra_b():
        if mono or mood != "B": return ''
        return ('<g fill="#FFFFFF" opacity="0.5">'
                '<ellipse cx="856" cy="730" rx="11" ry="7"/>'
                '<ellipse cx="876" cy="704" rx="7" ry="5" opacity="0.6"/></g>')

    def extra_c():
        if mono or mood != "C": return ''
        return ('<g fill="#FFF3B0" opacity="0.9">'
                '<path d="M 858 690 L 864 714 L 888 720 L 864 726 L 858 750 L 852 726 L 828 720 L 852 714 Z"/>'
                '<path d="M 158 758 L 162 776 L 180 780 L 162 784 L 158 802 L 154 784 L 136 780 L 154 776 Z"/>'
                '</g>')

    parts = [
        tail(),
        ear_fins(),
        torso(),
        hair_back(),
        neck(),
        head(),
    ]
    if not mono:
        parts += [brows(), eyeshadow(), eyes(), nose(), blush(), mouth(), lashes()]
    parts += [bangs(), ahoge(), headdress(), extra_egg(), extra_b(), extra_c(), collar()]
    chars = "".join(parts)

    tilt = TILT[mood]
    if fg or mono:
        inner = '<g transform="translate(512 512) scale(0.62) translate(-512 -512)">'
        if tilt:
            inner += f'<g transform="rotate({tilt} 512 540)">'
        inner += chars
        if tilt:
            inner += '</g>'
        inner += '</g>'
    else:
        inner = (f'<g transform="rotate({tilt} 512 540)">' if tilt else '<g>') + chars + '</g>'

    defs = ""
    if not mono:
        defs = ('<linearGradient id="bgGrad" x1="0" y1="0" x2="0.30" y2="1">'
                '<stop offset="0" stop-color="#111C2E"/><stop offset="1" stop-color="#0B0F14"/></linearGradient>'
                '<radialGradient id="glowGrad" cx="0.5" cy="0.42" r="0.55">'
                '<stop offset="0" stop-color="#2F7FD8" stop-opacity="0.32"/>'
                '<stop offset="1" stop-color="#2F7FD8" stop-opacity="0"/></radialGradient>'
                '<linearGradient id="hairGrad" x1="0" y1="0" x2="0.25" y2="1">'
                '<stop offset="0" stop-color="#BFE6FF"/><stop offset="0.55" stop-color="#4DA6FF"/><stop offset="1" stop-color="#1E3A8A"/></linearGradient>'
                '<linearGradient id="tailGrad" x1="0" y1="0" x2="0" y2="1">'
                '<stop offset="0" stop-color="#2F7FD8"/><stop offset="1" stop-color="#1B4E8A"/></linearGradient>'
                '<linearGradient id="dressGrad" x1="0" y1="0" x2="0" y2="1">'
                '<stop offset="0" stop-color="#28457F"/><stop offset="1" stop-color="#12203E"/></linearGradient>'
                '<linearGradient id="eyeGrad" x1="0" y1="0" x2="0" y2="1">'
                '<stop offset="0" stop-color="#63B3FF"/><stop offset="1" stop-color="#1E3A8A"/></linearGradient>')

    bg = ""
    if not fg and not mono:
        bg = ('<g>'
              '<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="url(#bgGrad)"/>'
              '<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="url(#glowGrad)"/>'
              '<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="none" stroke="#4DA6FF" stroke-opacity="0.14" stroke-width="6"/>'
              '</g>')

    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">'
            f'<defs>{defs}</defs>{bg}{inner}</svg>')

def write_svg(mood, out_path, foreground=False, monochrome=False):
    with open(out_path, "w") as f:
        f.write(build_svg(mood, foreground, monochrome))

def render_png(svg_path, png_path, width=1024):
    subprocess.check_call(["rsvg-convert", "-w", str(width), "-h", str(width), svg_path, "-o", png_path])

def main():
    for mood in ["A", "B", "C"]:
        p = os.path.join(HERE, f"candidate-{mood}.svg")
        write_svg(mood, p)
        render_png(p, os.path.join(HERE, f"preview-{mood}-1024.png"), 1024)
        render_png(p, os.path.join(HERE, f"preview-{mood}-192.png"), 192)
        render_png(p, os.path.join(HERE, f"preview-{mood}-48.png"), 48)
    print("done")

if __name__ == "__main__":
    main()
