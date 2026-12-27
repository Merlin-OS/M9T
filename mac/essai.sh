#!/bin/bash
# Essaie M9T.app comme un utilisateur : ouverture, carte et schéma, données retrouvées, réseau fermé,
# puis mise à jour depuis un faux GitHub local. macOS seulement, avec une session graphique.
#
#   python3 build.py && mac/build.sh
#   mac/essai.sh        (rend 0 si tout est bon ; images et réponses dans essai/)
#
# L'app publiée ne contient rien de tout cela : ESSAI=1 fabrique une version à part.
# IMAGES=dossier reprend des versions d'essai déjà fabriquées (M9T.dmg et v9/M9T.dmg).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$PWD/essai"
rm -rf "$OUT"
mkdir -p "$OUT/app" "$OUT/v9"
BAD=0
ok() { if [ "$2" = 1 ]; then echo "ok   $1"; else echo "RATÉ $1 : ${3:-}"; BAD=1; fi; }
has() { case "$2" in *"$3"*) ok "$1" 1 ;; *) ok "$1" 0 "$2" ;; esac; }
version() { /usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$1/Contents/Info.plist"; }

# Le faux GitHub. Sur certains Mac, Python met une demi-minute à démarrer : on le lance d'abord.
mkdir -p "$OUT/site"
echo '{}' > "$OUT/site/latest"
python3 -m http.server 8797 --bind 127.0.0.1 --directory "$OUT/site" > /dev/null 2> "$OUT/site.txt" &
SITE=$!
trap 'kill $SITE 2>/dev/null || true; pkill -f "$OUT/.*/M9T.app/Contents/MacOS/M9T" 2>/dev/null || true' EXIT

if [ -n "${IMAGES:-}" ]; then
  cp "$IMAGES/M9T.dmg" "$OUT/M9T.dmg"
  cp "$IMAGES/v9/M9T.dmg" "$OUT/v9/M9T.dmg"
else
  ESSAI=1 SORTIE="$OUT" mac/build.sh
  ESSAI=1 SORTIE="$OUT/v9" VERSION=9.9.9 mac/build.sh
fi

# Installer comme le dit le mode d'emploi : ouvrir l'image, glisser l'app.
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$OUT/image" "$OUT/M9T.dmg"
ok "l'image contient l'app, Applications et le mode d'emploi" "$([ -d "$OUT/image/M9T.app" ] && [ -L "$OUT/image/Applications" ] && [ -f "$OUT/image/Lisez-moi.txt" ] && echo 1)"
cp -R "$OUT/image/M9T.app" "$OUT/app/"
hdiutil detach -quiet "$OUT/image"
APP="$OUT/app/M9T.app"
has "Apple Silicon et Intel" "$(lipo -archs "$APP/Contents/MacOS/M9T")" "x86_64 arm64"

# play nom script [fichiers…] : ouvre M9T, joue le script dans la page, attend la fin.
# « open » passe par macOS, comme un double-clic ou des fichiers déposés sur l'icône.
play() {
  local name="$1" script="$2"
  shift 2
  printf '%s' "$script" > "$OUT/$name.js"
  : > "$OUT/$name.txt"
  open -n -W -a "$APP" --env "M9T_ESSAI_SCRIPT=$OUT/$name.js" --env "M9T_ESSAI_PHOTO=$OUT/$name.png" --env "M9T_ESSAI_ADRESSE=http://127.0.0.1:8797" \
    --stdout "$OUT/$name.txt" --stderr "$OUT/$name.err" "$@" &
  local pid=$! n=0
  while kill -0 $pid 2>/dev/null && [ $n -lt 300 ]; do sleep 0.2; n=$((n + 1)); done
  if kill -0 $pid 2>/dev/null; then pkill -9 -f "$APP/Contents/MacOS/M9T" || true; echo "RATÉ : M9T n'a pas fini en 60 secondes" >> "$OUT/$name.txt"; fi
  wait $pid 2>/dev/null || true
  cat "$OUT/$name.txt"
}
TOOLS='const $ = (id) => document.getElementById(id), wait = (n) => new Promise((r) => setTimeout(r, n));
const until = async (f) => { for (let i = 0; i < 200; i++) { try { if (f()) return true; } catch (e) {} await wait(50); } return false; };
const lost = []; addEventListener("error", (e) => lost.push(e.message)); addEventListener("unhandledrejection", (e) => lost.push(String(e.reason)));
'

SEEN="$(play ouvrir "$TOOLS"'
const board = await until(() => /22 composants/.test($("file-info").textContent));
const plan = await until(() => /schéma associé/.test($("file-info").textContent));
$("sheets").click();
const sheet = await until(() => /sur 3/.test($("sheet-bar").innerText) && !/Lecture/.test($("sheet-bar").innerText));
await wait(300);
const c = $("canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
let drawn = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) drawn++;
const client = document.querySelector(".jobs input");
if (!client) return "pas de carte ouverte : " + $("file-info").textContent + " / " + $("notice").textContent + " / " + lost.join("; ");
client.value = "Essai 214"; client.dispatchEvent(new Event("input", { bubbles: true }));
let net = "ouvert"; try { await fetch("https://example.com/"); } catch (e) { net = "fermé"; }
await wait(1500);
return `carte:${board} schéma:${plan} page:${sheet} dessin:${drawn > 5000} réseau:${net} erreurs:${lost.join("; ") || "aucune"}`;' "$PWD/tests/fixtures/schema.brd" "$PWD/tests/fixtures/schema.pdf")"
has "une carte et son schéma s'ouvrent ensemble, et se dessinent" "$SEEN" "carte:true schéma:true page:true dessin:true"
has "la page ne peut pas aller sur Internet" "$SEEN" "réseau:fermé"
has "aucune erreur dans la page" "$SEEN" "erreurs:aucune"

SEEN="$(play revenir "$TOOLS"'
if (!await until(() => document.querySelector(".board-card .look"))) return "aucune carte rangée";
document.querySelector(".board-card .look").click();
await until(() => /schéma associé/.test($("file-info").textContent));
await wait(400);
return $("file-info").textContent + " | " + (document.querySelector(".jobs input") || {}).value;')"
has "après redémarrage, la carte, son schéma et le client sont là" "$SEEN" "schéma associé | Essai 214"

# Le bouton Mise à jour, avec un faux GitHub.
SUM="$(shasum -a 256 "$OUT/v9/M9T.dmg" | cut -d' ' -f1)"
cp "$OUT/v9/M9T.dmg" "$OUT/site/M9T.dmg"
answer() { printf '{"tag_name":"%s","assets":[{"name":"M9T.dmg","browser_download_url":"http://127.0.0.1:8797/M9T.dmg","digest":"sha256:%s"}]}' "$1" "$2" > "$OUT/site/latest"; }
n=0
until curl -sf -o /dev/null http://127.0.0.1:8797/latest || [ $n -ge 90 ]; do sleep 1; n=$((n + 1)); done
ok "le faux GitHub répond" "$([ $n -lt 90 ] && echo 1)"

ASK="$TOOLS"'
$("update").click();
await until(() => $("dialog").open || /dernière version/.test($("notice").textContent));
if (!$("dialog").open) return $("notice").textContent;
const go = [...$("dialog").querySelectorAll("button")].find((b) => /^Installer/.test(b.textContent));
if (!go) return $("dialog").innerText;
go.click();
await until(() => $("dialog").open && /impossible/.test($("dialog").innerText));
return $("dialog").innerText;'
answer v0.0.1 "$SUM"
has "à jour : M9T le dit" "$(play ajour "$ASK")" "Tu as déjà la dernière version"
answer v9.9.9 "0000000000000000000000000000000000000000000000000000000000000000"
has "un fichier différent de celui annoncé est refusé" "$(play faux "$ASK")" "Rien n’a été installé"
has "l'app est intacte" "$(version "$APP")" "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' mac/Info.plist)"
answer v9.9.8 "$SUM"
has "une version qui ment est refusée" "$(play menteur "$ASK")" "Rien n’a été installé"
answer v9.9.9 "$SUM"
play maj "$ASK" > /dev/null
has "l'app est remplacée par la nouvelle version" "$(version "$APP")" "9.9.9"
codesign --verify --strict "$APP" && ok "la nouvelle app est entière" 1 || ok "la nouvelle app est entière" 0
n=0
while ! pgrep -f "$APP/Contents/MacOS/M9T" > /dev/null && [ $n -lt 50 ]; do sleep 0.2; n=$((n + 1)); done
ok "elle redémarre toute seule" "$(pgrep -f "$APP/Contents/MacOS/M9T" > /dev/null && echo 1)"
pkill -f "$APP/Contents/MacOS/M9T" || true
sleep 1
SEEN="$(play apres "$TOOLS"'
if (!await until(() => document.querySelector(".board-card .look"))) return "aucune carte rangée";
document.querySelector(".board-card .look").click();
await until(() => /schéma associé/.test($("file-info").textContent));
await wait(400);
return (document.querySelector(".jobs input") || {}).value;')"
has "les données ont survécu à la mise à jour" "$SEEN" "Essai 214"

# L'image à publier : rien pour la piloter, et l'app s'ouvre et reste ouverte.
if [ -f dist/M9T.dmg ]; then
  mkdir -p "$OUT/public"
  hdiutil attach -quiet -nobrowse -readonly -mountpoint "$OUT/image" dist/M9T.dmg
  cp -R "$OUT/image/M9T.app" "$OUT/public/"
  hdiutil detach -quiet "$OUT/image"
  APP="$OUT/public/M9T.app"
  ok "l'app publiée ne se pilote pas" "$(grep -q M9T_ESSAI "$APP/Contents/MacOS/M9T" || echo 1)"
  has "l'app publiée a les deux puces" "$(lipo -archs "$APP/Contents/MacOS/M9T")" "x86_64 arm64"
  open -n -a "$APP" "$PWD/tests/fixtures/schema.brd"
  sleep 8
  ok "l'app publiée s'ouvre et reste ouverte" "$(pgrep -f "$APP/Contents/MacOS/M9T" > /dev/null && echo 1)"
  screencapture -x "$OUT/public.png" 2>/dev/null || true
  pkill -f "$APP/Contents/MacOS/M9T" || true
fi

[ $BAD = 0 ] && echo "TOUT EST BON" || { echo "DES ESSAIS ONT ÉCHOUÉ"; tail -n 5 "$OUT"/*.err; exit 1; }
