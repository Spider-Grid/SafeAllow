@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python 3.11+ was not found on PATH.
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [SmartAllowGuard] Creating virtual environment...
    python -m venv .venv
    if errorlevel 1 exit /b 1
)

echo [SmartAllowGuard] Installing dependencies and PyInstaller...
".venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
".venv\Scripts\python.exe" -m pip install --quiet -r requirements.txt
if errorlevel 1 exit /b 1

echo [SmartAllowGuard] Running safety policy unit tests...
".venv\Scripts\python.exe" -m unittest discover -s tests -v
if errorlevel 1 (
    echo [ERROR] Unit tests failed. Aborting .exe build.
    pause
    exit /b 1
)

echo [SmartAllowGuard] Building standalone SmartAllowGuard.exe...
".venv\Scripts\pyinstaller.exe" ^
    --noconfirm ^
    --clean ^
    --onefile ^
    --windowed ^
    --name SmartAllowGuard ^
    --hidden-import comtypes ^
    --hidden-import uiautomation ^
    --hidden-import psutil ^
    smartallowguard\__main__.py

if errorlevel 1 (
    echo [ERROR] PyInstaller build failed.
    pause
    exit /b 1
)

if exist "config.example.json" (
    copy /Y "config.example.json" "dist\config.example.json" >nul
)

echo.
echo [SUCCESS] Build complete: dist\SmartAllowGuard.exe
echo Copy dist\SmartAllowGuard.exe and config.example.json (renamed to config.json) anywhere to run.
pause
endlocal
