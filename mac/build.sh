#!/bin/bash
# Fabrique dist/M9T.dmg à partir de dist/M9T.html (macOS avec les outils d'Xcode seulement).
# Apple Silicon et Intel dans la même app. Elle n'est pas signée par un compte Apple payant.
#
#   python3 build.py
#   mac/build.sh
#
# Pour mac/essai.sh : ESSAI=1 ajoute de quoi piloter l'app, VERSION et SORTIE changent le résultat.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${SORTIE:-dist}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
APP="$WORK/image/M9T.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT"
for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 -parse-as-library -target "$arch-apple-macos13.0" ${ESSAI:+-D ESSAI} -o "$WORK/$arch" mac/M9T.swift
done
lipo -create "$WORK/arm64" "$WORK/x86_64" -output "$APP/Contents/MacOS/M9T"
strip -x "$APP/Contents/MacOS/M9T"
cp mac/Info.plist "$APP/Contents/"
if [ -n "${VERSION:-}" ]; then
  /usr/libexec/PlistBuddy -c "Set CFBundleShortVersionString $VERSION" -c "Set CFBundleVersion $VERSION" "$APP/Contents/Info.plist"
fi
cp dist/M9T.html mac/m9t.icns LICENSE "$APP/Contents/Resources/"
plutil -lint -s "$APP/Contents/Info.plist"
codesign --force --sign - "$APP"
codesign --verify --strict "$APP"

ln -s /Applications "$WORK/image/Applications"
cp mac/Lisez-moi.txt "$WORK/image/"
rm -f "$OUT/M9T.dmg"
hdiutil create -quiet -volname M9T -srcfolder "$WORK/image" -fs HFS+ -format UDZO "$OUT/M9T.dmg"
hdiutil verify -quiet "$OUT/M9T.dmg"
echo "$OUT/M9T.dmg : $(($(stat -f %z "$OUT/M9T.dmg") / 1024)) Ko"
