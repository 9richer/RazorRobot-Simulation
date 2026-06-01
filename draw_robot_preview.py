from PIL import Image, ImageDraw, ImageFont
import os
import math

# Canvas
W, H = 900, 280
img = Image.new("RGBA", (W, H), (13, 27, 46, 255))
draw = ImageDraw.Draw(img)

# Card dimensions
CARD_W, CARD_H = 200, 240
MARGIN = 20
TOTAL_CARDS = 4
TOTAL_W = TOTAL_CARDS * CARD_W + (TOTAL_CARDS - 1) * MARGIN
START_X = (W - TOTAL_W) // 2
START_Y = (H - CARD_H) // 2

# Robot dimensions
BOT_W, BOT_H = 56, 68
WHEEL_W, WHEEL_H = 12, 20

# Fonts
def get_font(size):
    paths = [
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/tahoma.ttf",
        "C:/Windows/Fonts/verdana.ttf",
    ]
    for p in paths:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except:
                pass
    return ImageFont.load_default()

font_title = get_font(13)
font_label = get_font(10)
font_small = get_font(9)

def draw_card(draw, cx, cy, style):
    """Draw a single robot card centered at cx, cy"""
    x0 = cx - CARD_W // 2
    y0 = cy - CARD_H // 2
    x1 = x0 + CARD_W
    y1 = y0 + CARD_H

    # Card background with rounded corners
    r = 10
    draw.rounded_rectangle([x0, y0, x1, y1], radius=r, fill="#111d30", outline="#1e3a5f", width=2)

    # Robot center
    rx = cx
    ry = cy + 5  # slightly below center of card (title above)

    if style == 0:
        draw_robot_default(draw, rx, ry)
        title = "Default"
        label = "Current style"
    elif style == 1:
        draw_robot_pcb(draw, rx, ry)
        title = "PCB Top-View"
        label = "PCB style"
    elif style == 2:
        draw_robot_mechanical(draw, rx, ry)
        title = "Mechanical"
        label = "Aluminum style"
    else:
        draw_robot_minimal(draw, rx, ry)
        # After alpha_composite, refresh the draw reference on our global img
        draw = ImageDraw.Draw(img)
        title = "Minimal"
        label = "Wire frame"

    # Title at top
    tw = draw.textlength(title, font=font_title)
    draw.text((cx - tw / 2, y0 + 12), title, fill="white", font=font_title)

    # Label at bottom
    lw = draw.textlength(label, font=font_label)
    draw.text((cx - lw / 2, y1 - 22), label, fill="#7f9bbf", font=font_label)

def draw_wheels(draw, rx, ry, color="#1a1a1a", tread=False):
    """Draw 4 wheels on the robot body sides"""
    bx = rx - BOT_W // 2
    by = ry - BOT_H // 2

    offsets = [
        # Left side
        (bx - WHEEL_W + 2, by + 8),
        (bx - WHEEL_W + 2, by + BOT_H - 8 - WHEEL_H),
        # Right side
        (bx + BOT_W - 2, by + 8),
        (bx + BOT_W - 2, by + BOT_H - 8 - WHEEL_H),
    ]
    for i, (wx, wy) in enumerate(offsets):
        draw.rounded_rectangle([wx, wy, wx + WHEEL_W, wy + WHEEL_H],
                                radius=3, fill=color, outline="#0a0a0a", width=1)
        if tread:
            # Tread marks
            for t in range(1, 4):
                ty = wy + t * (WHEEL_H // 4)
                tc = "#3a3a3a"
                draw.line([(wx + 2, ty), (wx + WHEEL_W - 2, ty)], fill=tc, width=1)

def draw_sensors(draw, rx, ry, color="#22ee55", glow=False):
    """Draw 4 sensor dots at front of robot"""
    front_y = ry - BOT_H // 2 + 5
    xs = [rx - 14, rx - 5, rx + 5, rx + 14]
    for sx in xs:
        if glow:
            # Soft glow ring
            draw.ellipse([sx - 5, front_y - 5, sx + 5, front_y + 5],
                         fill=(*_hex_rgb(color), 50))
            draw.ellipse([sx - 3, front_y - 3, sx + 3, front_y + 3],
                         fill=(*_hex_rgb(color), 130))
        draw.ellipse([sx - 2, front_y - 2, sx + 2, front_y + 2],
                     fill=color, outline="#007700" if not glow else None)

def _hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def draw_arrow_up(draw, rx, ry, color="#1a2f50"):
    """Draw upward triangle arrow at front center of robot"""
    ax = rx
    top_y = ry - BOT_H // 2 + 14
    left = ax - 7
    right = ax + 7
    base_y = top_y + 12
    draw.polygon([(ax, top_y), (left, base_y), (right, base_y)], fill=color)

# ── Style 0: Default ──────────────────────────────────────────────────────────
def draw_robot_default(draw, rx, ry):
    bx0 = rx - BOT_W // 2
    by0 = ry - BOT_H // 2
    bx1 = bx0 + BOT_W
    by1 = by0 + BOT_H

    # Gradient body (simulate with bands)
    for i in range(BOT_H):
        t = i / BOT_H
        r_ = int(0x55 + (0xc5 - 0x55) * t)
        g_ = int(0x77 + (0xd8 - 0x77) * t)
        b_ = int(0xbb + (0xff - 0xbb) * t)
        draw.line([(bx0 + 4, by0 + i), (bx1 - 4, by0 + i)], fill=(r_, g_, b_))

    draw.rounded_rectangle([bx0, by0, bx1, by1], radius=6,
                            outline="#88aadd", width=2)
    draw_wheels(draw, rx, ry)
    draw_arrow_up(draw, rx, ry, color="#1a2f50")
    draw_sensors(draw, rx, ry, "#22ee55")

# ── Style 1: PCB ──────────────────────────────────────────────────────────────
def draw_robot_pcb(draw, rx, ry):
    bx0 = rx - BOT_W // 2
    by0 = ry - BOT_H // 2
    bx1 = bx0 + BOT_W
    by1 = by0 + BOT_H

    draw.rounded_rectangle([bx0, by0, bx1, by1], radius=4,
                            fill="#1a4a2e", outline="#2d7a4a", width=2)

    # PCB trace lines
    draw.line([(bx0 + 6, by0 + 18), (bx1 - 6, by0 + 18)], fill="#2d7a4a", width=1)
    draw.line([(bx0 + 6, by1 - 18), (bx1 - 6, by1 - 18)], fill="#2d7a4a", width=1)
    draw.line([(rx, by0 + 18), (rx, by1 - 18)], fill="#2d7a4a", width=1)

    # Chip in center
    chip_x0 = rx - 14
    chip_y0 = ry - 11
    chip_x1 = rx + 14
    chip_y1 = ry + 11
    draw.rectangle([chip_x0, chip_y0, chip_x1, chip_y1], fill="#111111", outline="#44aa66", width=1)
    # Chip pins
    for py in [chip_y0 + 4, chip_y0 + 9, chip_y0 + 14]:
        draw.line([(chip_x0 - 3, py), (chip_x0, py)], fill="#44aa66", width=1)
        draw.line([(chip_x1, py), (chip_x1 + 3, py)], fill="#44aa66", width=1)
    # Chip label (tiny)
    chip_font = get_font(7)
    lw = draw.textlength("TB6612", font=chip_font)
    draw.text((rx - lw / 2, ry - 4), "TB6612", fill="#44aa66", font=chip_font)

    draw_wheels(draw, rx, ry)
    draw_sensors(draw, rx, ry, "#22ee55")

# ── Style 2: Mechanical ───────────────────────────────────────────────────────
def draw_robot_mechanical(draw, rx, ry):
    bx0 = rx - BOT_W // 2
    by0 = ry - BOT_H // 2
    bx1 = bx0 + BOT_W
    by1 = by0 + BOT_H

    # Gradient body aluminum
    for i in range(BOT_H):
        t = i / BOT_H
        r_ = int(0xb0 + (0x8a - 0xb0) * t)
        g_ = int(0xbe + (0x9a - 0xbe) * t)
        b_ = int(0xc8 + (0xaa - 0xc8) * t)
        draw.line([(bx0 + 4, by0 + i), (bx1 - 4, by0 + i)], fill=(r_, g_, b_))

    draw.rounded_rectangle([bx0, by0, bx1, by1], radius=5,
                            outline="#6a7a8a", width=2)

    # Inner frame
    draw.rounded_rectangle([bx0 + 5, by0 + 5, bx1 - 5, by1 - 5], radius=3,
                            outline="#7a8a9a", width=1, fill=None)

    # Screw holes 4 corners
    for sx, sy in [(bx0 + 7, by0 + 7), (bx1 - 7, by0 + 7),
                   (bx0 + 7, by1 - 7), (bx1 - 7, by1 - 7)]:
        draw.ellipse([sx - 3, sy - 3, sx + 3, sy + 3], outline="#4a5a6a", width=1, fill="#8a9aaa")
        draw.ellipse([sx - 1, sy - 1, sx + 1, sy + 1], fill="#4a5a6a")

    draw_wheels(draw, rx, ry, tread=True)
    draw_arrow_up(draw, rx, ry, color="#4a5a6a")
    draw_sensors(draw, rx, ry, "#22ee55")

# ── Style 3: Minimal ──────────────────────────────────────────────────────────
def draw_robot_minimal(draw, rx, ry):
    bx0 = rx - BOT_W // 2
    by0 = ry - BOT_H // 2
    bx1 = bx0 + BOT_W
    by1 = by0 + BOT_H

    # Use overlay for semi-transparent body + wheels
    overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)

    # Very light fill body
    od.rounded_rectangle([bx0, by0, bx1, by1], radius=5,
                          fill=(56, 189, 248, 22), outline="#38bdf8", width=2)

    # Outline-only wheels
    bx = rx - BOT_W // 2
    by = ry - BOT_H // 2
    wheel_offsets = [
        (bx - WHEEL_W + 2, by + 8),
        (bx - WHEEL_W + 2, by + BOT_H - 8 - WHEEL_H),
        (bx + BOT_W - 2, by + 8),
        (bx + BOT_W - 2, by + BOT_H - 8 - WHEEL_H),
    ]
    for wx, wy in wheel_offsets:
        od.rounded_rectangle([wx, wy, wx + WHEEL_W, wy + WHEEL_H],
                              radius=3, outline="#38bdf8", width=1, fill=(56, 189, 248, 30))

    img.alpha_composite(overlay)

    # Redraw on fresh draw after composite
    d2 = ImageDraw.Draw(img)

    # Center cross lines (dashed)
    for x in range(bx0 + 4, bx1 - 4, 6):
        d2.line([(x, ry), (x + 3, ry)], fill="#38bdf8", width=1)
    for y in range(by0 + 4, by1 - 4, 6):
        d2.line([(rx, y), (rx, y + 3)], fill="#38bdf8", width=1)

    # Center dot
    d2.ellipse([rx - 3, ry - 3, rx + 3, ry + 3], fill="#38bdf8")

    # Arrow up (blue)
    ax = rx
    top_y = ry - BOT_H // 2 + 14
    left = ax - 7
    right = ax + 7
    base_y = top_y + 12
    d2.polygon([(ax, top_y), (left, base_y), (right, base_y)], fill="#38bdf8")

    draw_sensors(d2, rx, ry, "#22ee55", glow=True)

# ── Draw all 4 cards ──────────────────────────────────────────────────────────
for i in range(4):
    card_cx = START_X + i * (CARD_W + MARGIN) + CARD_W // 2
    card_cy = H // 2
    draw_card(draw, card_cx, card_cy, i)

# Save
out = r"C:\RazorRobot-Simulation\robot-styles-preview.png"
img = img.convert("RGB")
img.save(out, "PNG")
print(f"Saved: {out}")
