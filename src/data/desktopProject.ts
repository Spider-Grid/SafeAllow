import readmeRaw from '../../SmartAllowGuard/README.md?raw';
import pyprojectRaw from '../../SmartAllowGuard/pyproject.toml?raw';
import specRaw from '../../SmartAllowGuard/SmartAllowGuard.spec?raw';
import requirementsRaw from '../../SmartAllowGuard/requirements.txt?raw';
import configExampleRaw from '../../SmartAllowGuard/config.example.json?raw';
import installBatRaw from '../../SmartAllowGuard/install.bat?raw';
import uninstallBatRaw from '../../SmartAllowGuard/uninstall.bat?raw';
import runBatRaw from '../../SmartAllowGuard/run.bat?raw';
import buildExeBatRaw from '../../SmartAllowGuard/build_exe.bat?raw';
import innoIssRaw from '../../SmartAllowGuard/installer/SmartAllowGuard.iss?raw';
import initPyRaw from '../../SmartAllowGuard/smartallowguard/__init__.py?raw';
import mainPyRaw from '../../SmartAllowGuard/smartallowguard/__main__.py?raw';
import modelsPyRaw from '../../SmartAllowGuard/smartallowguard/models.py?raw';
import configManagerPyRaw from '../../SmartAllowGuard/smartallowguard/config_manager.py?raw';
import policyEnginePyRaw from '../../SmartAllowGuard/smartallowguard/policy_engine.py?raw';
import windowDetectorPyRaw from '../../SmartAllowGuard/smartallowguard/window_detector.py?raw';
import clickExecutorPyRaw from '../../SmartAllowGuard/smartallowguard/click_executor.py?raw';
import guiPyRaw from '../../SmartAllowGuard/smartallowguard/gui.py?raw';
import testsInitPyRaw from '../../SmartAllowGuard/tests/__init__.py?raw';
import testPolicyPyRaw from '../../SmartAllowGuard/tests/test_policy_engine.py?raw';
import type { GuardConfig } from '../engine/policyEngine';

export interface ProjectFileEntry {
  path: string;
  language: 'python' | 'json' | 'batch' | 'markdown' | 'text';
  description: string;
  content: string;
}

export const DESKTOP_PROJECT_FILES: ProjectFileEntry[] = [
  {
    path: 'README.md',
    language: 'markdown',
    description: 'Setup, PC installer, floating HUD guide & PyInstaller .exe build instructions',
    content: readmeRaw,
  },
  {
    path: 'install.bat',
    language: 'batch',
    description: 'Windows PC installer (LocalAppData + Desktop/Start Menu shortcuts + auto-launch)',
    content: installBatRaw,
  },
  {
    path: 'uninstall.bat',
    language: 'batch',
    description: 'Cleanly remove installed shortcuts and LocalAppData files',
    content: uninstallBatRaw,
  },
  {
    path: 'run.bat',
    language: 'batch',
    description: 'One-click portable Windows setup & direct launcher',
    content: runBatRaw,
  },
  {
    path: 'build_exe.bat',
    language: 'batch',
    description: 'One-click test runner & standalone SmartAllowGuard.exe builder',
    content: buildExeBatRaw,
  },
  {
    path: 'SmartAllowGuard.spec',
    language: 'python',
    description: 'PyInstaller spec collecting CustomTkinter, UIAutomation & tray assets',
    content: specRaw,
  },
  {
    path: 'installer/SmartAllowGuard.iss',
    language: 'text',
    description: 'Optional Inno Setup script to build SmartAllowGuard-Setup.exe wizard',
    content: innoIssRaw,
  },
  {
    path: 'pyproject.toml',
    language: 'text',
    description: 'Standard Python project & gui-scripts package manifest',
    content: pyprojectRaw,
  },
  {
    path: 'requirements.txt',
    language: 'text',
    description: 'Windows dependencies (customtkinter, uiautomation, psutil, pystray, pyinstaller)',
    content: requirementsRaw,
  },
  {
    path: 'config.example.json',
    language: 'json',
    description: 'Strict fail-closed default configuration template',
    content: configExampleRaw,
  },
  {
    path: 'smartallowguard/__init__.py',
    language: 'python',
    description: 'Package version and metadata',
    content: initPyRaw,
  },
  {
    path: 'smartallowguard/__main__.py',
    language: 'python',
    description: 'Entry point with Per-Monitor V2 DPI awareness & PyInstaller config resolution',
    content: mainPyRaw,
  },
  {
    path: 'smartallowguard/models.py',
    language: 'python',
    description: 'Typed dataclasses for config, click strategy, region, dialogs & logs',
    content: modelsPyRaw,
  },
  {
    path: 'smartallowguard/config_manager.py',
    language: 'python',
    description: 'JSON loader/saver with strict folder normalization & traversal rejection',
    content: configManagerPyRaw,
  },
  {
    path: 'smartallowguard/policy_engine.py',
    language: 'python',
    description: '5-stage deterministic safety engine, rate limiter & process CWD verification',
    content: policyEnginePyRaw,
  },
  {
    path: 'smartallowguard/window_detector.py',
    language: 'python',
    description: 'Win32 + UIA popup/dialog & process CWD inspector',
    content: windowDetectorPyRaw,
  },
  {
    path: 'smartallowguard/click_executor.py',
    language: 'python',
    description: 'Zero-mouse UIA InvokePattern + multi-monitor idle-guarded SendInput clicker',
    content: clickExecutorPyRaw,
  },
  {
    path: 'smartallowguard/gui.py',
    language: 'python',
    description: 'CustomTkinter console, always-on-top Floating HUD, system tray & region picker',
    content: guiPyRaw,
  },
  {
    path: 'tests/__init__.py',
    language: 'python',
    description: 'Test package marker',
    content: testsInitPyRaw,
  },
  {
    path: 'tests/test_policy_engine.py',
    language: 'python',
    description: 'Unit tests for folder traversal, CWD scope, blocked keywords, region & rate limits',
    content: testPolicyPyRaw,
  },
];

export async function downloadDesktopZip(liveConfig?: GuardConfig): Promise<void> {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  const root = zip.folder('SmartAllowGuard');
  if (!root) return;

  for (const file of DESKTOP_PROJECT_FILES) {
    root.file(file.path, file.content);
  }
  if (liveConfig) {
    root.file('config.json', JSON.stringify(liveConfig, null, 2));
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'SmartAllowGuard-Windows.zip';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
