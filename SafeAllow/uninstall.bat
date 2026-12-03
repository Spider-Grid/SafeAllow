@echo off
setlocal
set "INSTALL_DIR=%LOCALAPPDATA%\SafeAllow"

echo Stopping any running SafeAllow processes...
taskkill /F /IM SafeAllow.exe >nul 2>&1

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$desktop = [Environment]::GetFolderPath('Desktop'); " ^
  "$programs = [Environment]::GetFolderPath('Programs'); " ^
  "Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $desktop 'SafeAllow.lnk'); " ^
  "Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $programs 'SafeAllow.lnk')"

if exist "%INSTALL_DIR%" rmdir /S /Q "%INSTALL_DIR%"

echo [SUCCESS] SafeAllow has been uninstalled.
pause
endlocal
