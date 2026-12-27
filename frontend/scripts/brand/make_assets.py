"""Build the Mimir Poker brand assets from the placeholder logo raster.

    python3 frontend/scripts/brand/make_assets.py   (from the repo root; needs Pillow)

Input:  frontend/src/assets/brand/mimir-logo.webp (1024x1024, transparent; AI-generated
        placeholder until the illustrator's vector arrives).
Output: the full logo as PNG, a mascot-only crop, the desktop app icon (build/icon.png,
        .icns via iconutil on macOS, .ico), PNG exports of the hand-drawn mini mark
        (frontend/src/assets/brand/mimir-mark.svg) for favicons. Run render-og.mjs for
        the landing and GitHub previews. Re-run after replacing the
        source or editing the mark; every output is overwritten.
"""
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
BRAND = os.path.join(ROOT, 'frontend', 'src', 'assets', 'brand')
APP_PUBLIC = os.path.join(ROOT, 'frontend', 'public')
LANDING_PUBLIC = os.path.join(ROOT, 'frontend', 'landing', 'public')
BUILD = os.path.join(ROOT, 'build')

# Brand colours sampled from the logo (see frontend/src/index.css)
NAVY = (1, 19, 33)
NAVY_DEEP = (3, 10, 20)
BLUE = (2, 122, 253)
# Mascot-only crop: everything above the wordmark, faded out over the navy outline band
MASCOT_BOX = (111, 35, 913, 640)
MASCOT_FADE = (560, 640)
# App icon: the bust (head, beard, the ace), bottom-aligned in a rounded square
BUST_BOX = (150, 30, 880, 655)



def save(img, path, **kw):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, **kw)
    print('wrote', os.path.relpath(path, ROOT))


def fade_bottom(img, top, bottom):
    """Fade alpha linearly to 0 between rows top..bottom (image coordinates)."""
    w, h = img.size
    ramp = Image.new('L', (1, h), 255)
    for y in range(h):
        if y >= bottom:
            ramp.putpixel((0, y), 0)
        elif y > top:
            ramp.putpixel((0, y), round(255 * (bottom - y) / (bottom - top)))
    mask = ramp.resize((w, h))
    out = img.copy()
    out.putalpha(ImageChops.multiply(img.getchannel('A'), mask))
    return out


def mascot(logo):
    m = logo.crop(MASCOT_BOX)
    top, bottom = (v - MASCOT_BOX[1] for v in MASCOT_FADE)
    return fade_bottom(m, top, bottom)


def rounded_mask(size, box, radius):
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    return mask


def app_icon(logo, size=1024):
    """macOS-style icon: 824 px rounded square (safe area of the squircle) on a 1024 canvas."""
    inset = round(size * 100 / 1024)
    side = size - 2 * inset
    radius = round(side * 0.225)
    box = (inset, inset, inset + side - 1, inset + side - 1)

    # Navy plate: vertical gradient, a soft blue glow behind the head
    plate = Image.new('RGBA', (size, size))
    draw = ImageDraw.Draw(plate)
    for y in range(size):
        t = y / (size - 1)
        draw.line([(0, y), (size, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(NAVY, NAVY_DEEP)) + (255,))
    glow = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    gr = round(side * 0.42)
    cx, cy = size // 2, round(inset + side * 0.40)
    ImageDraw.Draw(glow).ellipse((cx - gr, cy - gr, cx + gr, cy + gr), fill=BLUE + (90,))
    plate.alpha_composite(glow.filter(ImageFilter.GaussianBlur(side * 0.12)))

    # Bust: scaled to the plate width, bottom-aligned, clipped by the rounded square
    bust = logo.crop(BUST_BOX)
    scale = side * 1.0 / bust.width
    bust = bust.resize((round(bust.width * scale), round(bust.height * scale)), Image.LANCZOS)
    plate.alpha_composite(bust, (inset + (side - bust.width) // 2, inset + side - bust.height))

    # Inner rim in the logo's blue stroke
    rim = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(rim).rounded_rectangle(box, radius=radius, outline=BLUE + (255,), width=max(1, round(side * 0.018)))
    plate.alpha_composite(rim)

    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(plate, (0, 0), rounded_mask(size, box, radius))
    return out


def icns(icon, path):
    if shutil.which('iconutil') is None:
        print('skipped', os.path.relpath(path, ROOT), '(iconutil is macOS only)')
        return
    with tempfile.TemporaryDirectory() as tmp:
        iconset = os.path.join(tmp, 'icon.iconset')
        os.mkdir(iconset)
        for px in (16, 32, 128, 256, 512):
            icon.resize((px, px), Image.LANCZOS).save(os.path.join(iconset, f'icon_{px}x{px}.png'))
            icon.resize((px * 2, px * 2), Image.LANCZOS).save(os.path.join(iconset, f'icon_{px}x{px}@2x.png'))
        subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', path], check=True)
    print('wrote', os.path.relpath(path, ROOT))


def mark_pngs():
    """Favicons from the hand-drawn SVG mini mark (rendered with @resvg/resvg-js from frontend/node_modules)."""
    svg = os.path.join(BRAND, 'mimir-mark.svg')
    targets = []
    for public in (APP_PUBLIC, LANDING_PUBLIC):
        os.makedirs(public, exist_ok=True)
        shutil.copyfile(svg, os.path.join(public, 'favicon.svg'))
        print('wrote', os.path.relpath(os.path.join(public, 'favicon.svg'), ROOT))
        targets += [f'16:{os.path.join(public, "favicon-16.png")}', f'32:{os.path.join(public, "favicon-32.png")}']
    targets.append(f'512:{os.path.join(BRAND, "mimir-mark-512.png")}')
    script = os.path.join(ROOT, 'frontend', 'scripts', 'brand', 'render-mark.mjs')
    subprocess.run(['node', script, svg, *targets], check=True, cwd=os.path.join(ROOT, 'frontend'))
    for t in targets:
        print('wrote', os.path.relpath(t.split(':', 1)[1], ROOT))


def touch_icon(icon_src):
    """apple-touch-icon: the app icon art full-bleed (iOS rounds the corners itself)."""
    for public in (APP_PUBLIC, LANDING_PUBLIC):
        save(icon_src.resize((180, 180), Image.LANCZOS).convert('RGB'), os.path.join(public, 'apple-touch-icon.png'))


def main():
    src = os.path.join(BRAND, 'mimir-logo.webp')
    if not os.path.exists(src):
        sys.exit(f'missing {src}')
    logo = Image.open(src).convert('RGBA')

    save(logo, os.path.join(BRAND, 'mimir-logo.png'), optimize=True)
    m = mascot(logo)
    save(m, os.path.join(BRAND, 'mimir-mascot.webp'), quality=90, method=6)
    save(m, os.path.join(BRAND, 'mimir-mascot.png'), optimize=True)

    icon = app_icon(logo)
    save(icon, os.path.join(BUILD, 'icon.png'), optimize=True)
    icns(icon, os.path.join(BUILD, 'icon.icns'))
    save(icon, os.path.join(BUILD, 'icon.ico'), sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])

    # Full-bleed variant (no transparent margin) for apple-touch
    inset = round(1024 * 100 / 1024)
    touch_icon(icon.crop((inset, inset, 1024 - inset, 1024 - inset)))
    mark_pngs()


if __name__ == '__main__':
    main()
