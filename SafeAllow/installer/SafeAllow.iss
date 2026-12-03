; Optional Inno Setup 6 script to package dist\SafeAllow.exe into SafeAllow-Setup.exe
; Build dist\SafeAllow.exe first via build_exe.bat, then open this file in Inno Setup Compiler.

[Setup]
AppName=SafeAllow
AppVersion=1.1.0
AppPublisher=SafeAllow (SmartAllowGuard)
DefaultDirName={localappdata}\SafeAllow
DefaultGroupName=SafeAllow
OutputDir=..\dist
OutputBaseFilename=SafeAllow-Setup
Compression=lzma2
SolidCompression=yes
PrivilegesRequired=lowest
WizardStyle=modern

[Files]
Source: "..\dist\SafeAllow.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\config.example.json"; DestDir: "{app}"; DestName: "config.json"; Flags: onlyifdoesntexist

[Icons]
Name: "{group}\SafeAllow"; Filename: "{app}\SafeAllow.exe"
Name: "{autodesktop}\SafeAllow"; Filename: "{app}\SafeAllow.exe"

[Run]
Filename: "{app}\SafeAllow.exe"; Description: "Launch SafeAllow (SmartAllowGuard)"; Flags: nowait postinstall skipifsilent
