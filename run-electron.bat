@echo off
title RazorRobot Simulator

set "DIR=%~dp0"

if not exist "%DIR%node_modules\electron\dist\electron.exe" (
    echo Installing dependencies...
    cd /d "%DIR%"
    npm install
    if errorlevel 1 (
        echo npm install failed. Please install Node.js from https://nodejs.org
        pause
        exit /b 1
    )
)

cd /d "%DIR%"
echo Starting RazorRobot Simulator...
"%DIR%node_modules\electron\dist\electron.exe" .
