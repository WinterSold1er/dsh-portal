#!/usr/bin/env python3
"""原创 鲸鱼娘 Q 版图标生成器（dsh-portal）— 第三轮候选 A/B/C。

约束：
- 鲸鱼特征必须是剪影级主视觉（大鲸尾 + 鲸鳍耳 + 喷水）
- Q 版：大头、圆脸、蓝渐变发、蓝眼高光、腮红、微笑
- 配色：深海蓝底 / DeepSeek 蓝 #4D6BFE / 青蓝 #4DA6FF / 发 #BFE6FF→#1E3A8A / 鲸尾 #2F7FD8 / 白 #F7FBFF / 肤色 #FFE3CC
"""

DEFS = '''
<defs>
  <linearGradient id="bgGrad" x1="0" y1="0" x2="0.30" y2="1">
    <stop offset="0" stop-color="#111C2E"/><stop offset="1" stop-color="#0B0F14"/>
  </linearGradient>
  <radialGradient id="glowGrad" cx="0.5" cy="0.42" r="0.55">
    <stop offset="0" stop-color="#2F7FD8" stop-opacity="0.30"/><stop offset="1" stop-color="#2F7FD8" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="hairGrad" x1="0" y1="0" x2="0.25" y2="1">
    <stop offset="0" stop-color="#BFE6FF"/><stop offset="0.55" stop-color="#4DA6FF"/><stop offset="1" stop-color="#1E3A8A"/>
  </linearGradient>
  <linearGradient id="tailGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#3D8BE0"/><stop offset="1" stop-color="#1B4E8A"/>
  </linearGradient>
  <linearGradient id="dressGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#28457F"/><stop offset="1" stop-color="#12203E"/>
  </linearGradient>
  <linearGradient id="eyeGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#63B3FF"/><stop offset="1" stop-color="#1E3A8A"/>
  </linearGradient>
  <linearGradient id="skinGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFE9D6"/><stop offset="1" stop-color="#FFD3AE"/>
  </linearGradient>
  <linearGradient id="hoodGrad" x1="0" y1="0" x2="0.2" y2="1">
    <stop offset="0" stop-color="#4DA6FF"/><stop offset="0.55" stop-color="#2F7FD8"/><stop offset="1" stop-color="#1B4E8A"/>
  </linearGradient>
  <linearGradient id="whaleBodyGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#4DA6FF"/><stop offset="0.6" stop-color="#2F7FD8"/><stop offset="1" stop-color="#1B4E8A"/>
  </linearGradient>
  <clipPath id="bgClip"><rect x="10" y="10" width="1004" height="1004" rx="254" ry="254"/></clipPath>
</defs>
'''

OUTLINE = "#0E1B2A"
WHITE = "#F7FBFF"
WHITE_EDGE = "#A8BFD8"
SKIN = "#FFE3CC"
ACCENT = "#4DA6FF"


def defs_mono():
    """Monochrome: no gradients, plain white fills."""
    return '<defs><clipPath id="bgClip"><rect x="10" y="10" width="1004" height="1004" rx="254" ry="254"/></clipPath></defs>'


def bg_group(mode):
    if mode == "mono":
        # monochrome has no background at all (transparent)
        return ""
    return (f'<g>'
            f'<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="url(#bgGrad)"/>'
            f'<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="url(#glowGrad)"/>'
            f'<rect x="10" y="10" width="1004" height="1004" rx="254" ry="254" fill="none" stroke="#4DA6FF" stroke-opacity="0.16" stroke-width="6"/>'
            f'</g>')


def spout(mode, x=512, base_y=225, scale=0.9, color="#BFE6FF"):
    """策略：喷水从缺口升起，落在画面内。"""
    if mode == "mono":
        col = "#FFFFFF"; stroke = "none"; sw = 0
    else:
        col = color; stroke = OUTLINE; sw = 5
    s = scale
    return f'''
<g>
  <path d="M {x} {base_y} C {x-9*s:.1f} {base_y-46*s:.1f}, {x+9*s:.1f} {base_y-76*s:.1f}, {x} {base_y-104*s:.1f}" fill="none" stroke="{col}" stroke-width="{17*s:.1f}" stroke-linecap="round" stroke-opacity="0.95"/>
  <ellipse cx="{x}" cy="{base_y-120*s:.1f}" rx="{12*s:.1f}" ry="{21*s:.1f}" fill="{col}" stroke="{stroke}" stroke-width="{sw}"/>
  <ellipse cx="{x-56*s:.1f}" cy="{base_y-96*s:.1f}" rx="{10*s:.1f}" ry="{18*s:.1f}" transform="rotate(-26 {x-50*s:.1f} {base_y-96*s:.1f})" fill="{col}" stroke="{stroke}" stroke-width="{sw}"/>
  <ellipse cx="{x+56*s:.1f}" cy="{base_y-96*s:.1f}" rx="{10*s:.1f}" ry="{18*s:.1f}" transform="rotate(26 {x+50*s:.1f} {base_y-96*s:.1f})" fill="{col}" stroke="{stroke}" stroke-width="{sw}"/>
</g>'''


def tail_fan(mode):
    """大型鲸尾（双叶鳍，缺口朝上）——剪影主视觉。缺口在正中上方，喷水从缺口升起。"""
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"; sw = 0
        ridge = "none"
    else:
        fill = "url(#tailGrad)"; stroke = OUTLINE; sw = 10
        ridge = "#123E73"
    L = f'''
<path d="M 472 178
         C 350 108, 150 106, 38 238
         C 54 372, 190 408, 340 396
         C 440 388, 460 292, 472 226
         Z" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>
<path d="M 124 254
         C 236 176, 364 170, 458 232" fill="none" stroke="{ridge}" stroke-width="6" stroke-linecap="round"/>
<path d="M 122 322
         C 244 266, 366 260, 452 304" fill="none" stroke="{ridge}" stroke-width="6" stroke-linecap="round"/>
'''
    R = f'''
<path d="M 552 178
         C 674 108, 874 106, 986 238
         C 970 372, 834 408, 684 396
         C 584 388, 564 292, 552 226
         Z" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>
<path d="M 900 254
         C 788 176, 660 170, 566 232" fill="none" stroke="{ridge}" stroke-width="6" stroke-linecap="round"/>
<path d="M 902 322
         C 780 266, 658 260, 572 304" fill="none" stroke="{ridge}" stroke-width="6" stroke-linecap="round"/>
'''
    return L + R


def fin_ears(mode):
    """鲸鱼鳍耳（带鳍条），不是普通尖耳。"""
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"; sw = 0
        ridge = "none"
    else:
        fill = "#4DA6FF"; stroke = OUTLINE; sw = 8
        ridge = "#1E3A8A"
    return f'''
<path d="M 326 486 C 240 430, 152 430, 104 488 C 162 536, 262 542, 326 520 Z" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>
<path d="M 698 486 C 784 430, 872 430, 920 488 C 862 536, 762 542, 698 520 Z" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"/>
<path d="M 138 478 C 196 458, 262 458, 312 482" fill="none" stroke="{ridge}" stroke-width="5" stroke-linecap="round"/>
<path d="M 886 478 C 828 458, 762 458, 712 482" fill="none" stroke="{ridge}" stroke-width="5" stroke-linecap="round"/>
'''


def dress_and_apron(mode, apron_text=True):
    """身体裙摆 + 白围裙（>_ 小彩蛋）。"""
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"; apron_fill = "#FFFFFF"; apron_stroke = "none"; text_col = "none"
    else:
        fill = "url(#dressGrad)"; stroke = OUTLINE
        apron_fill = WHITE; apron_stroke = WHITE_EDGE; text_col = "#1E3A8A"
    txt = ""
    if apron_text and mode != "mono":
        txt = f'''<g fill="none" stroke="{text_col}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"><path d="M 470 862 L 492 876 L 470 890"/><path d="M 504 892 L 548 892"/></g>'''
    return f'''
<path d="M 292 1012 L 292 812 C 292 700, 378 656, 512 656 C 646 656, 732 700, 732 812 L 732 1012 Z" fill="{fill}" stroke="{stroke}" stroke-width="9" stroke-linejoin="round"/>
<ellipse cx="330" cy="780" rx="42" ry="40" fill="{fill}" stroke="{stroke}" stroke-width="9"/>
<ellipse cx="694" cy="780" rx="42" ry="40" fill="{fill}" stroke="{stroke}" stroke-width="9"/>
<path d="M 396 1012 L 404 822 Q 430.0 842.0 456.0 822.0 Q 482.0 842.0 508.0 822.0 Q 534.0 842.0 560.0 822.0 Q 586.0 842.0 612.0 822.0 Q 614.0 842.0 616.0 822.0 L 628 1012 Z" fill="{apron_fill}" stroke="{apron_stroke}" stroke-width="5" stroke-linejoin="round"/>
{txt}
'''


def hair_big(mode, height="normal"):
    """大头蓝渐变长发。"""
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"; ridge = "none"
    else:
        fill = "url(#hairGrad)"; stroke = OUTLINE; ridge = "#123E73"
    return f'''
<path d="M 330 336 C 240 384, 226 514, 258 618 C 274 686, 336 718, 402 720 C 432 721, 448 700, 456 662 C 466 626, 492 612, 512 612 C 532 612, 558 626, 568 662 C 576 700, 592 721, 622 720 C 688 718, 750 686, 766 618 C 798 514, 784 384, 694 336 C 678 238, 602 184, 512 184 C 422 184, 346 238, 330 336 Z" fill="{fill}" stroke="{stroke}" stroke-width="8" stroke-linejoin="round"/>
'''


def bangs(mode):
    """呆毛 / 蓝发前fringe（剪影三角片）。"""
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"
    else:
        fill = "url(#hairGrad)"; stroke = OUTLINE
    return f'''
<path d="M 326 388 C 340 278, 428 242, 512 242 C 596 242, 684 278, 698 388 L 698 402 L 326 402 Z" fill="{fill}" stroke="{stroke}" stroke-width="8" stroke-linejoin="round"/>
<path d="M 334.0 382 C 334.0 410.0, 362.0 422.0, 368.0 438.0 C 378.0 422.0, 388.0 410.0, 388.0 382.0 Z" fill="{fill}" stroke="{stroke}" stroke-width="7" stroke-linejoin="round"/>
<path d="M 406.0 388 C 406.0 420.0, 438.0 438.0, 444.0 454.0 C 454.0 438.0, 468.0 420.0, 468.0 388.0 Z" fill="{fill}" stroke="{stroke}" stroke-width="7" stroke-linejoin="round"/>
<path d="M 480.0 394 C 480.0 432.0, 512.0 456.0, 518.0 470.0 C 528.0 456.0, 544.0 432.0, 544.0 394.0 Z" fill="{fill}" stroke="{stroke}" stroke-width="7" stroke-linejoin="round"/>
<path d="M 560.0 388 C 560.0 420.0, 590.0 438.0, 596.0 454.0 C 606.0 438.0, 620.0 420.0, 620.0 388.0 Z" fill="{fill}" stroke="{stroke}" stroke-width="7" stroke-linejoin="round"/>
<path d="M 636.0 382 C 636.0 410.0, 662.0 422.0, 668.0 438.0 C 678.0 422.0, 690.0 410.0, 690.0 382.0 Z" fill="{fill}" stroke="{stroke}" stroke-width="7" stroke-linejoin="round"/>
'''


def face(mode):
    """脸 + 眼睛 + 腮红 + 微笑。"""
    if mode == "mono":
        skin = "#FFFFFF"; stroke = "none"; eye = "#FFFFFF"; brow = "none"; blush = "none"
        smile = "none"; hl = "none"; nose = "none"; hair_stroke = "none"
    else:
        skin = "url(#skinGrad)"; stroke = OUTLINE; eye = "url(#eyeGrad)"
        brow = "#5A3A22"; blush = "#FF9BA8"; smile = "#B4552F"; hl = "#FFFFFF"; nose = "#E8A87C"
        hair_stroke = OUTLINE
    return f'''
<ellipse cx="512" cy="452" rx="196" ry="190" fill="{skin}" stroke="{stroke}" stroke-width="9"/>
<path d="M 384 418 Q 428 400 466 418" fill="none" stroke="{brow}" stroke-width="6" stroke-linecap="round"/>
<path d="M 558 418 Q 596 400 630 418" fill="none" stroke="{brow}" stroke-width="6" stroke-linecap="round"/>
<ellipse cx="428" cy="470" rx="38" ry="50" fill="{eye}" stroke="{stroke}" stroke-width="8"/>
<ellipse cx="596" cy="470" rx="38" ry="50" fill="{eye}" stroke="{stroke}" stroke-width="8"/>
<circle cx="417" cy="446" r="15" fill="{hl}"/>
<circle cx="585" cy="446" r="15" fill="{hl}"/>
<circle cx="443" cy="486" r="8" fill="{hl}" opacity="0.9"/>
<circle cx="611" cy="486" r="8" fill="{hl}" opacity="0.9"/>
<ellipse cx="512" cy="508" rx="6" ry="5" fill="{nose}"/>
<ellipse cx="394" cy="536" rx="32" ry="14" fill="{blush}" opacity="0.55"/>
<ellipse cx="630" cy="536" rx="32" ry="14" fill="{blush}" opacity="0.55"/>
<path d="M 486 552 Q 512 572 538 552" fill="none" stroke="{smile}" stroke-width="7" stroke-linecap="round"/>
<path d="M 532 552 L 546 552 L 540 566 Z" fill="{ WHITE if mode != 'mono' else '#FFFFFF' }" stroke="{smile}" stroke-width="2.5" stroke-linejoin="round"/>
'''


def cap_small(mode):
    """小女仆帽：半圆带荷叶边。"""
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"; edge = "none"
    else:
        fill = WHITE; stroke = WHITE_EDGE; edge = WHITE_EDGE
    return f'''
<path d="M 388 338 C 390 252, 448 238, 512 238 C 576 238, 634 252, 636 338 Z" fill="{fill}" stroke="{stroke}" stroke-width="6" stroke-linejoin="round"/>
<path d="M 386 338 Q 410.0 356.0 434.0 338.0 Q 458.0 356.0 482.0 338.0 Q 506.0 356.0 530.0 338.0 Q 554.0 356.0 578.0 338.0 Q 602.0 356.0 638.0 338.0 Q 640.0 356.0 640.0 338.0 Z" fill="{fill}" stroke="{stroke}" stroke-width="5" stroke-linejoin="round"/>
<g stroke="{edge}" stroke-width="3.5" stroke-linejoin="round"><path d="M 512 268 C 495 254, 476 256, 472 272 C 476 288, 495 286, 512 276 Z" fill="{fill}"/><path d="M 512 268 C 529 254, 548 256, 552 272 C 548 288, 529 286, 512 276 Z" fill="{fill}"/><circle cx="512" cy="270" r="7" fill="{fill}"/></g>
'''


def collar(mode):
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"
    else:
        fill = WHITE; stroke = WHITE_EDGE
    return f'<path d="M 430 668 Q 512 636 594 668 Q 512 692 430 668 Z" fill="{fill}" stroke="{stroke}" stroke-width="5" stroke-linejoin="round"/>'


def neck(mode):
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"
    else:
        fill = SKIN; stroke = OUTLINE
    return f'<path d="M 478 606 L 546 606 L 542 672 L 482 672 Z" fill="{fill}" stroke="{stroke}" stroke-width="6" stroke-linejoin="round"/>'


def scarf_collar(mode):
    if mode == "mono":
        fill = "#FFFFFF"; stroke = "none"
    else:
        fill = WHITE; stroke = WHITE_EDGE
    return f'<ellipse cx="512" cy="668" rx="118" ry="24" fill="{fill}" stroke="{stroke}" stroke-width="5"/>'


def hair_locks(mode):
    if mode == "mono":
        return ""
    return f'''
<path d="M 258 552 C 248 632, 286 688, 352 709" fill="none" stroke="#1E3A8A" stroke-width="7" stroke-opacity="0.5" stroke-linecap="round"/>
<path d="M 766 552 C 776 632, 738 688, 672 709" fill="none" stroke="#1E3A8A" stroke-width="7" stroke-opacity="0.5" stroke-linecap="round"/>
'''


def hair_shine(mode):
    if mode == "mono":
        return ""
    return f'<path d="M 360 336 C 418 296, 606 296, 664 336" fill="none" stroke="#E8F6FF" stroke-width="13" stroke-linecap="round" opacity="0.42"/>'


def antenna_tuft(mode):
    """呆毛（顶部短发插一束）。"""
    if mode == "mono":
        fill = "none"; stroke = "#FFFFFF"; sw = 18
        core = "#FFFFFF"; core_sw = 12; hl = "none"
    else:
        fill = "none"; stroke = OUTLINE; sw = 20
        core = "url(#hairGrad)"; core_sw = 13; hl = "#E8F6FF"
    return f'''
<path d="M 508 228 C 522 142, 610 106, 668 108" fill="none" stroke="{stroke}" stroke-width="{sw}" stroke-linecap="round"/>
<path d="M 508 228 C 522 142, 610 106, 668 108" fill="none" stroke="{core}" stroke-width="{core_sw}" stroke-linecap="round"/>
<path d="M 512 212 C 528 152, 596 124, 650 122" fill="none" stroke="{hl}" stroke-width="4" stroke-linecap="round" opacity="0.75"/>
'''


def build_svg(candidate, mode="full", safe=False):
    mono = (mode == "mono")
    defs = defs_mono() if mono else DEFS
    bg = "" if (mono or safe) else bg_group(mode)

    # character content
    parts = []
    if candidate == "A":
        parts.append(tail_fan(mode))
        parts.append(fin_ears(mode))
        parts.append(dress_and_apron(mode))
        parts.append(hair_big(mode))
        parts.append(hair_locks(mode))
        parts.append(neck(mode))
        parts.append(face(mode))
        parts.append(bangs(mode))
        parts.append(hair_shine(mode))
        parts.append(cap_small(mode))
        parts.append(spout(mode))
        parts.append(collar(mode))
    elif candidate == "B":
        parts.append(hoodie_svg(mode))
    elif candidate == "C":
        parts.append(tail_fan(mode))
        parts.append(fin_ears(mode))
        parts.append(dress_and_apron(mode))
        parts.append(hair_big(mode))
        parts.append(hair_locks(mode))
        parts.append(neck(mode))
        parts.append(face(mode))
        parts.append(bangs(mode))
        parts.append(hair_shine(mode))
        parts.append(cap_small(mode))
        parts.append(collar(mode))
        parts.append(small_whale_in_arms(mode))

    character = "".join(parts)
    if safe:
        character = f'<g transform="translate(512 512) scale(0.58) translate(-512 -512)">{character}</g>'

    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{defs}{bg}{character}</svg>'''
    return svg


def hoodie_svg(mode):
    """候选 B：鲸鱼连帽衫 — 大帽体 + 帽顶鲸尾 + 鲸鳍 + 喷水。"""
    mono = (mode == "mono")
    hood_fill = "#FFFFFF" if mono else "url(#hoodGrad)"
    hood_stroke = "none" if mono else OUTLINE
    face_fill = "#FFFFFF" if mono else "url(#skinGrad)"
    eye = "#FFFFFF" if mono else "url(#eyeGrad)"
    hair_fill = "#FFFFFF" if mono else "url(#hairGrad)"
    fin_fill = "#FFFFFF" if mono else "#2F7FD8"
    fin_stroke = "none" if mono else OUTLINE
    belly = "none" if mono else "#1B4E8A"
    parts = []
    # 鲸尾从帽顶翘起（双叶鳍）——剪影主视觉
    parts.append(f'''
<path d="M 480 190 C 400 108, 240 92, 160 150 C 250 236, 420 268, 480 252 Z" fill="{fin_fill}" stroke="{fin_stroke}" stroke-width="10" stroke-linejoin="round"/>
<path d="M 544 190 C 624 108, 784 92, 864 150 C 774 236, 604 268, 544 252 Z" fill="{fin_fill}" stroke="{fin_stroke}" stroke-width="10" stroke-linejoin="round"/>
<path d="M 250 160 C 360 212, 430 224, 472 236" fill="none" stroke="{belly}" stroke-width="6" stroke-linecap="round"/>
<path d="M 774 160 C 664 212, 594 224, 552 236" fill="none" stroke="{belly}" stroke-width="6" stroke-linecap="round"/>
''')
    # 帽体（大圆帽）
    parts.append(f'''
<path d="M 322 522 C 300 300, 396 208, 512 208 C 628 208, 724 300, 702 522 C 700 640, 640 706, 512 706 C 384 706, 324 640, 322 522 Z" fill="{hood_fill}" stroke="{hood_stroke}" stroke-width="9" stroke-linejoin="round"/>
''')
    # 帽体下的身体（藏在帽下的裙装）
    parts.append(f'''
<path d="M 330 1012 L 330 800 C 330 716, 404 686, 512 686 C 620 686, 694 716, 694 800 L 694 1012 Z" fill="{'#FFFFFF' if mono else 'url(#dressGrad)'}" stroke="{hood_stroke}" stroke-width="9" stroke-linejoin="round"/>
''')
    # 帽体鲸鳍（侧边）
    parts.append(f'''
<path d="M 356 560 C 264 530, 176 544, 118 600 C 190 650, 300 660, 356 630 Z" fill="{fin_fill}" stroke="{fin_stroke}" stroke-width="8" stroke-linejoin="round"/>
<path d="M 668 560 C 760 530, 848 544, 906 600 C 834 650, 724 660, 668 630 Z" fill="{fin_fill}" stroke="{fin_stroke}" stroke-width="8" stroke-linejoin="round"/>
<path d="M 132 592 C 210 566, 296 566, 352 590" fill="none" stroke="{belly}" stroke-width="6" stroke-linecap="round"/>
<path d="M 892 592 C 814 566, 728 566, 672 590" fill="none" stroke="{belly}" stroke-width="6" stroke-linecap="round"/>
''')
    # 帽体上的鲸鱼弧形腹线
    if not mono:
        parts.append(f'<path d="M 360 400 C 400 620, 624 620, 664 400" fill="none" stroke="#1B4E8A" stroke-width="7" stroke-linecap="round" stroke-opacity="0.55"/>')
    # 帽顶喷水（从鲸尾缺口处喷出）
    parts.append(spout(mode, 512, 178, 0.9, "#BFE6FF" if not mono else "#FFFFFF"))
    # 脸部开口（露面）
    parts.append(f'<ellipse cx="512" cy="520" rx="158" ry="150" fill="{face_fill}" stroke="{hood_stroke}" stroke-width="8"/>')
    parts.append(f'''<path d="M 370 436 C 376 356, 438 332, 512 332 C 586 332, 648 356, 654 436 L 652 450 L 372 450 Z" fill="{hair_fill}" stroke="{hood_stroke}" stroke-width="8" stroke-linejoin="round"/>''')
    parts.append(f'<path d="M 376 622 C 380 686, 410 712, 448 722" fill="none" stroke="{'#FFFFFF' if mono else '#1E3A8A'}" stroke-width="6" stroke-opacity="0.5" stroke-linecap="round"/>' if not mono else "")
    parts.append(f'''
<path d="M 392 442 C 392 470, 420 484, 426 500 C 438 484, 446 470, 446 442 Z" fill="{hair_fill}" stroke="{hood_stroke}" stroke-width="6" stroke-linejoin="round"/>
<path d="M 476 448 C 476 480, 502 496, 510 510 C 524 496, 532 480, 532 448 Z" fill="{hair_fill}" stroke="{hood_stroke}" stroke-width="6" stroke-linejoin="round"/>
<path d="M 560 442 C 560 470, 586 484, 596 500 C 606 484, 622 470, 622 442 Z" fill="{hair_fill}" stroke="{hood_stroke}" stroke-width="6" stroke-linejoin="round"/>
''')
    # 脸部特征
    if not mono:
        parts.append(f'''
<ellipse cx="448" cy="516" rx="30" ry="38" fill="{eye}" stroke="{OUTLINE}" stroke-width="7"/>
<ellipse cx="576" cy="516" rx="30" ry="38" fill="{eye}" stroke="{OUTLINE}" stroke-width="7"/>
<circle cx="440" cy="499" r="11" fill="#FFFFFF"/>
<circle cx="568" cy="499" r="11" fill="#FFFFFF"/>
<ellipse cx="512" cy="545" rx="5" ry="4" fill="#E8A87C"/>
<ellipse cx="424" cy="560" rx="26" ry="11" fill="#FF9BA8" opacity="0.55"/>
<ellipse cx="600" cy="560" rx="26" ry="11" fill="#FF9BA8" opacity="0.55"/>
<path d="M 486 570 Q 512 586 538 570" fill="none" stroke="#B4552F" stroke-width="7" stroke-linecap="round"/>
''')
    else:
        parts.append(f'<path d="M 486 570 Q 512 586 538 570" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round"/>')
    # 围裙
    parts.append(f'''<path d="M 402 1012 L 410 850 Q 434.0 868.0 460.0 850.0 Q 486.0 868.0 512.0 850.0 Q 538.0 868.0 564.0 850.0 Q 590.0 868.0 614.0 850.0 L 622 1012 Z" fill="{'#FFFFFF' if mono else WHITE}" stroke="{'none' if mono else WHITE_EDGE}" stroke-width="5" stroke-linejoin="round"/>''')
    if not mono:
        parts.append(f'''<g fill="none" stroke="#1E3A8A" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"><path d="M 462 884 L 482 896 L 462 908"/><path d="M 494 910 L 534 910"/></g>''')
    return "".join(parts)


def small_whale_in_arms(mode):
    """候选 C：女孩抱圆胖小蓝鲸 — 鲸尾 + 喷水可见。"""
    mono = (mode == "mono")
    body_fill = "#FFFFFF" if mono else "url(#whaleBodyGrad)"
    stroke = "none" if mono else OUTLINE
    belly_fill = "#FFFFFF" if mono else "#BFE6FF"
    belly_op = "0" if mono else "0.95"
    parts = []
    # 小鲸尾（右侧伸出）
    parts.append(f'''<path d="M 632 884 C 700 846, 776 848, 836 892 C 786 932, 716 940, 656 912 Z" fill="{body_fill}" stroke="{stroke}" stroke-width="8" stroke-linejoin="round"/>''')
    # 小鲸身体
    parts.append(f'''<ellipse cx="512" cy="900" rx="168" ry="104" fill="{body_fill}" stroke="{stroke}" stroke-width="8"/>''')
    if not mono:
        parts.append(f'''<path d="M 372 934 C 420 986, 604 986, 652 934 C 604 968, 420 968, 372 934 Z" fill="{belly_fill}" opacity="{belly_op}"/>''')
    # 鲸眼
    parts.append(f'<circle cx="452" cy="876" r="14" fill="{"#FFFFFF" if mono else "#0E1B2A"}"/>' if not mono else '<circle cx="452" cy="876" r="14" fill="#FFFFFF"/>')
    if not mono:
        parts.append('<circle cx="448" cy="870" r="5" fill="#FFFFFF"/>')
    # 喷水（小）
    parts.append(spout(mode, 512, 782, 0.55, "#BFE6FF" if not mono else "#FFFFFF"))
    # 小鳍（左侧）
    parts.append(f'''<path d="M 382 916 C 330 900, 292 908, 264 936 C 310 958, 360 956, 384 938 Z" fill="{body_fill}" stroke="{stroke}" stroke-width="7" stroke-linejoin="round"/>''')
    return "".join(parts)


CANDIDATES = ["A", "B", "C"]


def candidate_svg(candidate, mode="full"):
    return build_svg(candidate, mode, safe=False)


def foreground_svg(candidate):
    return build_svg(candidate, "full", safe=True)


def monochrome_svg(candidate):
    return build_svg(candidate, "mono", safe=True)


if __name__ == "__main__":
    import os
    outdir = os.path.dirname(os.path.abspath(__file__))
    for c in CANDIDATES:
        with open(f"{outdir}/candidate-{c}.svg", "w") as f:
            f.write(candidate_svg(c))
        with open(f"{outdir}/foreground-{c}.svg", "w") as f:
            f.write(foreground_svg(c))
        with open(f"{outdir}/monochrome-{c}.svg", "w") as f:
            f.write(monochrome_svg(c))
    print("generated 3 candidates")
