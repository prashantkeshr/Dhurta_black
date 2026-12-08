"""Regenerate every Dhurta Black icon from one emblem image.

Usage:  python scripts/gen-icons.py [path/to/emblem.png]

The source should be a transparent PNG of the winged emblem, as large as you
have it (1024px+ is ideal). Default source: build/icon-master.png.

Writes:
  build/icon-master.png   untouched copy of the source (kept for re-runs)
  build/icon.png          1024px master for macOS/Linux packaging + window icon
  build/icon.ico          16-256px multi-size Windows icon
  build/appx/*.png        Microsoft Store tiles on the obsidian background
  public/dhurta-logo.png  in-app logo (new tab, settings, omni, update)
  public/favicon.png      browser-tab favicon for the renderer
"""
import os
import sys
from PIL import Image, ImageFilter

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


def main():
    src_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(BUILD, 'icon-master.png')
    raw = Image.open(src_path).convert('RGBA')
    master_path = os.path.join(BUILD, 'icon-master.png')
    if os.path.abspath(src_path) != os.path.abspath(master_path):
        raw.save(master_path, optimize=True)
    src = load_source(src_path)
    print(f'source {raw.size} -> trimmed square {src.size}')

    # Packaging master: 1024px, ~6% breathing room like platform icon grids.
    on_canvas(src, 1024, 1024, 0.94).save(os.path.join(BUILD, 'icon.png'), optimize=True)

    # Windows .ico — each size resampled from the source, not from 1024.
    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [on_canvas(src, s, s, 0.98 if s <= 32 else 0.95) for s in sizes]
    frames[-1].save(os.path.join(BUILD, 'icon.ico'), format='ICO',
                    sizes=[(s, s) for s in sizes], append_images=frames[:-1])

    # Microsoft Store tiles. fill = emblem height share of the tile.
    tiles = {
        'Square44x44Logo': (44, 0.86), 'Square71x71Logo': (71, 0.74),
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
            on_canvas(src, s, s, fill, TILE_BG).convert('RGB').save(target, optimize=True)
    on_canvas(src, 310, 150, 0.72, TILE_BG).convert('RGB').save(os.path.join(APPX, 'Wide310x150Logo.png'), optimize=True)
    on_canvas(src, 620, 300, 0.62, TILE_BG).convert('RGB').save(os.path.join(APPX, 'SplashScreen.png'), optimize=True)

    # In-app logo + favicon (transparent).
    on_canvas(src, 384, 384, 1.0).save(os.path.join(PUBLIC, 'dhurta-logo.png'), optimize=True)
    on_canvas(src, 64, 64, 1.0).save(os.path.join(PUBLIC, 'favicon.png'), optimize=True)
    print('icons written')


if __name__ == '__main__':
    main()
