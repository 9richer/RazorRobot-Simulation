#!/bin/bash
# build-linux.sh — Build RazorRobot Simulator สำหรับ Linux
# Output: dist/RazorRobot*.AppImage  และ  dist/razorrobot*.deb

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

if ! command -v node &> /dev/null; then
    echo "ไม่พบ Node.js — sudo apt install nodejs npm"
    exit 1
fi

echo "[1/3] Installing dependencies..."
npm install || { echo "npm install ล้มเหลว"; exit 1; }

echo "[2/3] Building Linux packages..."
npm run build:linux || { echo "Build ล้มเหลว"; exit 1; }

echo "[3/3] Done! ไฟล์อยู่ใน dist/"
ls dist/*.AppImage dist/*.deb 2>/dev/null
