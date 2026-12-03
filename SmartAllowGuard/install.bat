@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ========================================================
echo   SmartAllowGuard - Windows Desktop PC Installer
echo ========================================================

where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python 3.11+ is not installed or not on PATH.
    echo Download Python from https://www.python.org/downloads/ and check "Add Python to PATH".
    pause
    exit /b 1
)

set "INSTALL_DIR=%LOCALAPPDATA%\SmartAllowGuard"
echo [1/5] Installing into "%INSTALL_DIR%"...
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

echo [2/5] Setting up Python virtual environment...
if not exist "%INSTALL_DIR%\.venv\Scripts\python.exe" (
    python -m venv "%INSTALL_DIR%\.venv"
    if errorlevel 1 (
        echo [ERROR] Failed to create virtual environment.
        pause
        exit /b 1
    )
)

echo [3/5] Installing SmartAllowGuard dependencies...
"%INSTALL_DIR%\.venv\Scripts\python.exe" -m pip install --quiet --upgrade pip
"%INSTALL_DIR%\.venv\Scripts\python.exe" -m pip install --quiet -r "%INSTALL_DIR%\requirements.txt"
if errorlevel 1 (
    echo [ERROR] Failed to install dependencies. Check internet connection and try again.
    pause
    exit /b 1
)

echo [4/5] Creating Desktop and Start Menu shortcuts...
set "PYTHONW=%INSTALL_DIR%\.venv\Scripts\pythonw.exe"
set "START_MENU=%APPDATA%\Microsoft\Windows\Start Menu\Programs\SmartAllowGuard.lnk"
set "DESKTOP_LNK=%USERPROFILE%\Desktop\SmartAllowGuard.lnk"

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$s1 = $ws.CreateShortcut('%DESKTOP_LNK%'); $s1.TargetPath = '%PYTHONW%'; $s1.Arguments = '-m smartallowguard'; $s1.WorkingDirectory = '%INSTALL_DIR%'; $s1.Description = 'SmartAllowGuard Context-Aware Permission Guard'; $s1.Save(); " ^
  "$s2 = $ws.CreateShortcut('%START_MENU%'); $s2.TargetPath = '%PYTHONW%'; $s2.Arguments = '-m smartallowguard'; $s2.WorkingDirectory = '%INSTALL_DIR%'; $s2.Description = 'SmartAllowGuard Context-Aware Permission Guard'; $s2.Save()"

echo [5/5] Launching SmartAllowGuard...
start "" /D "%INSTALL_DIR%" "%PYTHONW%" -m smartallowguard

echo.
echo [SUCCESS] SmartAllowGuard is installed and running!
echo  - Desktop Shortcut: %DESKTOP_LNK%
echo  - Install Folder:   %INSTALL_DIR%
echo  - Look for the floating SmartAllowGuard bar on your screen.
pause
endlocal
