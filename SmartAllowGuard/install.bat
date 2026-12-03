@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

echo ========================================================
echo   SmartAllowGuard - Windows Desktop PC Installer
echo ========================================================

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
    echo [ERROR] Python 3.11+ was not found on PATH or via the Windows 'py' launcher.
    echo Download Python from https://www.python.org/downloads/ and check "Add Python to PATH".
    pause
    exit /b 1
)

set "INSTALL_DIR=%LOCALAPPDATA%\SmartAllowGuard"
echo [1/5] Installing files to "%INSTALL_DIR%"...
if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"

xcopy /E /I /Y "%~dp0smartallowguard" "%INSTALL_DIR%\smartallowguard" >nul
xcopy /E /I /Y "%~dp0tests" "%INSTALL_DIR%\tests" >nul
copy /Y "%~dp0requirements.txt" "%INSTALL_DIR%\requirements.txt" >nul
copy /Y "%~dp0config.example.json" "%INSTALL_DIR%\config.example.json" >nul
copy /Y "%~dp0SmartAllowGuard.spec" "%INSTALL_DIR%\SmartAllowGuard.spec" >nul
copy /Y "%~dp0run.bat" "%INSTALL_DIR%\run.bat" >nul
copy /Y "%~dp0uninstall.bat" "%INSTALL_DIR%\uninstall.bat" >nul

if not exist "%INSTALL_DIR%\config.json" (
    copy /Y "%~dp0config.example.json" "%INSTALL_DIR%\config.json" >nul
)

echo [2/5] Creating Python virtual environment...
if not exist "%INSTALL_DIR%\.venv\Scripts\python.exe" (
    %PY_CMD% -m venv "%INSTALL_DIR%\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment.
        pause
        exit /b 1
    )
)

echo [3/5] Installing SmartAllowGuard dependencies...
"%INSTALL_DIR%\.venv\Scripts\python.exe" -m pip install --upgrade pip
"%INSTALL_DIR%\.venv\Scripts\python.exe" -m pip install -r "%INSTALL_DIR%\requirements.txt"
if errorlevel 1 (
    echo [ERROR] Dependency installation failed. Check internet connection and try again.
    pause
    exit /b 1
)

echo [4/5] Verifying installation and creating Desktop / Start Menu shortcuts...
"%INSTALL_DIR%\.venv\Scripts\python.exe" -c "import tkinter, customtkinter, uiautomation, psutil; print('Imports OK')"
if errorlevel 1 (
    echo [ERROR] Required GUI or UIAutomation modules failed to import.
    pause
    exit /b 1
)

set "PYTHONW=%INSTALL_DIR%\.venv\Scripts\pythonw.exe"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$programs = [Environment]::GetFolderPath('Programs'); " ^
  "$s1 = $ws.CreateShortcut((Join-Path $desktop 'SmartAllowGuard.lnk')); $s1.TargetPath = '%PYTHONW%'; $s1.Arguments = '-m smartallowguard'; $s1.WorkingDirectory = '%INSTALL_DIR%'; $s1.Description = 'SmartAllowGuard Context-Aware Permission Guard'; $s1.Save(); " ^
  "$s2 = $ws.CreateShortcut((Join-Path $programs 'SmartAllowGuard.lnk')); $s2.TargetPath = '%PYTHONW%'; $s2.Arguments = '-m smartallowguard'; $s2.WorkingDirectory = '%INSTALL_DIR%'; $s2.Description = 'SmartAllowGuard Context-Aware Permission Guard'; $s2.Save()"

echo [5/5] Launching SmartAllowGuard...
start "" /D "%INSTALL_DIR%" "%PYTHONW%" -m smartallowguard

echo.
echo [SUCCESS] SmartAllowGuard is installed and running!
echo  - Install Folder: %INSTALL_DIR%
echo  - Look for the Floating SmartAllowGuard bar on your screen.
pause
endlocal
