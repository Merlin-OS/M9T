"""Fabrique deux .pcb PADS inventés, pour essayer le lecteur src/pads.js.

    python3 tests/make_pads.py

    pads.pcb       la même petite carte que les autres formats, avec un composant dessous
    pads-flat.pcb  une carte redessinée : une seule couche, les deux faces côte à côte

Rien ne vient d'une vraie carte. Seule la disposition des tables suit les vrais fichiers.
"""
import math
import pathlib
import struct
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from make_fixtures import H, OUT, PARTS, W  # noqa: E402

MIL, DEGREE = 38100, 1800000
SIZE = {4: 64, 10: 112, 11: 20, 12: 12, 13: 20, 14: 112, 15: 36, 16: 8, 17: 224, 19: 88, 22: 112, 23: 424, 24: 68, 62: 48}


class Pads:
    """Pastilles, empreintes, types, composants, nets, dessins : chacun reçoit un numéro."""

    def __init__(self):
        self.pads, self.decals, self.types, self.parts = [], [], [], []
        self.nets, self.links, self.drawings, self.tracks = [], [], [], 0

    def pad(self, code, width, long=0, rot=0, drill=0):
        self.pads.append((code, width, long, rot, drill))
        return len(self.pads) - 1

    def decal(self, name, spots, default, special=(), lines=()):
        self.decals.append((name, spots, [(0, default), *special]))
        if lines:
            self.draw(name, 2, 0, 0, lines)
        return len(self.decals) - 1

    def type(self, name, pins):
        self.types.append((name, pins))
        return len(self.types) - 1

    def part(self, name, x, y, rot, kind, decal, bottom=False):
        self.parts.append((name, x, y, rot, kind, decal, bottom))
        return len(self.parts) - 1

    def net(self, name, pins):
        """pins : [(composant, broche)], reliées en chaîne comme le fait le logiciel."""
        self.nets.append((name, pins[0] if pins else (-1, -1), max(len(pins) - 1, 0)))
        self.links += list(zip(pins, pins[1:]))

    def draw(self, name, kind, x, y, pieces):
        """pieces : [(code, [(x, y) ou (x, y, départ, ouverture, cx, cy, r)])]"""
        self.drawings.append((name, kind, x, y, pieces))

    def spots(self, part):
        _, px, py, rot, _, decal, bottom = part
        a = math.radians(rot)
        for x, y in self.decals[decal][1]:
            x = -x if bottom else x
            yield px + x * math.cos(a) - y * math.sin(a), py + x * math.sin(a) + y * math.cos(a)

    def build(self):
        count = dict.fromkeys(range(75), 0)
        spots = [s for d in self.decals for s in d[1]]
        choices = [c for d in self.decals for c in d[2]]
        pins = [p for t in self.types for p in t[1]]
        pieces = [p for d in self.drawings for p in d[4]]
        points = [p for _, pts in pieces for p in pts]
        arcs = [p for p in points if len(p) > 2]
        for k, items in {4: self.pads, 10: self.drawings, 11: pieces, 12: points, 13: arcs, 14: self.decals, 15: spots, 16: choices,
                         17: self.types, 19: pins, 22: self.parts, 23: self.nets, 24: self.links}.items():
            count[k] = len(items)
        count[1], count[62] = 75, 2 if self.tracks else 0
        size = {k: n * SIZE.get(k, 0) for k, n in count.items()}
        size[1], size[3], size[18], size[21] = 75 * 16, 500, 200, 200  # 21 : de la place après la dernière fiche
        size[25], size[26] = 288, 0
        start, at = {}, 6 + 75 * 16 + size[2] + size[3]
        for k in range(4, 75):
            start[k] = at
            at += size[k]
        out = bytearray(at + 64 + 42)
        put = lambda pos, *v: struct.pack_into(f"<{len(v)}i", out, pos, *v)
        mil = lambda pos, *v: put(pos, *[round(n * MIL) for n in v])
        text = lambda pos, s: out.__setitem__(slice(pos, pos + len(s)), s.encode())

        out[0:4] = b"\x00\xff\x27\x20"
        for k in range(1, 75):
            put(10 + 16 * k, count[k], size[k])
        text(len(out) - 42, "{2FE18320-6448-11d1-A412-000000000000}")

        for n, (code, width, long, rot, drill) in enumerate(self.pads):
            r = start[4] - 28 + 64 * n
            mil(r + 28, width, drill, long)
            put(r + 48, round(rot * DEGREE))
            out[r + 56:r + 58] = bytes([0xFE, code])

        spot = choice = 0
        for n, (name, places, chosen) in enumerate(self.decals):
            r = start[14] + 112 * n
            text(r, name)
            put(r + 44, choice)
            put(r + 68, spot, len(places))
            put(r + 88, len(chosen))
            for x, y in places:
                mil(start[15] + 36 * spot, x, y)
                spot += 1
            for pair in chosen:
                put(start[16] + 8 * choice, *pair)
                choice += 1

        pin = 0
        for n, (name, names) in enumerate(self.types):
            r = start[17] - 44 + 224 * n
            text(r + 44, name)
            put(r + 224, n, pin)  # rangé dans la fiche suivante
            for p in names:
                text(start[19] + 88 * pin + 1, "U" + p)
                pin += 1

        for n, part in enumerate(self.parts):
            name, x, y, rot, kind, decal, bottom = part
            r = start[22] - 44 + 112 * n
            text(r + 44, name)
            mil(r + 60, x, y)
            put(r + 68, round(rot * DEGREE), int(bottom))
            where = list(self.spots(part))
            mil(r + 76, min(p[0] for p in where) - 5, min(p[1] for p in where) - 5, max(p[0] for p in where) + 5, max(p[1] for p in where) + 5)
            put(r + 112 + 4, kind, decal)

        for n, ((a, i), (b, j)) in enumerate(self.links):
            r = start[24] - 36 + 68 * n
            put(r + 60, a, b, i, j)
        for n, (name, (part, first), links) in enumerate(self.nets):
            r = start[23] - 44 + 424 * n
            put(r + 60, links, part, first)
            text(r + 76, name)

        piece = point = arc = 0
        for n, (name, kind, x, y, items) in enumerate(self.drawings):
            r = start[10] - 44 + 112 * n
            text(r + 44, name)
            mil(r + 88, x, y)
            put(r + 112 + 8, piece, point, arc)
            put(r + 112 + 24, len(items), kind)
            own = 0
            for code, pts in items:
                q = start[11] - 12 + 20 * piece
                put(q + 16, len(pts))
                out[q + 20] = code
                piece += 1
                for p in pts:
                    mil(start[12] + 12 * point, p[0], p[1])
                    put(start[12] + 12 * point + 8, own if len(p) > 2 else -1)
                    if len(p) > 2:
                        _, _, a, sweep, cx, cy, rr = p
                        mil(start[13] + 20 * arc, cx - rr, cy - rr, cx + rr, cy + rr)
                        struct.pack_into("<hh", out, start[13] + 20 * arc + 16, round(a * 10), round(sweep * 10))
                        arc, own = arc + 1, own + 1
                    point += 1

        if self.tracks:
            put(start[62] + 16, 0x1000, 2)  # un via, qui n'est pas une piste
            put(start[62] + 32 + 32, 0, 3)
        return bytes(out)


def plain():
    p = Pads()
    small = p.pad(1, 20, 30)
    p.nets.append(("___Unassigned_Obstacles_", (-1, -1), 0))
    lines = {}
    for name, side, _, pins in PARTS:
        cx, cy = sum(q[1] for q in pins) / len(pins), sum(q[2] for q in pins) / len(pins)
        back = side == "B"
        # Dessous et tourné : la place enregistrée est celle d'avant.
        rot = 60 if back else 0
        a = math.radians(-rot)
        local = []
        for _, x, y, _ in pins:
            dx, dy = x - cx, y - cy
            lx, ly = dx * math.cos(a) - dy * math.sin(a), dx * math.sin(a) + dy * math.cos(a)
            local.append((-lx if back else lx, ly))
        frame = [(1, [(-40, -40), (40, -40), (40, 40), (-40, 40)])] if back else ()
        decal = p.decal("DEC_" + name, local, small, lines=frame)
        part = p.part(name, cx, cy, rot, p.type("TYPE_" + name, [q[0] for q in pins]), decal, back)
        for k, q in enumerate(pins):
            if q[3]:
                lines.setdefault(q[3], []).append((part, k + 1))
    for name, pins in lines.items():
        p.net(name, pins)
    p.draw("BORD", 1, 0, 0, [(1, [(0, 0), (W, 0), (W, H), (0, H)])])
    p.tracks = 1
    return p.build()


def flat():
    """Deux faces côte à côte. L'encoche en haut à gauche passe à droite sur le dessous."""
    p = Pads()
    ball, pad, big = p.pad(2, 10), p.pad(1, 8, 20), p.pad(0, 30, 60, 90)
    grid = [(c * 20 - 40, 40 - r * 20) for r in range(5) for c in range(5)]
    names = ["ABCDE"[r] + str(c + 1) for r in range(5) for c in range(5)]
    bga = p.decal("7", grid, ball, lines=[(1, [(-55, -55), (55, -55), (55, 55), (-55, 55)])])
    two = p.decal("8", [(-20, 0), (20, 0)], pad, lines=[(1, [(-32, -8), (32, -8), (32, 8), (-32, 8)])])
    # Une empreinte de 4 broches pour un type qui n'en nomme que 3, et une pastille à part.
    odd = p.decal("SOT-4", [(-30, -30), (30, -30), (30, 30), (-30, 30)], pad, special=[(4, big)], lines=[(1, [(a, -38), (b, -38), (b, 38), (a, 38)]) for a, b in ((-38, -22), (-10, 10), (22, 38))])
    ell = p.decal("NAPPE", [(10, 10), (390, 10), (10, 290)], ball, lines=[(1, [(0, 0), (400, 0), (400, 20), (20, 20), (20, 300), (0, 300)])])
    t_bga, t_two, t_odd, t_ell = p.type("7", names), p.type("8", ["1", "2"]), p.type("9", ["C", "B", "E"]), p.type("10", ["1", "2", "3"])

    u1 = p.part("U1", 300, 300, 0, t_bga, bga)
    c1 = p.part("C1", 500, 300, 30, t_two, two)
    q1 = p.part("Q1", 300, 600, 0, t_odd, odd)
    u2 = p.part("U2", 1400, 300, 90, t_bga, bga)
    c2 = p.part("C2", 1600, 700, 30, t_two, two)
    fx = p.part("FX1", 1150, 60, 0, t_ell, ell)
    p.net("NC", [(u1, 1), (u2, 25)])
    p.net("$$$12", [(u1, 2), (c1, 1)])
    p.nets.append(("PP1V8", (c1, 1), 1))
    p.net("GND", [(c1, 2), (u2, 3), (q1, 1), (fx, 1), (fx, 2)])
    p.net("RESET_L_BUF", [(u1, 7), (u2, 7)])
    p.net("USB_RST/RESET_L", [(u1, 25), (u2, 1), (c2, 1)])
    p.links.append(((q1, 2), (q1, 3)))  # reliées, mais aucune ligne ne les nomme

    # Contour en lignes libres, avec un arrondi de rayon 100 et une encoche.
    def half(x, side):
        at = lambda px, py: (px if side > 0 else 800 - px, py)
        rows = [[at(100, 0), at(800, 0)], [at(800, 0), at(800, 900)], [at(800, 900), at(200, 900)], [at(200, 900), at(200, 800)], [at(200, 800), at(0, 800)], [at(0, 800), at(0, 100)]]
        cx, cy = at(100, 100)
        start, sweep = (180, 90) if side > 0 else (0, -90)
        rows.append([(*at(0, 100), start, sweep, cx, cy, 100), at(100, 0)])
        for n, row in enumerate(rows):
            p.draw(f"D{x}{n}", 0, x, 0, [(0, row)])

    half(0, 1)
    half(1000, -1)
    p.draw("TROU", 0, 600, 600, [(2, [(-27, 0), (27, 0)])])
    return p.build()


if __name__ == "__main__":
    for name, data in {"pads.pcb": plain(), "pads-flat.pcb": flat()}.items():
        (OUT / name).write_bytes(data)
        print(name, len(data), "octets")
