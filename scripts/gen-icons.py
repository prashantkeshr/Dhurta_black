"""Regenerate every Dhurta Black icon from one emblem image.

Usage:  python scripts/gen-icons.py [path/to/emblem.png]

The source should be a transparent PNG of the winged emblem, as large as you
have it (1024px+ is ideal). Default source: build/icon-master.png.
Small sizes (taskbar, title bar) are brightened and sharpened, because the
engraving otherwise averages out to a dull brown there.

Writes:
  build/icon-master.png   untouched copy of the source (kept for re-runs)
  build/icon.png          1024px master for macOS/Linux packaging + their window icon
  build/icon.ico          16-256px multi-size Windows icon, also the window icon there
  build/appx/*.png        Microsoft Store tiles on the obsidian background
  public/dhurta-logo.png  in-app logo, 384px
  public/dhurta-mark.png  in-app logo (new tab, settings, omni, update)
  public/dhurta-mark-64.png  brightened emblem for 16-24px spots (title bar, sidebar)
  public/favicon.png      browser-tab favicon for the renderer
"""
import os
import sys
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, 'build')
APPX = os.path.join(BUILD, 'appx')
PUBLIC = os.path.join(ROOT, 'public')
TILE_BG = (13, 16, 21, 255)  # --color-obsidian #0D1015


def load_source(path):
    im = Image.open(path).convert('RGBA')
    bbox = im.getbbox()
    if bbox:
        im = im.crop(bbox)
    # Square canvas so every output keeps the emblem's proportions.
    side = max(im.size)
    sq = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    sq.paste(im, ((side - im.width) // 2, (side - im.height) // 2))
    return sq


def fit(src, box_w, box_h):
    """Scale src to fit inside box (Lanczos), sharpening when upscaling."""
    scale = min(box_w / src.width, box_h / src.height)
    w, h = max(1, round(src.width * scale)), max(1, round(src.height * scale))
    out = src.resize((w, h), Image.LANCZOS)
    if scale > 1.05:
        out = out.filter(ImageFilter.UnsharpMask(radius=1.2, percent=70, threshold=2))
    return out


def on_canvas(src, w, h, fill_frac, bg=None):
    canvas = Image.new('RGBA', (w, h), bg or (0, 0, 0, 0))
    art = fit(src, round(w * fill_frac), round(h * fill_frac))
    canvas.alpha_composite(art, ((w - art.width) // 2, (h - art.height) // 2))
    return canvas


def tile(src, size, fill_frac):
    """Emblem on a rounded obsidian tile, readable on any taskbar colour."""
    k = 4 if size <= 256 else 1
    mask = Image.new('L', (size * k, size * k), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * k - 1, size * k - 1), radius=round(size * k * 0.22), fill=255)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(Image.new('RGBA', (size, size), TILE_BG), (0, 0), mask.resize((size, size), Image.LANCZOS))
    out.alpha_composite(on_canvas(src, size, size, fill_frac))
    return out


def small(src, size, fill_frac):
    """Emblem for small sizes: brighter and crisper, no background."""
    art = on_canvas(src, size, size, fill_frac)
    alpha = art.getchannel('A')
    art = ImageEnhance.Brightness(art).enhance(1.35).filter(ImageFilter.UnsharpMask(0.6, 60, 0))
    art.putalpha(alpha)
    return art


def small_tile(src, size, fill_frac):
    out = tile(src, size, 0.01)
    out.alpha_composite(small(src, size, fill_frac))
    return out


def main():
    src_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BUILD, 'icon-master.png')
    raw = Image.open(src_path).convert('RGBA')
    master_path = os.path.join(BUILD, 'icon-master.png')
    if os.path.abspath(src_path) != os.path.abspath(master_path):
        raw.save(master_path, optimize=True)
    src = load_source(src_path)
    print(f'source {raw.size} -> trimmed square {src.size}')

    # Packaging master: 1024px.
    tile(src, 1024, 0.94).save(os.path.join(BUILD, 'icon.png'), optimize=True)

    # Windows .ico — each size resampled from the source, not from 1024.
    # 20/30/36/40/60 are the taskbar at 125-250% scaling. The emblem nearly fills
    # the tile, because the tile itself can't be seen on a dark taskbar.
    sizes = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 128, 256]
    frames = [small_tile(src, s, 0.98) if s <= 64 else tile(src, s, 0.94) for s in sizes]
    frames[-1].save(os.path.join(BUILD, 'icon.ico'), format='ICO',
                    sizes=[(s, s) for s in sizes], append_images=frames[:-1])

    # Microsoft Store tiles. fill = emblem height share of the tile.
    tiles = {
        'Square44x44Logo': (44, 0.95), 'Square71x71Logo': (71, 0.74),
        'Square150x150Logo': (150, 0.66), 'Square310x310Logo': (310, 0.62),
        'StoreLogo': (50, 0.86),
    }
    scales = {'': 1, '.scale-125': 1.25, '.scale-150': 1.5, '.scale-200': 2, '.scale-400': 4}
    for name, (base, fill) in tiles.items():
        for suffix, k in scales.items():
            target = os.path.join(APPX, f'{name}{suffix}.png')
            if suffix and not os.path.exists(target):
                continue  # only regenerate scales the package already ships
            s = round(base * k)
            art = on_canvas(src, s, s, fill, TILE_BG)
            if s <= 64:
                art = Image.new('RGBA', (s, s), TILE_BG)
                art.alpha_composite(small(src, s, fill))
            art.convert('RGB').save(target, optimize=True)
    on_canvas(src, 310, 150, 0.72, TILE_BG).convert('RGB').save(os.path.join(APPX, 'Wide310x150Logo.png'), optimize=True)
    on_canvas(src, 620, 300, 0.62, TILE_BG).convert('RGB').save(os.path.join(APPX, 'SplashScreen.png'), optimize=True)

    # In-app logo + favicon (transparent).
    on_canvas(src, 384, 384, 1.0).save(os.path.join(PUBLIC, 'dhurta-logo.png'), optimize=True)
    on_canvas(src, 256, 256, 1.0).save(os.path.join(PUBLIC, 'dhurta-mark.png'), optimize=True)
    for name in ('dhurta-mark-64.png', 'favicon.png'):
        small(src, 64, 1.0).save(os.path.join(PUBLIC, name), optimize=True)
    print('icons written')


if __name__ == '__main__':
    main()
