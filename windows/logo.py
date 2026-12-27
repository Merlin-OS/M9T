"""Dessine le logo de M9T : src/logo.svg, windows/m9t.ico et mac/m9t.icns.

    py windows/logo.py          (demande Pillow, seulement si le dessin change)

Un M fait d'un cordon de mesure, dont les deux jambes finissent en pointes de touche, sur le
jaune d'un étui de multimètre. En dessous de 40 pixels, un dessin plus épais et sans détails
reste lisible.
"""
import pathlib

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOP, LOW, INK = (255, 213, 64), (244, 191, 22), (28, 31, 32)
# x : jambe gauche ; y : haut, creux et bas du cordon ; w : épaisseur ; gap, seat : bague ;
# shank, end : largeur de la pointe, en part du cordon ; tip : bas de la pointe.
LARGE = dict(x=66, y=(68, 134, 146), w=32, gap=5, seat=13, shank=0.44, end=0.1, tip=217)
SMALL = dict(x=62, y=(64, 134, 150), w=42, gap=0, seat=0, shank=0.62, end=0.16, tip=216)


def cord(x, y, **_):
    return [(x, y[2]), (x, y[0]), (128, y[1]), (256 - x, y[0]), (256 - x, y[2])]


def tips(x, y, w, gap, seat, shank, end, tip):
    """Les deux pointes : une bague de la largeur du cordon, puis un cône."""
    base = y[2] + gap
    out = []
    for cx in (x, 256 - x):
        if seat:
            out.append([(cx - w / 2, base), (cx + w / 2, base), (cx + w * 0.36, base + seat), (cx - w * 0.36, base + seat)])
        # Un léger recouvrement, pour qu'aucun trait ne sépare la pointe du reste.
        out.append([(cx - w * shank / 2, base + seat - 1), (cx + w * shank / 2, base + seat - 1), (cx + w * end / 2, tip), (cx - w * end / 2, tip)])
    return out


def svg(kind):
    color = lambda c: "#%02x%02x%02x" % c
    line = "M" + "L".join(f"{x} {y}" for x, y in cord(**kind))
    ends = "".join("M" + "L".join(f"{x:.1f} {y:.1f}" for x, y in p) + "Z" for p in tips(**kind))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="t" x2="0" y2="1"><stop stop-color="{color(TOP)}"/>'
            f'<stop offset="1" stop-color="{color(LOW)}"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="56" fill="url(#t)"/>'
            f'<path d="{line}" fill="none" stroke="{color(INK)}" stroke-width="{kind["w"]}" stroke-linejoin="round"/><path d="{ends}" fill="{color(INK)}"/></svg>\n')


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
    pen = ImageDraw.Draw(image)
    line = [(x * k, y * k) for x, y in cord(**kind)]
    half = kind["w"] * k / 2
    pen.line(line, fill=INK, width=round(half * 2))
    for x, y in line[1:-1]:
        pen.ellipse([x - half, y - half, x + half, y + half], fill=INK)
    for p in tips(**kind):
        pen.polygon([(x * k, y * k) for x, y in p], fill=INK)
    image.putalpha(tile)
    return image.resize((size, size), Image.LANCZOS)


def mac(size):
    """Sur un Mac, la tuile n'occupe que 824 points sur 1024 : le reste est vide."""
    out = Image.new("RGBA", (size, size))
    tile = picture(round(size * 879 / 1024) // 2 * 2)
    out.paste(tile, ((size - tile.width) // 2,) * 2)
    return out


if __name__ == "__main__":
    (ROOT / "src" / "logo.svg").write_text(svg(LARGE), "utf-8", newline="\n")
    sizes = [16, 20, 24, 32, 40, 48, 64, 256]
    images = [picture(s) for s in sizes]
    images[-1].save(ROOT / "windows" / "m9t.ico", sizes=[(s, s) for s in sizes], append_images=images[:-1])
    images = [mac(s) for s in (1024, 512, 256, 128, 64, 32, 16)]
    images[0].save(ROOT / "mac" / "m9t.icns", append_images=images[1:])
    print("src/logo.svg, windows/m9t.ico, mac/m9t.icns")
