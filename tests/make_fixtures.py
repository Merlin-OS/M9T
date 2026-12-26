"""Fabrique la même petite carte inventée dans chaque format pris en charge.

Aucun fichier de fabricant ici. Les variantes chiffrées utilisent des clés de
test sans valeur, avec un chiffrement indépendant du code testé.
"""
import json
import pathlib
import struct
import subprocess
import zlib

OUT = pathlib.Path(__file__).parent / "fixtures"
W, H = 2000, 1000
OUTLINE = [(0, 0), (W, 0), (W, H), (0, H), (0, 0)]
# nom, côté, valeur, broches (numéro, x, y, net)
PARTS = [
    ("U1", "T", "PMIC", [("1", 450, 450, "PP3V3"), ("2", 550, 450, "GND"), ("3", 550, 550, "SIG1"), ("4", 450, 550, "")]),
    ("R1", "T", "10K", [("1", 900, 500, "SIG1"), ("2", 940, 500, "PP3V3")]),
    ("C1", "B", "22uF", [("1", 1200, 300, "PP3V3"), ("2", 1200, 340, "GND")]),
]
NAIL = (1500, 800, "SIG1")
PINS = [(i, p) for i, part in enumerate(PARTS) for p in part[3]]
TEST_DES_KEY = "0123456789abcdef"
TEST_RC6_KEY = [(0x9E3779B9 * (i + 1)) & 0xFFFFFFFF for i in range(44)]


def crlf(lines):
    return ("\r\n".join(lines) + "\r\n").encode()


def brd():
    out = ["str_length:", "0 0", "var_data:", f"{len(OUTLINE)} {len(PARTS)} {len(PINS)} 1", "Format:"]
    out += [f"{x} {y}" for x, y in OUTLINE]
    out.append("Parts:")
    end = 0
    for name, side, _, pins in PARTS:
        end += len(pins)
        out.append(f"{name} {5 if side == 'T' else 10} {end}")
    out.append("Pins:")
    out += [f"{x} {y} -99 {i + 1} {net}" for i, (_, x, y, net) in PINS]
    out += ["Nails:", f"1 {NAIL[0]} {NAIL[1]} 1 {NAIL[2]}"]
    return crlf(out)


def brd_encoded():
    # Inverse de x = ~((c >> 6 & 3) | (c << 2)).
    def enc(b):
        if b in (0, 10, 13):
            return b
        v = ~b & 0xFF
        return ((v & 3) << 6) | (v >> 2)

    return bytes(enc(b) for b in brd())


def brd2():
    flip = lambda side, y: y if side == "T" else H - y
    nets = ["", "PP3V3", "GND", "SIG1"]
    code = {"T": 1, "B": 2}
    out = ["0", f"BRDOUT: {len(OUTLINE)} {W} {H}"] + [f"{x} {y}" for x, y in OUTLINE]
    out += ["", f"NETS: {len(nets) - 1}"] + [f"{i} {n}" for i, n in enumerate(nets) if n]
    out += ["", f"PARTS: {len(PARTS)}"]
    first = 0
    for name, side, _, pins in PARTS:
        out.append(f"{name} 0 0 10 10 {first} {code[side]}")
        first += len(pins)
    out += ["", f"PINS: {len(PINS)}"]
    out += [f"{x} {flip(PARTS[i][1], y)} {nets.index(net)} {code[PARTS[i][1]]}" for i, (_, x, y, net) in PINS]
    out += ["", "NAILS: 1", f"1 {NAIL[0]} {NAIL[1]} {nets.index(NAIL[2])} 1"]
    return crlf(out)


def bdv_plain():
    i3 = lambda v: f"{v / 1000:.3f}"
    out = ["<<format.asc>>"] + ["entete"] * 8 + [f"{i3(x)} {i3(y)}" for x, y in OUTLINE]
    out += ["<<pins.asc>>"] + ["entete"] * 8
    for name, side, _, pins in PARTS:
        out.append(f"Part {name} ({side})")
        out += [f"  {k + 1} {num} {i3(x)} {i3(y)} 1 {net}" for k, (num, x, y, net) in enumerate(pins)]
    out += ["<<nails.asc>>"] + ["entete"] * 7
    out.append(f"$1 {i3(NAIL[0])} {i3(NAIL[1])} 1 A1 (T) #1 {NAIL[2]}")
    return crlf(out)


def bdv():
    data, key, out = bdv_plain(), 0xA0, bytearray()
    for i, c in enumerate(data):
        if c == 13 and data[i + 1] == 10:
            key += 1
        out.append(c if c in (0, 10, 13) else (key - c) & 0xFF)
        if key > 285:
            key = 159
    return bytes(out)


def bvr1():
    i3 = lambda v: f"{v / 1000:.3f}"
    out = ["BVRAW_FORMAT_1", "<<Layout>>", "", *[f"{i3(x)}, {i3(y)}" for x, y in OUTLINE], "<<Pin>>", ""]
    for name, side, _, pins in PARTS:
        out += [f"{name}\t({side})\t{num}\t{num}\t{i3(x)}\t{i3(y)}\t1\t{net}" for num, x, y, net in pins]
    out += ["<<Nail>>", "", f"$1\t{i3(NAIL[0])}\t{i3(NAIL[1])}\t1\tA1\t(T)\t#1\t{NAIL[2]}"]
    return crlf(out)


def bvr3():
    out = ["BVRAW_FORMAT_3"]
    for name, side, _, pins in PARTS:
        ox, oy = pins[0][1], pins[0][2]
        out += [f"PART_NAME {name}", f"   PART_SIDE {side}", f"   PART_ORIGIN {ox} {oy}", "   PART_MOUNT SMD"]
        for num, x, y, net in pins:
            out += [f"   PIN_ID {name}-{num}", f"      PIN_NUMBER {num}", f"      PIN_SIDE {side}",
                    f"      PIN_ORIGIN {x - ox} {y - oy}", "      PIN_RADIUS 8", f"      PIN_NET {net}", "   PIN_END"]
        out.append("PART_END")
    segs = " ".join(f"{a[0]} {a[1]} {b[0]} {b[1]}" for a, b in zip(OUTLINE, OUTLINE[1:]))
    return crlf(out + ["OUTLINE_SEGMENTED " + segs])


def gencad():
    out = ["$HEADER", "GENCAD 1.4", 'USER "test"', "UNITS USER 1000", "$ENDHEADER", "$BOARD"]
    out += [f"LINE {a[0]} {a[1]} {b[0]} {b[1]}" for a, b in zip(OUTLINE, OUTLINE[1:])]
    out += ["$ENDBOARD", "$PADS", "PAD P16 RECTANGULAR -1", "RECTANGLE -8 -10 16 20", "$ENDPADS"]
    out += ["$PADSTACKS", "PADSTACK S16 0", "PAD P16 TOP 0 0", "$ENDPADSTACKS", "$SHAPES"]
    comps, devs, nodes = [], [], {}
    for name, side, value, pins in PARTS:
        # Composant tourné de 90° : la forme est stockée tournée à l'envers,
        # et en miroir pour le dessous.
        ox, oy = pins[0][1], pins[0][2]
        out.append(f"SHAPE F_{name}")
        for num, x, y, net in pins:
            dx, dy = y - oy, -(x - ox)
            if side == "B":
                dx = -dx
            out.append(f'PIN "{num}" S16 {dx} {dy} TOP 0 0')
            if net:
                nodes.setdefault(net, []).append(f"NODE {name} {num}")
        comps += [f"COMPONENT {name}", f"PLACE {ox} {oy}", f"LAYER {'TOP' if side == 'T' else 'BOTTOM'}", "ROTATION 90",
                  f"SHAPE F_{name} {'MIRRORY FLIP' if side == 'B' else '0 0'}", f"DEVICE D_{name}"]
        devs += [f"DEVICE D_{name}", f'PART "{value} ref"', f'VALUE "{value}"']
    out += ["$ENDSHAPES", "$COMPONENTS", *comps, "$ENDCOMPONENTS", "$DEVICES", *devs, "$ENDDEVICES", "$SIGNALS"]
    for net, list_ in nodes.items():
        out += [f"SIGNAL {net}", *list_]
    out += ["$ENDSIGNALS", "$TESTPINS", f"TESTPIN TP1 {NAIL[0]} {NAIL[1]} {NAIL[2]} S16", "$ENDTESTPINS"]
    out += ["$ROUTES", "ROUTE SIG1", "TRACK 5", "LAYER TOP", "LINE 550 550 900 500", "$ENDROUTES"]
    return crlf(out)


def panel():
    i3 = lambda v: f"{v / 1000:.3f}"
    out = ["###Panel Added"]
    for name, side, value, pins in PARTS:
        out.append(f"COMP {name} {value} x x {i3(pins[0][1])} {i3(pins[0][2])} {1 if side == 'T' else 2} 0")
        out += [f"C_PIN {name}-{num} {i3(x)} {i3(y)} 0 0 0 S16 /{net or 'NC'}" for num, x, y, net in pins]
    out += [f"NET /{NAIL[2]}", f"N_VIA {i3(NAIL[0])} {i3(NAIL[1])} V 1 0"]
    return crlf(out)


def fz():
    a = ["A!REFDES!COMP_INSERTION_CODE!SYM_NAME!SYM_MIRROR!SYM_ROTATE!"]
    a += [f"S!{name}!1!PKG!{'YES' if side == 'B' else 'NO'}!0!" for name, side, _, _ in PARTS]
    a += ["A!NET_NAME!REFDES!PIN_NUMBER!PIN_NAME!PIN_X!PIN_Y!TEST_POINT!RADIUS!"]
    a += [f"S!{net}!{PARTS[i][0]}!{num}!N{num}!{x}.00!{y}.00!!8!" for i, (num, x, y, net) in PINS]
    a += ["A!TESTVIA!NET_NAME!REFDES!PIN_NUMBER!PIN_NAME!VIA_X!VIA_Y!TEST_POINT!RADIUS!",
          f"S!Y!{NAIL[2]}!U1!3!N3!{NAIL[0]}!{NAIL[1]}!T!8!"]
    b = ["Carte de test", "PARTNUMBER\tDESCRIPTION\tQTY\tLOCATION\tPARTNUMBER2"]
    b += [f"{i}\t{value}\t1\t{name}\t" for i, (name, _, value, _) in enumerate(PARTS)]
    text, desc = crlf(a), crlf(b)
    z1, z2 = zlib.compress(text), zlib.compress(desc)
    tail = struct.pack("<I", len(desc)) + z2
    return struct.pack("<I", len(text)) + z1 + tail + struct.pack("<I", len(tail) + 4)


def rc6_encrypt(data, key):
    m = 0xFFFFFFFF
    rot = lambda v, n: ((v << (n & 31)) | (v >> ((32 - n) & 31))) & m
    reg, out = bytes(16), bytearray()
    for byte in data:
        a, b, c, d = struct.unpack("<4I", reg)
        b, d = (b + key[0]) & m, (d + key[1]) & m
        for i in range(1, 21):
            t, u = rot(b * (2 * b + 1) & m, 5), rot(d * (2 * d + 1) & m, 5)
            a, c = (rot(a ^ t, u) + key[2 * i]) & m, (rot(c ^ u, t) + key[2 * i + 1]) & m
            a, b, c, d = b, c, d, a
        out.append(byte ^ ((a + key[42]) & 255))
        reg = reg[1:] + bytes([out[-1]])
    return bytes(out)


def des(data):
    data += bytes(-len(data) % 8)
    cmd = ["openssl", "enc", "-des-ecb", "-K", TEST_DES_KEY, "-nopad"]
    run = subprocess.run(cmd, input=data, capture_output=True)
    if run.returncode:
        run = subprocess.run(cmd + ["-provider", "legacy", "-provider", "default"], input=data, capture_output=True, check=True)
    return run.stdout


def xzz(xor=0, tail=b""):
    u = lambda *v: struct.pack(f"<{len(v)}I", *v)
    i = lambda *v: struct.pack(f"<{len(v)}i", *[round(n * 10000) for n in v])
    block = lambda kind, body: bytes([kind]) + u(len(body)) + body
    nets = {"PP3V3": 1, "GND": 2, "Net3": 3, "NC": 4}
    index = lambda net: nets["Net3" if net == "SIG1" else net or "NC"]

    def pad(num, x, y, net, size, reading=b""):
        geo = (i(size, size + 4) + b"\x02") * 3
        return u(1) + i(x, y) + u(0, 0, len(num)) + num.encode() + geo + bytes(5) + u(index(net)) + u(len(reading)) + reading + bytes(4)

    def label(text):
        return b"\x06" + u(30 + len(text)) + u(17) + bytes(12) + u(0, 0) + b"\x01\x00" + u(len(text)) + text

    main = b"".join(block(5, u(28) + i(*a, *b) + u(0, 0)) for a, b in zip(OUTLINE, OUTLINE[1:]))
    main += block(5, u(1) + i(550, 550, 900, 500, 5) + u(nets["Net3"]))
    main += block(2, i(700, 520, 20, 10) + u(1, 16, nets["Net3"], 0))
    for name, _, value, pins in PARTS:
        inner = u(1) + i(0, 0) + u(0) + b"\x01\x00" + u(3) + b"PKG" + label(("N_" + name).encode()) + label(value.encode())
        for k, (num, x, y, net) in enumerate(pins):
            inner += block(9, pad(num, x, y, net, 14 + k))
        main += block(7, des(u(len(inner)) + inner))
    main += block(9, pad("TP1", *NAIL, 18))
    names = b"".join(u(8 + len(n), k) + n.encode() for n, k in nets.items())
    head = bytearray(0x40)
    head[:11] = b"XZZPCB V1.0"
    head[0x20:0x2C] = u(0x20, 0x24 + len(main), 0x28 + len(main))
    head[0x10] = 0
    body = bytes(head) + u(len(main)) + main + u(0) + u(len(names)) + names
    if xor:
        body = bytes(b ^ xor for b in body)
        # L'octet 0x10 vaut 0 en clair : une fois masqué, il donne la clé.
    return body + tail


def xzz_tail():
    doc = {"part": [{"reference": "N_" + p[0], "alias": p[0]} for p in PARTS], "net": [{"name": "Net3", "alias": "SIG1"}]}
    doc["part"][0]["pad"] = [{"name": "1", "diode": "452"}, {"name": "3", "diode": "OL"}]
    old = "v6v6555v6v6===阻值\n=0=N_U1(2)\n=451=N_R1(2)\n=452=N_C1(1)\n===PCB附加\n"
    return old.encode("gb2312") + json.dumps(doc).encode() + b"\n"


FILES = {
    "plain.brd": brd, "encoded.brd": brd_encoded, "board.brd2": brd2, "plain.bdv": bdv_plain, "encoded.bdv": bdv,
    "v1.bvr": bvr1, "v3.bvr": bvr3, "gencad.cad": gencad, "panel.cad": panel, "plain.fz": fz,
    "encrypted.fz": lambda: rc6_encrypt(fz(), TEST_RC6_KEY),
    "phone.pcb": lambda: xzz(0, xzz_tail()), "phone-xor.pcb": lambda: xzz(0x5A, xzz_tail()),
}

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for name, make in FILES.items():
        (OUT / name).write_bytes(make())
        print(name, (OUT / name).stat().st_size)
