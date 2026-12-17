#!/usr/bin/env bash
# Package the signed macOS app as a .pkg installer and a .tar.gz for in-app updates.
#
# Usage: package.sh <version> <arch> <binary> <outdir>
set -euo pipefail

if [ "$#" -lt 4 ]; then
  echo "usage: $0 <version> <arch> <binary> <outdir>" >&2
  exit 2
fi

VERSION="$1"
ARCH="$2"
BINARY="$3"
OUTDIR="$4"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
STUDIO_ROOT="$(cd "$DESKTOP_DIR/.." && pwd)"

PLAIN_VER="${VERSION#v}"
case "$PLAIN_VER" in
  [0-9]*) ;;
  *) PLAIN_VER="0.1.0" ;;
esac
# Strip prerelease suffixes for CFBundleVersion numeric triplets.
BUNDLE_VER="${PLAIN_VER%%[-+]*}"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

STAGE="$WORK/pkg-root"
APP="$STAGE/Sandclave Studio.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

cp "$BINARY" "$APP/Contents/MacOS/sandclave-studio"
chmod 0755 "$APP/Contents/MacOS/sandclave-studio"

# Generate AppIcon.icns from assets/sandclave-square.svg (when rsvg-convert is
# available) or the committed winres PNG icons.
ICONSET="$WORK/AppIcon.iconset"
mkdir -p "$ICONSET"
SRC_SVG="$STUDIO_ROOT/assets/sandclave-square.svg"
SRC_LARGE="$DESKTOP_DIR/winres/icon256.png"
if [ -f "$SRC_SVG" ] && command -v rsvg-convert >/dev/null 2>&1; then
  rsvg-convert -w 1024 -h 1024 "$SRC_SVG" -o "$WORK/logo-1024.png"
  SRC_LARGE="$WORK/logo-1024.png"
fi

make_frame() {
  local px="$1"
  local out="$2"
  local exact="$DESKTOP_DIR/winres/icon${px}.png"
  if [ -f "$exact" ]; then
    cp "$exact" "$out"
  else
    sips -z "$px" "$px" "$SRC_LARGE" --out "$out" >/dev/null
  fi
}

make_frame 16 "$ICONSET/icon_16x16.png"
make_frame 32 "$ICONSET/icon_16x16@2x.png"
make_frame 32 "$ICONSET/icon_32x32.png"
make_frame 64 "$ICONSET/icon_32x32@2x.png"
make_frame 128 "$ICONSET/icon_128x128.png"
make_frame 256 "$ICONSET/icon_128x128@2x.png"
make_frame 256 "$ICONSET/icon_256x256.png"
make_frame 512 "$ICONSET/icon_256x256@2x.png"
make_frame 512 "$ICONSET/icon_512x512.png"
sips -z 1024 1024 "$SRC_LARGE" --out "$ICONSET/icon_512x512@2x.png" >/dev/null

iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

cat <<EOF > "$APP/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Sandclave Studio</string>
  <key>CFBundleDisplayName</key>
  <string>Sandclave Studio</string>
  <key>CFBundleIdentifier</key>
  <string>dev.sandclave.studio</string>
  <key>CFBundleExecutable</key>
  <string>sandclave-studio</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${PLAIN_VER}</string>
  <key>CFBundleVersion</key>
  <string>${BUNDLE_VER}</string>
  <key>LSMinimumSystemVersion</key>
  <string>11.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
EOF

# Keep the upstream signed runner and firmware intact in their release archive.
test -s "$DESKTOP_DIR/bundle/microsandbox/runtime.tar.gz"
cp -R "$DESKTOP_DIR/bundle/microsandbox" "$APP/Contents/Resources/microsandbox"

# Keep the evaluator next to its data files in both the installer and updater.
# Sign each executable before sealing the enclosing app.
NOVA="$APP/Contents/Resources/nova-nix"
cp -R "$DESKTOP_DIR/bundle/nova-nix" "$NOVA"
for tool in nova-nix nova-nix-sandbox; do
  lipo "$NOVA/bin/$tool" -verify_arch arm64
  codesign --force --sign - "$NOVA/bin/$tool"
  codesign --verify --strict "$NOVA/bin/$tool"
done
codesign --force --sign - "$APP"
codesign --verify --deep --strict "$APP"

# Exercise the installed layout with a private store and no system Nix.
if [ "$(sw_vers -productVersion | cut -d. -f1)" -ge 26 ]; then
  result=$("$NOVA/bin/nova-nix" eval --strict --no-allow-import-from-derivation \
    --expr 'if builtins.pathExists <nix/fetchurl.nix> then 42 else 0' --store "$WORK/test store")
  [ "$result" = 42 ] || { echo "Bundled Nova-Nix evaluation failed" >&2; exit 1; }
fi

mkdir -p "$OUTDIR"

TAR_NAME="sandclave-studio-darwin-${ARCH}.tar.gz"
tar -C "$STAGE" -czf "$OUTDIR/$TAR_NAME" "Sandclave Studio.app"

PKG_NAME="sandclave-studio-${VERSION}-darwin-${ARCH}.pkg"
pkgbuild --root "$STAGE" --install-location /Applications \
  --identifier dev.sandclave.studio.pkg --version "$BUNDLE_VER" \
  "$OUTDIR/$PKG_NAME"

echo "packaged $OUTDIR/$PKG_NAME and $OUTDIR/$TAR_NAME"
