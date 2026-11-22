"""Builds the intro-animation images from the owner's logo artwork (brand/paradise-logo-source.png).
Usage: python3 brand/intro/make_intro.py brand/paradise-logo-source.png <out-dir>"""
import sys
from PIL import Image, ImageDraw, ImageFilter
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')

# 1) The car: its front view from the logo, cut out with a soft silhouette mask (roof, mirrors, body), the lower
#    body fading out so it sits on the road.
car = im.crop((280, 580, 980, 820)).convert('RGBA')
W, H = car.size
m = Image.new('L', (W, H), 0)
d = ImageDraw.Draw(m)
d.polygon([(150, 114), (196, 64), (238, 44), (350, 37), (462, 44), (504, 64), (552, 114)], fill=255)  # cabin
d.polygon([(78, 104), (96, 97), (138, 95), (156, 112), (150, 118), (90, 114)], fill=255)  # mirror L
d.polygon([(544, 112), (562, 95), (604, 97), (622, 104), (610, 114), (550, 118)], fill=255)  # mirror R
d.polygon([(70, 116), (40, 150), (30, 196), (34, 240), (666, 240), (670, 196), (660, 150), (630, 116)], fill=255)  # body
m = m.filter(ImageFilter.GaussianBlur(3))
# fade the bottom 40 px so the body melts into the road
px = m.load()
for y in range(H - 44, H):
    f = (H - y) / 44
    for x in range(W):
        px[x, y] = int(px[x, y] * f)
car.putalpha(m)
car.save(f'{out}/car.png')

# 2) Glows: warm white headlight core, champagne halo, gold road reflection streak.
def radial(size, rgb, peak, falloff=1.0):
    g = Image.new('RGBA', (size, size), rgb + (0,))
    p = g.load(); r0 = size / 2
    for y in range(size):
        for x in range(size):
            r = ((x + .5 - r0) ** 2 + (y + .5 - r0) ** 2) ** .5 / r0
            a = max(0.0, 1 - r) ** (2.2 * falloff)
            p[x, y] = rgb + (int(255 * peak * a),)
    return g
radial(128, (255, 246, 226), 1.0, 1.0).save(f'{out}/glow-white.png')
radial(256, (217, 188, 134), 0.85, 0.9).save(f'{out}/glow-gold.png')

# 3) The P emblem alone (for the final logo moment).
pm = im.crop((380, 318, 820, 612)).convert('RGBA')
pmask = Image.new('L', pm.size, 0)
mp = pmask.load(); pp = pm.load()
for y in range(pm.size[1]):
    for x in range(pm.size[0]):
        r, g, b, _ = pp[x, y]
        # the gold P: bright and warm (red above blue); the dark background goes transparent
        lum = (r + g + b) / 3
        warm = r - b
        # soft thresholds on both brightness and warmth, so the brushed-metal edges stay smooth
        a = max(0.0, min(1.0, (lum - 38) / 70)) * max(0.0, min(1.0, (warm - 6) / 22))
        mp[x, y] = int(255 * a)
pmask = pmask.filter(ImageFilter.GaussianBlur(0.8))
pm.putalpha(pmask)
pm.save(f'{out}/emblem-p.png')
# 4) Vignette: clear centre, edges darkened (applied over the whole film).
vw, vh = 360, 780
vg = Image.new('RGBA', (vw, vh), (0, 0, 0, 0))
vp = vg.load()
for y in range(vh):
    for x in range(vw):
        dx = (x + .5 - vw / 2) / (vw / 2)
        dy = (y + .5 - vh * 0.46) / (vh / 2)
        r = (dx * dx * 0.9 + dy * dy) ** .5
        a = max(0.0, min(1.0, (r - 0.55) / 0.75)) ** 1.6
        vp[x, y] = (0, 0, 0, int(255 * 0.72 * a))
vg.save(f'{out}/vignette.png')
print('ok', car.size, pm.size)
