@echo off
title RazorRobot Simulator - Build

set "DIR=%~dp0"
cd /d "%DIR%"

node --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Node.js not found. Install from https://nodejs.org
    pause
    exit /b 1
)

echo [1/3] Installing dependencies...
npm install
if errorlevel 1 (
    echo ERROR: npm install failed
    pause
    exit /b 1
)

echo [2/3] Building Windows + Linux packages...
npm run build:all
if errorlevel 1 (
    echo ERROR: Build failed
    pause
    exit /b 1
)

echo [3/3] Done! Output in dist\
echo.
echo   Windows:
echo     dist\RazorRobot Simulator Setup 1.0.0.exe   (installer)
echo     dist\RazorRobot Simulator 1.0.0.exe          (portable)
echo.
echo   Linux:
echo     dist\RazorRobot Simulator-1.0.0.AppImage     (รันได้เลยไม่ต้อง install)
echo     dist\razorrobot-simulator_1.0.0_amd64.deb    (Ubuntu/Debian)
echo.
pause
