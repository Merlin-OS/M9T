"""Fabrique un .pcb XZZ inventé, bâti comme ceux des téléphones à deux étages.

    python3 tests/make_phone.py                      petit fichier pour les tests
    python3 tests/make_phone.py --dense SORTIE.pcb   aussi chargé qu'un vrai

Rien ne vient d'une vraie carte : formes, noms et lignes sont tirés au hasard.
La position attendue de chaque composant est écrite à côté, en .json.
"""
import json
import math
import pathlib
import random
import struct
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from make_fixtures import OUT, des  # noqa: E402

u = lambda *v: struct.pack(f"<{len(v)}I", *v)
i = lambda *v: struct.pack(f"<{len(v)}i", *[round(n * 10000) for n in v])
block = lambda kind, body: bytes([kind]) + u(len(body)) + body


def rounded(points, r):
    """Contour aux coins arrondis : segments ('L', x1, y1, x2, y2) et arcs ('A', cx, cy, r, a0, a1)."""
    out, ends = [], []
    n = len(points)
    for k in range(n):
        (px, py), (x, y), (qx, qy) = points[k - 1], points[k], points[(k + 1) % n]
        ux, uy = (px > x) - (px < x), (py > y) - (py < y)
        vx, vy = (qx > x) - (qx < x), (qy > y) - (qy < y)
        cx, cy = x + r * (ux + vx), y + r * (uy + vy)
        a, b = (x + r * ux, y + r * uy), (x + r * vx, y + r * vy)
        a0 = math.degrees(math.atan2(a[1] - cy, a[0] - cx)) % 360
        a1 = math.degrees(math.atan2(b[1] - cy, b[0] - cx)) % 360
        if round((a1 - a0) % 360) != 90:
            a0, a1 = a1, a0
        out.append(("A", cx, cy, r, a0, a1))
        ends.append((a, b))
    for k in range(n):
        out.append(("L", *ends[k][1], *ends[(k + 1) % n][0]))
    return out


def inside(points, x, y):
    hit = False
    for (ax, ay), (bx, by) in zip(points, points[1:] + points[:1]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            hit = not hit
    return hit


class Phone:
    def __init__(self, seed, scale, fill):
        self.rnd = random.Random(seed)
        self.scale, self.fill = scale, fill
        self.nets = ["GND", "PP_VDD_MAIN", "PP1V8_S2", "PP3V3_S2", "PP_BATT", "PP5V0_USB", "PP1V1_S2", "NC"]
        self.nets += [f"AP_TO_SYS_LINE{k}" for k in range(1, 4 + int(700 * fill))]
        self.parts, self.shapes, self.tests, self.count = [], [], [], {}

    def name(self, kind, base):
        self.count[kind] = self.count.get(kind, base) + 1
        return f"{kind}{self.count[kind]}"

    def net(self):
        r = self.rnd.random()
        return "GND" if r < 0.3 else self.rnd.choice(self.nets[1:7]) if r < 0.45 else "NC" if r < 0.5 else self.rnd.choice(self.nets[8:])

    # Chaque fabrique renvoie (broches vues de face, largeur, hauteur). y vers le haut.
    def bga(self, n, pitch):
        rows = "ABCDEFGHJKLMNPRTUVWY"
        row = lambda k: rows[k] if k < 20 else "A" + rows[k - 20] if k < 40 else "B" + rows[k - 40]
        half = (n - 1) * pitch / 2
        return [(f"{row(r)}{c + 1}", c * pitch - half, half - r * pitch, pitch * 0.55) for r in range(n) for c in range(n)], n * pitch, n * pitch

    def qfn(self, n, pitch):
        half, edge = (n - 1) * pitch / 2, n * pitch / 2 + pitch * 0.6
        side = [k * pitch - half for k in range(n)]
        pts = [(-edge, -v) for v in side] + [(v, -edge) for v in side] + [(edge, v) for v in side] + [(-v, edge) for v in side]
        return [(str(k + 1), x, y, pitch * 0.5) for k, (x, y) in enumerate(pts)] + [(str(4 * n + 1), 0, 0, n * pitch * 0.5)], 2 * edge + pitch, 2 * edge + pitch

    def connector(self, n, pitch):
        half = (n - 1) * pitch / 2
        return [(str(2 * k + s + 1), k * pitch - half, (-1) ** s * 22, 8) for k in range(n) for s in (0, 1)], n * pitch + 10, 60

    def chip(self, pitch):
        return [("1", -pitch / 2, 0, pitch * 0.55), ("2", pitch / 2, 0, pitch * 0.55)], pitch * 1.75, pitch * 0.9

    def face(self, points, hole, big):
        """Remplit une face. Coordonnées de la face vue de son côté."""
        step = 6
        w, h = max(p[0] for p in points), max(p[1] for p in points)
        cols, rows = int(w / step) + 1, int(h / step) + 1
        free = [[inside(points, (c + .5) * step, (r + .5) * step) and math.hypot((c + .5) * step - hole[0], (r + .5) * step - hole[1]) > hole[2] + 15 for c in range(cols)] for r in range(rows)]
        placed = []

        def put(kind, base, made, tries, turn):
            pins, pw, ph = made
            if turn % 180:
                pw, ph = ph, pw
            nc, nr = math.ceil((pw + 6) / step), math.ceil((ph + 6) / step)
            for _ in range(tries):
                c, r = self.rnd.randrange(0, max(1, cols - nc)), self.rnd.randrange(0, max(1, rows - nr))
                if all(free[r + b][c + a] for b in range(nr) for a in range(nc)):
                    for b in range(nr):
                        for a in range(nc):
                            free[r + b][c + a] = False
                    cx, cy = (c + nc / 2) * step, (r + nr / 2) * step
                    co, si = round(math.cos(math.radians(turn))), round(math.sin(math.radians(turn)))
                    placed.append((self.name(kind, base), [(num, cx + x * co - y * si, cy + x * si + y * co, d, self.net()) for num, x, y, d in pins]))
                    return True
            return False

        for n, pitch in big:
            put("U", 1000, self.bga(n, pitch), 4000, 0)
        for _ in range(max(2, int(16 * self.fill))):
            put("U", 2000, self.qfn(self.rnd.choice([5, 6, 8, 10]), 15.7), 300, self.rnd.choice([0, 90, 180, 270]))
        for _ in range(max(2, int(14 * self.fill))):
            put("U", 3000, self.bga(self.rnd.choice([3, 4, 5, 6]), 15.7), 300, 0)
        for _ in range(max(1, int(6 * self.fill))):
            put("J", 4000, self.connector(self.rnd.choice([10, 15, 20]), 13.8), 300, self.rnd.choice([0, 90]))
        for _ in range(int(900 * self.fill) + 6):
            kind = self.rnd.choice("CCCCCRRLD")
            put(kind, 5000, self.chip(self.rnd.choice([14, 14, 14, 22, 36])), 40, self.rnd.choice([0, 90, 180, 270]))
        return placed

    def board(self, points, r, hole, at, gap, chips):
        """Une carte : le dessus à gauche, le dessous à droite, en miroir."""
        ox, oy = at
        width = max(p[0] for p in points)
        shape = rounded(points, r) + [("A", *hole, 0, 180), ("A", *hole, 180, 360)]
        for s in shape:
            if s[0] == "L":
                self.shapes.append(("L", s[1] + ox, s[2] + oy, s[3] + ox, s[4] + oy))
                self.shapes.append(("L", ox + 2 * width + gap - s[1], s[2] + oy, ox + 2 * width + gap - s[3], s[4] + oy))
            else:
                _, cx, cy, rad, a0, a1 = s
                self.shapes.append(("A", cx + ox, cy + oy, rad, a0, a1))
                self.shapes.append(("A", ox + 2 * width + gap - cx, cy + oy, rad, (180 - a1) % 360, (180 - a0) % 360 or 360))
        back = [(width - x, y) for x, y in points]
        for side, pts, h, dx in (("T", points, hole, ox), ("B", back, (width - hole[0], *hole[1:]), ox + width + gap)):
            for name, pins in self.face(pts, h, chips[side]):
                raw = [(n, x + dx, y + oy, d, net) for n, x, y, d, net in pins]
                # Position vraie : le dessous, vu à travers la carte depuis le dessus.
                true = [(n, (x if side == "T" else width - x), y) for n, x, y, _, _ in pins]
                self.parts.append((name, side, raw, true, self.board_no))
            for _ in range(max(2, int(20 * self.fill))):
                x, y = self.rnd.uniform(0, width), self.rnd.uniform(0, max(p[1] for p in points))
                if inside(pts, x, y):
                    self.tests.append((x + dx, y + oy, self.rnd.choice(self.nets[:7]), side, x if side == "T" else width - x, y, self.board_no))
        self.board_no += 1
        return 2 * width + gap

    def build(self):
        k = self.scale
        self.board_no = 0
        ell = [(0, 0), (900 * k, 0), (900 * k, 1500 * k), (1600 * k, 1500 * k), (1600 * k, 2600 * k), (0, 2600 * k)]
        flag = [(0, 0), (1100 * k, 0), (1100 * k, 700 * k), (600 * k, 700 * k), (600 * k, 1900 * k), (0, 1900 * k)]
        r = 14.6 if k == 1 else 4.6
        soc = {"T": [(36, 13.8)], "B": [(20, 15.7), (12, 19.7)]} if self.fill >= 1 else {"T": [(8, 13.8)], "B": [(6, 15.7)]}
        modem = {"T": [(22, 15.7)], "B": [(14, 15.7)]} if self.fill >= 1 else {"T": [(6, 13.8)], "B": [(5, 15.7)]}
        used = self.board(ell, r, (1300 * k, 2300 * k, 70 * k), (50000, 50000), 20, soc)
        self.board(flag, r, (300 * k, 1650 * k, 50 * k), (50000 + used + 60 * k, 50000), 20, modem)
        return self

    def data(self):
        index = {n: k + 1 for k, n in enumerate(self.nets)}
        pad = lambda num, x, y, d, net: u(1) + i(x, y) + u(0, 0, len(num)) + num.encode() + (i(d, d) + b"\x01") * 3 + bytes(5) + u(index[net], 0) + bytes(4)
        label = lambda t: b"\x06" + u(30 + len(t)) + u(17) + bytes(12) + u(0, 0) + b"\x01\x00" + u(len(t)) + t
        main = [block(5, u(28) + i(*s[1:]) + u(0, 0)) if s[0] == "L" else block(1, u(28) + i(*s[1:]) + u(0, 0)) for s in self.shapes]
        # Pistes : chaque face relie ses broches d'un même net, sur la première ou la dernière couche.
        by_net = {}
        for name, side, raw, _, no in self.parts:
            for _, x, y, _, net in raw:
                if net not in ("NC", "GND"):
                    by_net.setdefault((net, side, no), []).append((x, y))
        for (net, side, _), pts in by_net.items():
            pts.sort()
            for (ax, ay), (bx, by) in zip(pts, pts[1:]):
                layer = 1 if side == "T" else 10
                main.append(block(5, u(layer) + i(ax, ay, bx, ay, 3) + u(index[net])))
                main.append(block(5, u(layer) + i(bx, ay, bx, by, 3) + u(index[net])))
                main.append(block(2, i(bx, ay, 8, 4) + u(1, 10, index[net], 0)))
        clear = []
        for k, (name, _, raw, _, _) in enumerate(self.parts):
            inner = u(1) + i(0, 0) + u(0) + b"\x01\x00" + u(0) + label(f"N{k:05d}".encode()) + label(b"")
            inner += b"".join(block(9, pad(*p)) for p in raw)
            body = u(len(inner)) + inner
            clear.append(body + bytes(-len(body) % 8))
        secret = des(b"".join(clear))
        at = 0
        for body in clear:
            main.append(block(7, secret[at:at + len(body)]))
            at += len(body)
        main += [block(9, pad("1", x, y, 20, net)) for x, y, net, *_ in self.tests]
        main = b"".join(main)
        names = b"".join(u(8 + len(n), k) + n.encode() for n, k in index.items())
        head = bytearray(0x40)
        head[:11] = b"XZZPCB V1.0"
        head[0x20:0x2C] = u(0x20, 0x24 + len(main), 0x28 + len(main))
        doc = {"part": [], "net": []}
        for k, (name, _, raw, _, _) in enumerate(self.parts):
            entry = {"reference": f"N{k:05d}", "alias": name}
            if name[0] in "JU":
                entry["pad"] = [{"name": p[0], "diode": "0" if p[4] == "GND" else "OL" if p[4] == "NC" else str(300 + index[p[4]] % 400)} for p in raw]
            doc["part"].append(entry)
        tail = "v6v6555v6v6\n===电压\nPP1V8_S2=1.8V\nPP_BATT=3.8V\n===信号\nPP_VDD_MAIN=主供电\n===PCB附加\n".encode("gb2312")
        return bytes(head) + u(len(main)) + main + u(0) + u(len(names)) + names + tail + json.dumps(doc).encode() + b"\n"

    def truth(self):
        return {"parts": {n: [side, no, [[p, round(x, 2), round(y, 2)] for p, x, y in (true if len(true) < 60 else true[:8])]] for n, side, _, true, no in self.parts},
                "tests": [[side, no, net, round(x, 2), round(y, 2)] for _, _, net, side, x, y, no in self.tests]}


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--dense":
        phone, out = Phone(7, 1, 1).build(), pathlib.Path(sys.argv[2])
    else:
        phone, out = Phone(3, 0.4, 0.02).build(), OUT / "pack.pcb"
    out.write_bytes(phone.data())
    out.with_suffix(".json").write_text(json.dumps(phone.truth(), separators=(",", ":")))
    print(out.name, out.stat().st_size, "octets,", len(phone.parts), "composants,", sum(len(p[2]) for p in phone.parts), "broches")
