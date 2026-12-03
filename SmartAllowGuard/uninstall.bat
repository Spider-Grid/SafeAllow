@echo off
setlocal
set "INSTALL_DIR=%LOCALAPPDATA%\SmartAllowGuard"
set "DESKTOP_LNK=%USERPROFILE%\Desktop\SmartAllowGuard.lnk"
set "START_MENU=%APPDATA%\Microsoft\Windows\Start Menu\Programs\SmartAllowGuard.lnk"

echo Stopping any running SmartAllowGuard processes...
taskkill /F /IM SmartAllowGuard.exe >nul 2>&1

if exist "%DESKTOP_LNK%" del /F /Q "%DESKTOP_LNK%"
if exist "%START_MENU%" del /F /Q "%START_MENU%"
if exist "%INSTALL_DIR%" rmdir /S /Q "%INSTALL_DIR%"

echo [SUCCESS] SmartAllowGuard has been uninstalled.
pause
endlocal
