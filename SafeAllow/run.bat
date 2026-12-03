@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PY_CMD="
where py >nul 2>&1
if not errorlevel 1 (
    py -3 --version >nul 2>&1
    if not errorlevel 1 set "PY_CMD=py -3"
)
if not defined PY_CMD (
    where python >nul 2>&1
    if not errorlevel 1 (
        python --version >nul 2>&1
        if not errorlevel 1 set "PY_CMD=python"
    )
)

if not defined PY_CMD (
    echo [ERROR] Python 3.11+ was not found on PATH or via 'py -3'.
    echo Install Python from https://www.python.org/downloads/ and check "Add Python to PATH".
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [SafeAllow] Creating virtual environment...
    %PY_CMD% -m venv .venv
    if errorlevel 1 (
        pause
        exit /b 1
    )
)

echo [SafeAllow] Installing/verifying dependencies...
".venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
if errorlevel 1 (
    pause
    exit /b 1
)

if not exist "config.json" (
    if exist "config.example.json" (
        copy /Y "config.example.json" "config.json" >nul
        echo [SafeAllow] Created initial config.json from config.example.json.
    )
)

echo [SafeAllow] Launching floating HUD and desktop console...
".venv\Scripts\python.exe" -m smartallowguard
if errorlevel 1 (
    echo [ERROR] SafeAllow exited with an error.
    pause
)
endlocal
