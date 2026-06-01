from PIL import Image, ImageDraw, ImageFont
import math

W, H = 400, 500
img = Image.new("RGB", (W, H), "#0d1b2e")
draw = ImageDraw.Draw(img)

# ---- background field frame ----
fx, fy, fw, fh = (W - 340) // 2, (H - 440) // 2, 340, 440
draw.rectangle([fx, fy, fx + fw, fy + fh], fill="#091524", outline="#1a3050", width=2)
# inner subtle grid lines
for gx in range(fx + 34, fx + fw, 34):
    draw.line([(gx, fy + 1), (gx, fy + fh - 1)], fill="#0e1e30", width=1)
for gy in range(fy + 44, fy + fh, 44):
    draw.line([(fx + 1, gy), (fx + fw - 1, gy)], fill="#0e1e30", width=1)

# ---- robot dimensions & anchor ----
RW, RH = 150, 185
cx   = W // 2
cy   = H // 2 - 2           # center of robot
rx   = cx - RW // 2         # robot left edge
ry   = cy - RH // 2         # robot top edge

# ---- PCB body gradient (top-to-bottom) ----
for i in range(RH):
    t  = i / (RH - 1)
    r2 = int(0x24 * (1 - t) + 0x0f * t)
    g2 = int(0x5e * (1 - t) + 0x35 * t)
    b2 = int(0x3a * (1 - t) + 0x20 * t)
    draw.rectangle([rx, ry + i, rx + RW, ry + i + 1], fill=(r2, g2, b2))

# PCB outer border (2 px green)
draw.rectangle([rx, ry, rx + RW, ry + RH], outline="#2d7a4a", width=2)
# silk-screen inner frame
draw.rectangle([rx + 5, ry + 5, rx + RW - 5, ry + RH - 5], outline="#3a9a5a", width=1)

# ---- WHEELS ----
WL, WT = 110, 14
WX_L = rx - WT - 2
WX_R = rx + RW + 2
wcy       = cy
w_front_y = wcy - 40
w_back_y  = wcy + 40

def draw_wheel(x, y, length, thickness):
    draw.rectangle([x, y, x + thickness, y + length], fill="#191919", outline="#2e2e2e", width=1)
    n_treads = 9
    step = length // (n_treads + 1)
    for i in range(1, n_treads + 1):
        ty = y + i * step
        draw.rectangle([x + 1, ty, x + thickness - 1, ty + 2], fill="#0c0c0c")

draw_wheel(WX_L, w_front_y - WL // 2, WL, WT)
draw_wheel(WX_L, w_back_y  - WL // 2, WL, WT)
draw_wheel(WX_R, w_front_y - WL // 2, WL, WT)
draw_wheel(WX_R, w_back_y  - WL // 2, WL, WT)

# ---- MOUNTING HOLES ----
pad_r  = 6
hole_r = 3
off    = 8 + pad_r
corners = [
    (rx + off,       ry + off),
    (rx + RW - off,  ry + off),
    (rx + off,       ry + RH - off),
    (rx + RW - off,  ry + RH - off),
]
for (hx, hy) in corners:
    draw.ellipse([hx - pad_r, hy - pad_r, hx + pad_r, hy + pad_r],
                 fill="#c8943a", outline="#a06820", width=1)
    draw.ellipse([hx - hole_r, hy - hole_r, hx + hole_r, hy + hole_r], fill="#082010")

# ---- LOAD FONTS ----
try:
    font_bold  = ImageFont.truetype("arialbd.ttf", 8)
    font_sm    = ImageFont.truetype("arial.ttf",   7)
    font_label = ImageFont.truetype("arial.ttf",  12)
except Exception:
    font_bold  = ImageFont.load_default()
    font_sm    = font_bold
    font_label = font_bold

# ---- SENSOR BAR (front / top edge) ----
sb_w, sb_h = 112, 8
sb_x = cx - sb_w // 2
sb_y = ry + 2
draw.rectangle([sb_x, sb_y, sb_x + sb_w, sb_y + sb_h], fill="#0d3320", outline="#1a6640", width=1)
n_sensors = 4
gap = sb_w // (n_sensors + 1)
for i in range(n_sensors):
    sx_d = sb_x + gap * (i + 1)
    sy_d = sb_y + sb_h // 2
    draw.ellipse([sx_d - 3, sy_d - 3, sx_d + 3, sy_d + 3], fill="#00ff44")
    draw.ellipse([sx_d - 5, sy_d - 5, sx_d + 5, sy_d + 5], outline="#003322", width=1)

# ---- MOTOR BLOCKS (front area, left side) ----
mb_w, mb_h = 26, 36
mb_x = rx + 13
mb_y1 = ry + 20
mb_y2 = mb_y1 + mb_h + 6

for mb_y in [mb_y1, mb_y2]:
    draw.rounded_rectangle([mb_x, mb_y, mb_x + mb_w, mb_y + mb_h],
                            radius=4, fill="#1a0f05", outline="#8b4a1a", width=1)
    mx_c = mb_x + mb_w // 2
    my_c = mb_y + mb_h // 2
    draw.ellipse([mx_c - 4, my_c - 4, mx_c + 4, my_c + 4], fill="#ccaa55", outline="#aa8833", width=1)
    draw.ellipse([mx_c - 1, my_c - 1, mx_c + 1, my_c + 1], fill="#333333")

# ---- BNO055 GYRO (front-right corner) ----
gy_w, gy_h = 20, 20
gy_x = rx + RW - gy_w - 14
gy_y = ry + 20
draw.rectangle([gy_x, gy_y, gy_x + gy_w, gy_y + gy_h], fill="#1a1030", outline="#5533aa", width=1)
draw.text((gy_x + gy_w // 2, gy_y + gy_h // 2), "IMU", fill="#7755cc", font=font_sm, anchor="mm")

# ---- TB6612FNG CHIP  (center of robot, upper half) ----
cw, ch_chip = 68, 48
chip_x = cx - cw // 2
chip_y = ry + 72           # below front components, above battery

draw.rectangle([chip_x, chip_y, chip_x + cw, chip_y + ch_chip], fill="#0a0a0a", outline="#3a3a3a", width=1)

# left pins (6)
n_L = 6
ph, pw = 5, 6
gp_L = (ch_chip - n_L * ph) // (n_L + 1)
for i in range(n_L):
    py = chip_y + gp_L * (i + 1) + ph * i
    draw.rectangle([chip_x - pw, py, chip_x, py + ph], fill="#b8a060")
# right pins (5)
n_R = 5
gp_R = (ch_chip - n_R * ph) // (n_R + 1)
for i in range(n_R):
    py = chip_y + gp_R * (i + 1) + ph * i
    draw.rectangle([chip_x + cw, py, chip_x + cw + pw, py + ph], fill="#b8a060")

draw.text((chip_x + cw // 2, chip_y + 14), "TB6612", fill="white",   font=font_bold, anchor="mm")
draw.text((chip_x + cw // 2, chip_y + 30), "FNG",    fill="#aaaaaa", font=font_sm,   anchor="mm")

# ---- LiPo BATTERY (lower back area) ----
bw, bh_bat = 80, 38
bat_x = cx - bw // 2
bat_y = chip_y + ch_chip + 8   # just below chip

for i in range(bh_bat):
    t  = i / max(bh_bat - 1, 1)
    r2 = int(0x1a + (0x2a - 0x1a) * t)
    g2 = int(0x20 + (0x30 - 0x20) * t)
    b2 = int(0x60 + (0x8a - 0x60) * t)
    draw.rectangle([bat_x, bat_y + i, bat_x + bw, bat_y + i + 1], fill=(r2, g2, b2))
draw.rectangle([bat_x, bat_y, bat_x + bw, bat_y + bh_bat], outline="#4455bb", width=1)

# battery terminals
draw.rectangle([bat_x + 12,       bat_y - 8, bat_x + 26,        bat_y], fill="#cc2222", outline="#ff3333", width=1)
draw.rectangle([bat_x + bw - 26,  bat_y - 8, bat_x + bw - 12,   bat_y], fill="#555566", outline="#8888aa", width=1)
draw.text((bat_x + 18,       bat_y - 4), "+", fill="#ff6666",  font=font_bold, anchor="mm")
draw.text((bat_x + bw - 19,  bat_y - 4), "−", fill="#aaaacc",  font=font_sm,   anchor="mm")
draw.text((bat_x + bw // 2, bat_y + bh_bat // 2), "LiPo 2S", fill="#8899cc", font=font_sm, anchor="mm")

# ---- DIRECTION ARROW (center robot, between front comps and chip) ----
arrow_cx = cx
arrow_cy = ry + 60
arrow_size = 12
pts = [
    (arrow_cx,                       arrow_cy - arrow_size),
    (arrow_cx - arrow_size // 2 + 2, arrow_cy + 3),
    (arrow_cx + arrow_size // 2 - 2, arrow_cy + 3),
]
draw.polygon(pts, fill="#4ab860")

# ---- BOTTOM LABEL ----
draw.text((W // 2, H - 18), "RazorBot v1  —  PCB Top-View",
          fill="#7a8fa0", font=font_label, anchor="mm")

img.save(r"C:\RazorRobot-Simulation\robot-pcb-preview.png")
print("Saved:", W, "x", H)
