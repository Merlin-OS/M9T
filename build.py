"""Assemble src/ en un seul fichier : dist/Sonde.html."""
import pathlib
import re
import urllib.parse

ROOT = pathlib.Path(__file__).parent
SRC = ROOT / "src"

html = (SRC / "index.html").read_text("utf-8")
html = re.sub(
    r'<link rel="stylesheet" href="([\w.-]+)">',
    lambda m: "<style>\n" + (SRC / m[1]).read_text("utf-8") + "</style>",
    html,
)
html = re.sub(
    r'<script src="([\w.-]+)"></script>',
    lambda m: "<script>\n" + (SRC / m[1]).read_text("utf-8").replace("</script", "<\\/script") + "</script>",
    html,
)
html = html.replace('href="logo.svg"', 'href="data:image/svg+xml,' + urllib.parse.quote((SRC / "logo.svg").read_text("utf-8").strip(), safe=" =:/,;#()'").replace("#", "%23") + '"')
# Une fois assemblé, plus rien n'est chargé depuis un autre fichier.
html = html.replace("script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'", "script-src 'unsafe-inline'; style-src 'unsafe-inline'")

out = ROOT / "dist" / "Sonde.html"
out.parent.mkdir(exist_ok=True)
out.write_text(html, "utf-8")
print(f"{out.relative_to(ROOT)} : {out.stat().st_size // 1024} Ko")
