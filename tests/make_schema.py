"""Fabrique une carte inventée et son schéma PDF, en clair et chiffré (demande PyMuPDF).
   py tests/make_schema.py
"""
import pathlib

import fitz

OUT = pathlib.Path(__file__).parent / "fixtures"

# Repère, écart des broches (mils), lignes sous le repère, ligne au-dessus. Rien ne vient d'une vraie carte.
STACKS = [
    ("C101", 250, ["22UF", "20%", "25V", "POLY-TANT", "CASED2-SM"], ""),
    ("C102", 250, ["22UF", "20%", "25V", "POLY-TANT", "CASED2-SM"], "NOSTUFF"),
    ("C103", 30, ["0.1UF", "10%", "6.3V", "CERM-X5R", "0402"], ""),
    ("C104", 110, ["1000PF", "5%", "2KV", "X7R", "1206"], ""),
    ("C105", 107, ["220UF", "20%", "6.3V", "TANT", "CASE-B-SM"], ""),
    ("L101", 252, ["0.47UH-20%-12A", "PXMS082D-SM"], ""),
    ("L102", 50, ["1.0UH-20%-4A", "PXKA20161B-COMBO"], ""),
    ("U101", 0, ["ABC1234X", "QFN"], ""),
    ("ZT101", 0, ["BOSS-3.0OD1.75ID-1.25H-SM"], ""),
]
# Résistances couchées : repère au-dessus, valeur sur le dessin, broches 1 et 2 de chaque côté.
FLAT = [("R101", 20, "100K", "201", ""), ("R102", 30, "10.0", "402", "NOSTUFF"), ("R103", 20, "0", "0201", ""), ("R104", 193, "0.002", "2010", ""),
        ("R105", 20, "", "201", ""), ("R106", 110, "47K", "0201", "")]  # sans valeur ; boîtier impossible pour cet écart


COILS = [(n, 52) for n in ("L201", "L202", "L203", "L304", "L305", "L306")]


def schema():
    doc = fitz.open()
    page = doc.new_page(width=900, height=500)

    def write(text, x, y, size):
        page.insert_text((x, y), text, fontname="cour", fontsize=size)

    for i, (name, _, lines, above) in enumerate(STACKS):
        x, y = 60 + (i % 5) * 165, 90 + (i // 5) * 170
        if above:
            write(above, x, y - 11, 8)
        write(name, x, y, 11)
        write(lines[0], x, y + 9, 9)
        for k, line in enumerate(lines[1:]):
            write(line, x, y + 15 + k * 6, 6)
        write("1", x - 10, y + 2, 6)
        write("2", x - 10, y + 40, 6)
    page = doc.new_page(width=900, height=500)
    write("Notes: R102 is optional", 40, 40, 12)
    for i, (name, _, value, box, above) in enumerate(FLAT):
        x, y = 80 + (i % 4) * 190, 120 + (i // 4) * 150
        if above:
            write(above, x, y - 11, 8)
        write(name, x, y, 11)
        if value:
            write(value, x + 8, y + 9, 9)
        write("1", x - 16, y + 16, 6)
        write("2", x + 50, y + 16, 6)
        write("5%", x + 8, y + 26, 6)
        write(box, x + 8, y + 32, 6)
    # Colonnes de bobines, repère sous le dessin et « NOSTUFF » au-dessus : plus près du repère
    # précédent que du sien. L201 à L203 sont absentes toutes les trois, dans l'autre colonne L305 seule.
    page = doc.new_page(width=900, height=700)
    for x, names, off in ((150, ("L201", "L202", "L203"), "L201 L202 L203"), (550, ("L304", "L305", "L306"), "L305")):
        for i, name in enumerate(names):
            y = 80 + i * 160
            if name in off:
                write("NOSTUFF", x, y, 11)
                write("GND_VOID=TRUE", x, y + 15, 11)
            write("370-OHM", x, y + 104, 8)
            write(name, x, y + 118, 13)
    return doc


def board():
    nets, parts, pins = ["GND", "PPBUS", "SIG1"], [], []

    def part(name, at):
        parts.append(f"{name} 0 0 10 10 {len(pins)} 1")
        for x, y, net in at:
            pins.append(f"{round(x)} {round(y)} {net} 1")

    for i, (name, pitch, *_) in enumerate(STACKS + FLAT + COILS):
        x, y = 400 + (i % 5) * 700, 400 + (i // 5) * 700
        if name == "U101":
            part(name, [(x + dx, y + k * 40, 1 + k % 3) for dx in (0, 160) for k in range(4)])
        elif pitch:
            part(name, [(x, y, 2), (x + pitch, y, 1)])
        else:
            part(name, [(x, 1045, 1)])  # l'entretoise agrandie passe dans la case voisine de l'index
    # Un petit connecteur : deux contacts, deux pattes.
    part("J101", [(3600, 2300, 2), (3647, 2300, 1), (3555, 2449, 1), (3692, 2449, 1)])
    text = ["0", "BRDOUT: 5 4000 4000", "0 0", "4000 0", "4000 4000", "0 4000", "0 0", "", f"NETS: {len(nets)}"]
    text += [f"{i + 1} {n}" for i, n in enumerate(nets)] + ["", f"PARTS: {len(parts)}", *parts, "", f"PINS: {len(pins)}", *pins, "", "NAILS: 0", ""]
    return "\n".join(text)


ALL = fitz.PDF_PERM_PRINT | fitz.PDF_PERM_COPY | fitz.PDF_PERM_ACCESSIBILITY
(OUT / "schema.brd").write_text(board(), "utf-8", newline="\n")
doc = schema()
doc.save(OUT / "schema.pdf", deflate=True, use_objstms=1, no_new_id=True)
for name, how, perms, user in [
    ("schema-aes.pdf", fitz.PDF_ENCRYPT_AES_128, ALL, ""),
    ("schema-rc4.pdf", fitz.PDF_ENCRYPT_RC4_128, ALL, ""),
    ("schema-sans-copie.pdf", fitz.PDF_ENCRYPT_AES_128, fitz.PDF_PERM_PRINT, ""),
    ("schema-mot-de-passe.pdf", fitz.PDF_ENCRYPT_AES_128, ALL, "inconnu"),
]:
    doc.save(OUT / name, deflate=True, encryption=how, permissions=perms, owner_pw="essai", user_pw=user)
print("Fichiers ecrits :", ", ".join(sorted(p.name for p in OUT.glob("schema*"))))
