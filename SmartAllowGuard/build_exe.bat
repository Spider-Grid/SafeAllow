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
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [SmartAllowGuard] Creating virtual environment...
    %PY_CMD% -m venv .venv
    if errorlevel 1 (
        pause
        exit /b 1
    )
)

echo [SmartAllowGuard] Installing dependencies and PyInstaller...
".venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
if errorlevel 1 (
    pause
    exit /b 1
)

echo [SmartAllowGuard] Running safety policy unit tests...
".venv\Scripts\python.exe" -m unittest discover -s tests -v
if errorlevel 1 (
    echo [ERROR] Unit tests failed. Aborting .exe build.
    pause
    exit /b 1
)

echo [SmartAllowGuard] Building standalone SmartAllowGuard.exe via SmartAllowGuard.spec...
".venv\Scripts\pyinstaller.exe" --noconfirm --clean SmartAllowGuard.spec
if errorlevel 1 (
    echo [ERROR] PyInstaller build failed.
    pause
    exit /b 1
)

if exist "config.example.json" (
    copy /Y "config.example.json" "dist\config.example.json" >nul
)

echo.
echo [SUCCESS] Standalone EXE built: dist\SmartAllowGuard.exe
echo Run dist\SmartAllowGuard.exe directly (with config.json beside it),
echo OR compile installer\SmartAllowGuard.iss with Inno Setup for a Setup Wizard .exe.
pause
endlocal
