"""Fabrique dist/M9T.exe à partir de dist/M9T.html (Windows seulement).

    py build.py
    py windows/build.py chemin/vers/microsoft.web.webview2.1.0.4443.33.nupkg

Avec --essai 9.9.9 SORTIE.exe à la suite : une version d'essai, qui prend ses mises à jour à
l'adresse locale de M9T_ESSAI_ADRESSE. Elle ne se publie pas.

Le paquet vient de https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33
Le compilateur est celui de Windows : rien d'autre à installer.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
HERE = ROOT / "windows"
PAGE = ROOT / "dist" / "M9T.html"
EXE = ROOT / "dist" / "M9T.exe"
CSC = pathlib.Path(os.environ["WINDIR"], "Microsoft.NET/Framework64/v4.0.30319/csc.exe")
SHA256 = "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b"
FILES = {
    "Microsoft.Web.WebView2.Core.dll": "lib/net462/Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll": "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.x64.dll": "runtimes/win-x64/native/WebView2Loader.dll",
    "WebView2Loader.x86.dll": "runtimes/win-x86/native/WebView2Loader.dll",
    "WebView2Loader.arm64.dll": "runtimes/win-arm64/native/WebView2Loader.dll",
}

TRIAL = sys.argv[3:] if sys.argv[2:3] == ["--essai"] else None
if len(sys.argv) != (5 if TRIAL else 2):
    sys.exit(__doc__)
if TRIAL:
    EXE = pathlib.Path(TRIAL[1]).resolve()
package = pathlib.Path(sys.argv[1])
if hashlib.sha256(package.read_bytes()).hexdigest() != SHA256:
    sys.exit("Ce n'est pas le paquet WebView2 attendu : " + package.name)

with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(package) as z:
    tmp = pathlib.Path(tmp)
    for name, inside in FILES.items():
        (tmp / name).write_bytes(z.read(inside))
    (tmp / "Licences.txt").write_text(
        "M9T\n\n" + (ROOT / "LICENSE").read_text("utf-8")
        + "\n\n----------\n\nMicrosoft Edge WebView2\n\n" + z.read("LICENSE.txt").decode("utf-8-sig"), "utf-8")
    inside = [(tmp / name, name) for name in [*FILES, "Licences.txt"]] + [(PAGE, "M9T.html")]
    code = HERE / "M9T.cs"
    if TRIAL:
        text = re.sub(r'Version\("[\d.]+"\)', f'Version("{TRIAL[0]}.0")', code.read_text("utf-8"))
        code = tmp / "M9T.cs"
        code.write_text("#define ESSAI\n" + text, "utf-8")
    run = subprocess.run(
        [CSC, "/nologo", "/utf8output", "/codepage:65001", "/warnaserror", "/optimize", "/target:winexe", "/platform:anycpu",
         f"/out:{EXE}", f"/win32icon:{HERE / 'm9t.ico'}", f"/win32manifest:{HERE / 'M9T.manifest'}",
         "/r:System.Web.Extensions.dll", "/r:System.Net.Http.dll",
         *(f"/r:{tmp / name}" for name in FILES if "Loader" not in name),
         *(f"/res:{path},{name}" for path, name in inside),
         code],
        capture_output=True, text=True, encoding="utf-8")
if run.returncode:
    sys.exit(run.stdout + run.stderr)
print(f"{EXE.name} : {EXE.stat().st_size // 1024} Ko")
