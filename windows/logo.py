"""Dessine le logo de Sonde : src/logo.svg et windows/sonde.ico.

    py windows/logo.py          (demande Pillow, seulement si le dessin change)

Un S fait d'un cordon, avec une pointe de touche à chaque bout, sur le jaune d'un étui de
multimètre. En dessous de 40 pixels, un dessin plus épais et sans détails reste lisible.
"""
import math
import pathlib

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOP, LOW, INK = (255, 213, 64), (244, 191, 22), (28, 31, 32)
LARGE = dict(r=38, w=33, a=-44, gap=3, seat=11, collar=0.42, shank=0.24, tip=62, end=0.06)
SMALL = dict(r=42, w=44, a=-40, gap=0, seat=0, collar=0.5, shank=0.46, tip=50, end=0.10)


def half(r, w, a, gap, seat, collar, shank, tip, end):
    """La moitié haute du S, en polygones. L'autre est la même, tournée d'un demi-tour."""
    cy = 128 - r
    at = lambda radius, deg: (128 + radius * math.cos(math.radians(deg)), cy + radius * math.sin(math.radians(deg)))
    angles = [a + (-270 - a) * i / 90 for i in range(91)]
    # Un léger recouvrement au milieu, pour qu'aucun trait ne sépare les deux moitiés.
    angles.append(-271)
    cord = [at(r + w / 2, d) for d in angles] + [at(r - w / 2, d) for d in reversed(angles)]
    t = math.radians(a)
    x, y = at(r, a)
    spot = lambda along, side: (x - math.sin(t) * along + math.cos(t) * side, y + math.cos(t) * along + math.sin(t) * side)
    strip = lambda y0, h0, y1, h1: [spot(y0, h0 * w), spot(y1, h1 * w), spot(y1, -h1 * w), spot(y0, -h0 * w)]
    out = [cord]
    if seat:
        out.append(strip(gap, collar, gap + seat, collar))
    out.append(strip(gap + seat - (0.5 if seat else 1), shank, tip, end))
    return out


def shapes(kind):
    top = half(**kind)
    return top + [[(256 - x, 256 - y) for x, y in p] for p in top]


def svg(kind):
    color = lambda c: "#%02x%02x%02x" % c
    path = "".join("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in p) + "Z" for p in shapes(kind))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="t" x2="0" y2="1"><stop stop-color="{color(TOP)}"/>'
            f'<stop offset="1" stop-color="{color(LOW)}"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="56" fill="url(#t)"/>'
            f'<path d="{path}" fill="{color(INK)}"/></svg>\n')


def picture(size):
    kind = LARGE if size >= 40 else SMALL
    n = 8 * size if size < 128 else 4 * size  # dessiné en grand, puis réduit
    k = n / 256
    edge = 8 * k if size >= 40 else 0
    tile = Image.new("L", (n, n))
    ImageDraw.Draw(tile).rounded_rectangle([edge, edge, n - 1 - edge, n - 1 - edge], (56 if size >= 40 else 52) * k, fill=255)
    fade = Image.new("RGB", (1, n))
    fade.putdata([tuple(round(a + (b - a) * y / (n - 1)) for a, b in zip(TOP, LOW)) for y in range(n)])
    image = fade.resize((n, n))
    image.putalpha(tile)
    draw = ImageDraw.Draw(image)
    for p in shapes(kind):
        draw.polygon([(x * k, y * k) for x, y in p], fill=(*INK, 255))
    return image.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    (ROOT / "src" / "logo.svg").write_text(svg(LARGE), "utf-8", newline="\n")
    sizes = [16, 20, 24, 32, 40, 48, 64, 256]
    images = [picture(s) for s in sizes]
    images[-1].save(ROOT / "windows" / "sonde.ico", sizes=[(s, s) for s in sizes], append_images=images[:-1])
    print("src/logo.svg, windows/sonde.ico")
