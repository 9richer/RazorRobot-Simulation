#!/bin/bash
# Build RazorRobot Simulator for Linux inside WSL native FS (avoids /mnt/c symlink limits)
# Usage: bash _build-linux-wsl.sh <windows-project-path-in-wsl>
set -e
SRC="${1:?need project path}"
DST="$HOME/razorbuild"

echo "SRC=$SRC"
echo "[1/4] Copy source -> $DST (native ext4, symlinks OK)"
rm -rf "$DST"
mkdir -p "$DST"
tar --exclude=node_modules --exclude=dist --exclude=dist-linux --exclude=.git --exclude=.appdata --exclude='*.zip' -C "$SRC" -cf - . | tar -C "$DST" -xf -

cd "$DST"
echo "[2/4] npm install ..."
npm install --no-audit --no-fund

echo "[3/4] npm run build:linux ..."
npm run build:linux

echo "[4/4] Copy artifacts back to Windows ($SRC/dist-linux)"
mkdir -p "$SRC/dist-linux"
cp -f dist/*.AppImage "$SRC/dist-linux/" 2>/dev/null || true
cp -f dist/*.deb      "$SRC/dist-linux/" 2>/dev/null || true
echo "=== DONE ==="
ls -lh "$SRC/dist-linux/" 2>/dev/null || echo "NO ARTIFACTS"
