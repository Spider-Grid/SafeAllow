import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Terminal } from 'lucide-react';
import { DESKTOP_PROJECT_FILES, downloadDesktopZip } from '../data/desktopProject';
import type { GuardConfig } from '../engine/policyEngine';

interface CodeExplorerProps {
  config: GuardConfig;
}

export const CodeExplorer: React.FC<CodeExplorerProps> = ({ config }) => {
  const [selectedPath, setSelectedPath] = useState<string>(DESKTOP_PROJECT_FILES[0].path);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const activeFile = useMemo(
    () => DESKTOP_PROJECT_FILES.find((f) => f.path === selectedPath) ?? DESKTOP_PROJECT_FILES[0],
    [selectedPath],
  );

  const handleCopyFile = async () => {
    await navigator.clipboard.writeText(activeFile.content);
    setCopiedPath(activeFile.path);
    setTimeout(() => setCopiedPath(null), 1800);
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    try {
      await downloadDesktopZip(config);
    } finally {
      setDownloading(false);
    }
  };

  const lineCount = activeFile.content.split('\n').length;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Windows PC Installer &amp; Standalone .exe Build Instructions
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Complete Python 3.11+ · CustomTkinter Floating HUD · UIA Zero-Mouse Invoke · {DESKTOP_PROJECT_FILES.length} files.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={downloading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            {downloading ? 'Packaging ZIP...' : 'Download Full Project (.zip)'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-4 text-xs">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-slate-600" />
              01. Install on Windows PC
            </div>
            <p className="text-slate-600 leading-relaxed">
              Extract the ZIP (or clone from GitHub) and double-click{' '}
              <code className="font-mono text-slate-900">install.bat</code>. It installs to{' '}
              <code className="font-mono">%LOCALAPPDATA%\SmartAllowGuard</code>, creates Desktop &amp; Start Menu shortcuts, and launches the floating HUD on screen.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-slate-600" />
              02. Build Standalone .exe
            </div>
            <p className="text-slate-600 leading-relaxed">
              Run <code className="font-mono text-slate-900">build_exe.bat</code> to execute unit tests and compile{' '}
              <code className="font-mono text-slate-900">dist\SmartAllowGuard.exe</code> via{' '}
              <code className="font-mono">SmartAllowGuard.spec</code> (or use <code className="font-mono">installer\SmartAllowGuard.iss</code> for a Setup wizard).
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-slate-600" />
              03. Zero-Mouse Multi-Screen Safety
            </div>
            <p className="text-slate-600 leading-relaxed">
              Uses Windows UIA <code className="font-mono">InvokePattern</code> first so your physical mouse is untouched across connected screens, and defers/restores cursor if pointer fallback is ever needed.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/70 p-3">
          <div className="px-2 py-1.5 text-xs font-semibold text-slate-500">
            SmartAllowGuard/
          </div>
          <nav className="space-y-0.5 mt-1 max-h-[640px] overflow-y-auto">
            {DESKTOP_PROJECT_FILES.map((file) => {
              const active = file.path === activeFile.path;
              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs rounded-md transition-colors ${
                    active
                      ? 'bg-slate-900 text-white font-medium'
                      : 'text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span className="font-mono truncate">{file.path}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="lg:col-span-8 flex flex-col min-w-0">
          <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-200 bg-white">
            <div className="min-w-0">
              <div className="text-sm font-mono font-semibold text-slate-900 truncate">
                {activeFile.path}
              </div>
              <div className="text-xs text-slate-500 truncate mt-0.5">
                {activeFile.description} · <span className="tabular-nums">{lineCount} lines</span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyFile}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {copiedPath === activeFile.path ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedPath === activeFile.path ? 'Copied File' : 'Copy File'}
            </button>
          </div>

          <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono overflow-auto max-h-[640px] leading-relaxed flex-1">
            {activeFile.content}
          </pre>
        </div>
      </div>
    </div>
  );
};
