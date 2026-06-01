#!/usr/bin/env bash
set -e

echo "========================================"
echo " RazorRobot Simulator - Desktop Mode"
echo "========================================"
echo ""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# ตรวจสอบ node_modules
if [ ! -f "node_modules/.bin/electron" ]; then
    echo "[!] ยังไม่ได้ติดตั้ง dependencies"
    echo "[>>] กำลัง npm install..."
    echo ""
    npm install
fi

echo "[>>] เปิด RazorRobot Simulator..."
echo ""
./node_modules/.bin/electron .
