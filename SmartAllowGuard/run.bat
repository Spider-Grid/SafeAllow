@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python 3.11+ was not found on PATH.
    echo Install Python from https://www.python.org/downloads/ and check "Add Python to PATH".
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [SmartAllowGuard] Creating virtual environment...
    python -m venv .venv
    if errorlevel 1 (
        pause
        exit /b 1
    )
)

echo [SmartAllowGuard] Installing/verifying dependencies...
".venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
if errorlevel 1 (
    pause
    exit /b 1
)

if not exist "config.json" (
    if exist "config.example.json" (
        copy /Y "config.example.json" "config.json" >nul
        echo [SmartAllowGuard] Created initial config.json from config.example.json.
    )
)

echo [SmartAllowGuard] Launching floating HUD and desktop console...
".venv\Scripts\python.exe" -m smartallowguard
if errorlevel 1 (
    echo [ERROR] SmartAllowGuard exited with an error.
    pause
)
endlocal
