@echo off
setlocal
set "INSTALL_DIR=%LOCALAPPDATA%\SmartAllowGuard"

echo Stopping any running SmartAllowGuard processes...
taskkill /F /IM SmartAllowGuard.exe >nul 2>&1

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$programs = [Environment]::GetFolderPath('Programs'); " ^
  "Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $desktop 'SmartAllowGuard.lnk'); " ^
  "Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $programs 'SmartAllowGuard.lnk')"

if exist "%INSTALL_DIR%" rmdir /S /Q "%INSTALL_DIR%"

echo [SUCCESS] SmartAllowGuard has been uninstalled.
pause
endlocal
