"""Fabrique la carte d'essai commune (C1, R1, U1) aux formats KiCad, Eagle, IPC-D-356 et en texte
   d'un format inconnu. Pièces tournées et retournées exprès ; places calculées à la main.
   py tests/make_cad.py
"""
import pathlib

OUT = pathlib.Path(__file__).parent / "fixtures"
mm = lambda mils: f"{mils * 0.0254:.4f}".rstrip("0").rstrip(".")


def save(name, text):
    (OUT / name).write_text(text, "utf-8", newline="\n")


# KiCad : y vers le bas, donc négatif ici. U1 tournée de 90°, R1 de 180°, C1 dessous.
def pad(num, x, y, net, layer, turn, w=0.6, h=0.5):
    return f'    (pad "{num}" smd rect (at {mm(x)} {mm(y)} {turn}) (size {w} {h}) (layers "{layer}.Cu" "{layer}.Paste" "{layer}.Mask") {net})\n'


def kicad(old):
    word = "module" if old else "footprint"
    ids = {"PP3V3": 1, "GND": 2, "SIG1": 3}
    net = lambda n: f'(net {ids[n]} "{n}")' if n else ""

    def text(kind, value):
        if old:
            return f'    (fp_text {kind.lower()} {value} (at 0 -2) (layer F.SilkS) (effects (font (size 1 1))))\n'
        return f'    (property "{kind}" "{value}" (at 0 -2 0) (layer "F.SilkS"))\n'

    t = "(kicad_pcb (version 20171130) (host pcbnew 5.1)\n" if old else '(kicad_pcb (version 20240108) (generator "pcbnew")\n'
    t += '  (net 0 "")\n' + "".join(f'  (net {i} "{n}")\n' for n, i in ids.items())
    if old:  # un coin arrondi, décrit par son centre, son premier point et un angle
        t += f'  (gr_arc (start {mm(100)} {mm(-900)}) (end 0 {mm(-900)}) (angle 90) (layer Edge.Cuts) (width 0.1))\n'
        for a in [(100, -1000, 2000, -1000), (2000, -1000, 2000, 0), (2000, 0, 0, 0), (0, 0, 0, -900)]:
            t += f"  (gr_line (start {mm(a[0])} {mm(a[1])}) (end {mm(a[2])} {mm(a[3])}) (layer Edge.Cuts) (width 0.1))\n"
    else:
        t += f'  (gr_rect (start 0 {mm(-1000)}) (end {mm(2000)} 0) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))\n'
    t += f'  ({word} "Package:QFN-4 (essai)" (layer "F.Cu") (at {mm(500)} {mm(-500)} 90)\n' + text("Reference", "U1") + text("Value", "PMIC")
    for n, x, y, name in [(1, -50, -50, "PP3V3"), (2, -50, 50, "GND"), (3, 50, 50, "SIG1"), (4, 50, -50, "")]:
        t += pad(n, x, y, net(name), "F", 90)
    # Une ouverture dans la pâte à souder n'est pas une broche.
    t += '    (pad "" smd rect (at 0 0 90) (size 1 1) (layers "F.Paste"))\n  )\n'
    t += f'  ({word} "Resistor_SMD:R_0402_1005Metric" (layer "F.Cu") (at {mm(920)} {mm(-500)} 180)\n' + text("Reference", "R1") + text("Value", "10K")
    t += ("" if old else "    (attr smd dnp)\n") + pad(1, 20, 0, net("SIG1"), "F", 180) + pad(2, -20, 0, net("PP3V3"), "F", 180) + "  )\n"
    t += f'  ({word} "Capacitor_SMD:C_0402_1005Metric" (layer "B.Cu") (at {mm(1200)} {mm(-320)} 90)\n' + text("Reference", "C1") + text("Value", "22uF")
    t += pad(1, -20, 0, net("PP3V3"), "B", 90, 0.8, 0.4) + pad(2, 20, 0, net("GND"), "B", 90, 0.8, 0.4) + "  )\n"
    t += f'  ({word} "MountingHole" (layer "F.Cu") (at 5 -5)\n' + text("Reference", "H1") + '    (pad "" np_thru_hole circle (at 0 0) (size 3 3) (drill 3) (layers "*.Mask"))\n  )\n'
    t += f'  (segment (start {mm(550)} {mm(-550)}) (end {mm(900)} {mm(-500)}) (width 0.2) (layer "F.Cu") (net 3))\n'
    t += f'  (segment (start {mm(600)} {mm(-600)}) (end {mm(700)} {mm(-600)}) (width 0.2) (layer "In1.Cu") (net 3))\n'
    t += f'  (via (at {mm(700)} {mm(-520)}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 3))\n)\n'
    return t


save("kicad.kicad_pcb", kicad(False))
save("kicad-ancien.kicad_pcb", kicad(True))

# Eagle : y vers le haut. MR90 : tournée de 90°, puis retournée sous la carte.
smd = lambda n, x, y, dx=0.6, dy=0.5: f'<smd name="{n}" x="{mm(x)}" y="{mm(y)}" dx="{dx}" dy="{dy}" layer="1"/>'
wire = lambda a, layer, more="": f'<wire x1="{mm(a[0])}" y1="{mm(a[1])}" x2="{mm(a[2])}" y2="{mm(a[3])}" width="0.2" layer="{layer}"{more}/>'
edge = [((100, 0, 2000, 0), ""), ((2000, 0, 2000, 1000), ""), ((2000, 1000, 0, 1000), ""), ((0, 1000, 0, 100), ""), ((0, 100, 100, 0), ' curve="90"')]
save("eagle.brd", f"""<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2"><drawing><board>
<plain>{"".join(wire(a, 20, c) for a, c in edge)}</plain>
<libraries><library name="essai"><packages>
<package name="QFN4">{smd(1, -50, 50)}{smd(2, -50, -50)}{smd(3, 50, -50)}{smd(4, 50, 50)}</package>
<package name="R0402">{smd(1, 20, 0)}{smd(2, -20, 0)}</package>
<package name="C0402">{smd(1, -20, 0)}{smd(2, 20, 0)}</package>
</packages></library></libraries>
<elements>
<element name="U1" library="essai" package="QFN4" value="PMIC" x="{mm(500)}" y="{mm(500)}" rot="R90"/>
<element name="R1" library="essai" package="R0402" value="10K &amp; 1%" x="{mm(920)}" y="{mm(500)}"/>
<element name="C1" library="essai" package="C0402" value="22uF" x="{mm(1200)}" y="{mm(320)}" rot="MR90"/>
</elements>
<signals>
<signal name="PP3V3"><contactref element="U1" pad="1"/><contactref element="R1" pad="2"/><contactref element="C1" pad="1"/></signal>
<signal name="GND"><contactref element="U1" pad="2"/><contactref element="C1" pad="2"/></signal>
<signal name="SIG1"><contactref element="U1" pad="3"/><contactref element="R1" pad="1"/>{wire((550, 550, 900, 500), 1)}{wire((600, 600, 700, 600), 19)}<via x="{mm(700)}" y="{mm(520)}" extent="1-16" drill="0.3"/></signal>
</signals></board></drawing></eagle>
""".replace(smd(1, 20, 0) + smd(2, -20, 0), smd(1, -20, 0) + smd(2, 20, 0)))

PINS = [("U1", 1, 450, 450, "PP3V3", 1), ("U1", 2, 550, 450, "GND", 1), ("U1", 3, 550, 550, "SIG1", 1), ("U1", 4, 450, 550, "", 1),
        ("R1", 1, 900, 500, "SIG1", 1), ("R1", 2, 940, 500, "PP3V3", 1), ("C1", 1, 1200, 300, "PP3V3", 2), ("C1", 2, 1200, 340, "GND", 2)]

rows = ["C  Carte d'essai", "P  JOB   essai", "P  UNITS CUST 0", "P  NNAME1  PP3V3"]
for ref, num, x, y, net, side in PINS:
    rows.append(f"327{'NNAME1' if net == 'PP3V3' else net or 'N/C':<14}   {ref:<6}-{num:<4}      A{side:02d}X+{x * 10:06d}Y+{y * 10:06d}X0236Y0197R000S0")
rows += [f"317{'SIG1':<14}   VIA         D0118PA00X+{7000:06d}Y+{5200:06d}X0236Y0000R000S0", "999", ""]
save("test.d356", "\n".join(rows))

# Ni titre ni nom de format : des colonnes en pouces, à comprendre.
save("inconnu.txt", "EXPORT 7.3\n\n" + "".join(f"{net or 'NC':<8}{x / 1000:8.4f}{y / 1000:9.4f}  {'T' if side == 1 else 'B'}  {ref:<6}{num}\n" for ref, num, x, y, net, side in PINS))
