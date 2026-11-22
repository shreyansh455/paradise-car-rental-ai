import sys
from PIL import Image, ImageDraw, ImageFilter
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
W = im.width
BG = (7, 7, 10)

def round_mark(cx, cy, r, inner):
    """Circular crop of the logo, fading to transparent between radius `inner` and `r`."""
    box = (cx - r, cy - r, cx + r, cy + r)
    crop = im.crop(box).convert('RGBA')
    size = crop.width
    mask = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(mask)
    steps = r - inner
    for i in range(steps, -1, -1):
        rr = inner + i
        a = int(255 * (1 - i / steps) ** 1.6)
        d.ellipse((r - rr, r - rr, r + rr, r + rr), fill=a)
    crop.putalpha(mask)
    return crop

# 1) Round mark: P, car and name; no glass frame. Used for the adaptive icon, splash and in-app logo.
mark = round_mark(627, 615, 505, 455)
mark.save(f'{out}/mark-round.png')

# 2) Full-bleed square (inside the glass frame) for iOS / legacy launchers that round the corners themselves.
sq = im.crop((122, 122, 1132, 1132)).resize((1024, 1024), Image.LANCZOS)
sq.save(f'{out}/icon.png')

# 3) Android adaptive icon: background = solid dark; foreground = round mark in the 66/108 safe circle.
Image.new('RGB', (1024, 1024), (17, 17, 20)).save(f'{out}/android-icon-background.png')
fg = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
d = int(1024 * 0.70)
m = mark.resize((d, d), Image.LANCZOS)
fg.alpha_composite(m, ((1024 - d) // 2, (1024 - d) // 2))
fg.save(f'{out}/android-icon-foreground.png')

# 4) Splash: the round mark at 78% on transparency (the splash background is the brand black). Android's splash
#    masks the image to a circle, which cut the ends of the name at 100%.
sp = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
sd = int(1024 * 0.78)
sp.alpha_composite(mark.resize((sd, sd), Image.LANCZOS), ((1024 - sd) // 2, (1024 - sd) // 2))
sp.save(f'{out}/splash-icon.png')

# 5) Monogram crop (the gold P + car only) for tiny sizes: favicons, header badge.
mono = im.crop((317, 175, 937, 795))  # square around P and car (no text)
mono = mono.resize((512, 512), Image.LANCZOS)
mono.save(f'{out}/monogram-512.png')

# Web: favicon sizes + touch icon (from the full square, which reads well at 180).
for s in (32, 48, 64, 192):
    mono.resize((s, s), Image.LANCZOS).save(f'{out}/favicon-{s}.png')
sq.resize((180, 180), Image.LANCZOS).save(f'{out}/apple-touch-icon.png')
sq.resize((512, 512), Image.LANCZOS).save(f'{out}/icon-512.png')
# In-app logo (round mark) at 3x for a 112 dp display.
mark.resize((384, 384), Image.LANCZOS).save(f'{out}/logo-mark@3x.png')

# Previews: launcher simulation (circle + squircle masks at 192 px) on a wallpaper-ish grey.
prev = Image.new('RGB', (900, 300), (90, 100, 120))
bg = Image.open(f'{out}/android-icon-background.png').convert('RGBA')
layer = bg.copy(); layer.alpha_composite(fg)
# The visible area of an adaptive icon is the middle 72/108.
vis = layer.crop((int(1024*18/108), int(1024*18/108), int(1024*90/108), int(1024*90/108))).resize((192, 192), Image.LANCZOS)
for i, shape in enumerate(['circle', 'rounded', 'small']):
    s = 192 if shape != 'small' else 96
    v = vis.resize((s, s), Image.LANCZOS)
    mk = Image.new('L', (s, s), 0); dd = ImageDraw.Draw(mk)
    if shape == 'rounded': dd.rounded_rectangle((0, 0, s - 1, s - 1), radius=s // 4, fill=255)
    else: dd.ellipse((0, 0, s - 1, s - 1), fill=255)
    prev.paste(v, (40 + i * 300, 50), mk)
prev.save(f'{out}/preview-launcher.png')
sp = Image.new('RGBA', (600, 1000), BG + (255,)); smark = mark.resize((300, 300), Image.LANCZOS); sp.alpha_composite(smark, (150, 350)); sp.convert('RGB').save(f'{out}/preview-splash.png')
print('done')
