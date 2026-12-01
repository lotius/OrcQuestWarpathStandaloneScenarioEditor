"""Generate the procedural parchment textures used by the editor UI and PDF export.

Writes:
  styles/textures/parchment.jpg   seamless tile for panel / app backgrounds
  styles/textures/page.jpg        full quest-book page (letter ratio) with grungy edges
  styles/textures/card.jpg        seamless dark-red tile for named-enemy cards

All textures are generated from filtered noise (no source art), so they are safe to
commit. Requires numpy + Pillow. Re-run after tweaking constants:

    python scripts/generate_textures.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "styles" / "textures"
RNG = np.random.default_rng(1981)


def periodic_noise(h, w, scale):
    """Seamless fractal-ish noise in [0,1] via FFT low-pass of white noise."""
    white = RNG.standard_normal((h, w))
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    radius = np.sqrt(fx * fx + fy * fy)
    # 1/f^scale spectrum: bigger scale = blotchier
    falloff = 1.0 / np.maximum(radius, 1.0 / max(h, w)) ** scale
    spectrum = np.fft.fft2(white) * falloff
    field = np.real(np.fft.ifft2(spectrum))
    field -= field.min()
    field /= field.max()
    return field


def colorize(field, dark, light):
    dark = np.array(dark, dtype=float)
    light = np.array(light, dtype=float)
    rgb = dark[None, None, :] + (light - dark)[None, None, :] * field[..., None]
    return np.clip(rgb, 0, 255).astype(np.uint8)


def parchment_field(h, w):
    blotch = periodic_noise(h, w, 1.6)
    grain = periodic_noise(h, w, 0.6)
    field = 0.72 + 0.22 * (blotch - 0.5) + 0.10 * (grain - 0.5)
    # occasional pale-grey stains like the book's weathering
    stains = periodic_noise(h, w, 2.2)
    field -= np.clip(stains - 0.68, 0, 1) * 0.9
    return np.clip(field, 0, 1)


def make_parchment_tile(size=512):
    field = parchment_field(size, size)
    return Image.fromarray(colorize(field, (120, 112, 100), (247, 243, 233)))


def make_page(w=1275, h=1650):
    field = parchment_field(h, w)
    # grungy grey margins: distance to the nearest edge, perturbed by noise
    yy, xx = np.mgrid[0:h, 0:w]
    edge = np.minimum.reduce([xx, w - 1 - xx, yy, h - 1 - yy]).astype(float)
    wobble = periodic_noise(h, w, 2.0)
    mid = periodic_noise(h, w, 1.3)
    fine = periodic_noise(h, w, 0.4)
    # torn, blotchy boundary: large wobble + mid splotches + fine fleck
    margin = 18 + 95 * wobble ** 1.5 + 40 * (mid - 0.5) + 14 * (fine - 0.5)
    t = np.clip((edge - margin) / 10.0, 0, 1)
    # a softer inner shadow band just inside the tear
    shade = np.clip((edge - margin) / 60.0, 0, 1)
    field = field * (0.86 + 0.14 * shade)
    edge_field = 0.22 + 0.30 * mid + 0.18 * (fine - 0.5)
    field = field * t + edge_field * (1 - t)
    img = Image.fromarray(colorize(field, (70, 68, 66), (247, 243, 233)))
    return img.filter(ImageFilter.GaussianBlur(0.5))


def make_card_tile(size=256):
    blotch = periodic_noise(size, size, 1.4)
    grain = periodic_noise(size, size, 0.5)
    field = np.clip(0.55 + 0.35 * (blotch - 0.5) + 0.15 * (grain - 0.5), 0, 1)
    return Image.fromarray(colorize(field, (52, 6, 10), (112, 22, 30)))


def make_card_edge(w=512, h=16, flip=False):
    """Torn top edge for the enemy card body (repeat-x). flip=True for the bottom edge."""
    tile = np.array(make_card_tile(256).resize((w, w)))[:h]
    rough = periodic_noise(1, w, 1.2)[0]
    spikes = RNG.random(w)
    # mostly-flat jagged line with small irregular teeth
    depth = 3 + 7 * rough + 4 * (spikes > 0.82) * spikes
    yy = np.arange(h)[:, None]
    alpha = np.clip((yy - (h - depth[None, :])) * 255, 0, 255).astype(np.uint8)
    rgba = np.dstack([tile, alpha])
    img = Image.fromarray(rgba, "RGBA")
    flip_op = getattr(Image, "Transpose", Image).FLIP_TOP_BOTTOM
    return img.transpose(flip_op) if flip else img


def make_banner(w=320, h=34):
    """Bronze ribbon with arrow-cut ends, used behind Melee/Defense/... labels."""
    yy, xx = np.mgrid[0:h, 0:w].astype(float)
    cy = (h - 1) / 2
    point = 12.0
    # arrow-shaped ends: allowed half-height shrinks toward each end
    dist_end = np.minimum(xx, w - 1 - xx)
    half = np.clip(dist_end / point, 0, 1) * (h / 2 - 1)
    inside = np.abs(yy - cy) <= half
    border = inside & (np.abs(yy - cy) >= half - 2.2)
    grain = periodic_noise(h, w, 0.8)
    shade = 1 - np.abs(yy - cy) / (h / 2)  # lighter centre line
    base = 0.35 + 0.45 * shade + 0.2 * (grain - 0.5)
    rgb = colorize(np.clip(base, 0, 1), (48, 26, 14), (150, 96, 58))
    rgb[border] = (32, 18, 10)
    alpha = (inside * 255).astype(np.uint8)
    return Image.fromarray(np.dstack([rgb, alpha]), "RGBA")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    make_parchment_tile().save(OUT / "parchment.jpg", quality=86)
    make_page().save(OUT / "page.jpg", quality=84)
    make_card_tile().save(OUT / "card.jpg", quality=88)
    make_card_edge().save(OUT / "card-edge-top.png")
    make_card_edge(flip=True).save(OUT / "card-edge-bottom.png")
    make_banner().save(OUT / "banner.png")
    for name in ("parchment.jpg", "page.jpg", "card.jpg", "card-edge-top.png",
                 "card-edge-bottom.png", "banner.png"):
        print(OUT / name, (OUT / name).stat().st_size, "bytes")


if __name__ == "__main__":
    main()
