"""Fabrique dist/Sonde.exe à partir de dist/Sonde.html (Windows seulement).

    py build.py
    py windows/build.py chemin/vers/microsoft.web.webview2.1.0.4443.33.nupkg

Le paquet vient de https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4443.33
Le compilateur est celui de Windows : rien d'autre à installer.
"""
import hashlib
import os
import pathlib
import subprocess
import sys
import tempfile
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
HERE = ROOT / "windows"
PAGE = ROOT / "dist" / "Sonde.html"
EXE = ROOT / "dist" / "Sonde.exe"
CSC = pathlib.Path(os.environ["WINDIR"], "Microsoft.NET/Framework64/v4.0.30319/csc.exe")
SHA256 = "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b"
FILES = {
    "Microsoft.Web.WebView2.Core.dll": "lib/net462/Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll": "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.x64.dll": "runtimes/win-x64/native/WebView2Loader.dll",
    "WebView2Loader.x86.dll": "runtimes/win-x86/native/WebView2Loader.dll",
    "WebView2Loader.arm64.dll": "runtimes/win-arm64/native/WebView2Loader.dll",
}

if len(sys.argv) != 2:
    sys.exit(__doc__)
package = pathlib.Path(sys.argv[1])
if hashlib.sha256(package.read_bytes()).hexdigest() != SHA256:
    sys.exit("Ce n'est pas le paquet WebView2 attendu : " + package.name)

with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(package) as z:
    tmp = pathlib.Path(tmp)
    for name, inside in FILES.items():
        (tmp / name).write_bytes(z.read(inside))
    (tmp / "Licences.txt").write_text(
        "Sonde\n\n" + (ROOT / "LICENSE").read_text("utf-8")
        + "\n\n----------\n\nMicrosoft Edge WebView2\n\n" + z.read("LICENSE.txt").decode("utf-8-sig"), "utf-8")
    inside = [(tmp / name, name) for name in [*FILES, "Licences.txt"]] + [(PAGE, "Sonde.html")]
    run = subprocess.run(
        [CSC, "/nologo", "/utf8output", "/codepage:65001", "/warnaserror", "/optimize", "/target:winexe", "/platform:anycpu",
         f"/out:{EXE}", f"/win32icon:{HERE / 'sonde.ico'}", f"/win32manifest:{HERE / 'Sonde.manifest'}",
         "/r:System.Web.Extensions.dll",
         *(f"/r:{tmp / name}" for name in FILES if "Loader" not in name),
         *(f"/res:{path},{name}" for path, name in inside),
         HERE / "Sonde.cs"],
        capture_output=True, text=True, encoding="utf-8")
if run.returncode:
    sys.exit(run.stdout + run.stderr)
print(f"{EXE.relative_to(ROOT)} : {EXE.stat().st_size // 1024} Ko")
