; Optional Inno Setup 6 script to package dist\SmartAllowGuard.exe into SmartAllowGuard-Setup.exe
; Build dist\SmartAllowGuard.exe first via build_exe.bat, then open this file in Inno Setup Compiler.

[Setup]
AppName=SmartAllowGuard
AppVersion=1.1.0
AppPublisher=SmartAllowGuard
DefaultDirName={localappdata}\SmartAllowGuard
DefaultGroupName=SmartAllowGuard
OutputDir=..\dist
OutputBaseFilename=SmartAllowGuard-Setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
WizardStyle=modern

[Files]
Source: "..\dist\SmartAllowGuard.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\config.example.json"; DestDir: "{app}"; DestName: "config.json"; Flags: onlyifdoesntexist

[Icons]
Name: "{group}\SmartAllowGuard"; Filename: "{app}\SmartAllowGuard.exe"
Name: "{autodesktop}\SmartAllowGuard"; Filename: "{app}\SmartAllowGuard.exe"

[Run]
Filename: "{app}\SmartAllowGuard.exe"; Description: "Launch SmartAllowGuard"; Flags: nowait postinstall skipifsilent
