import React, { useMemo, useState } from 'react';
import { Check, Copy, FileCode2, Terminal } from 'lucide-react';
import { DESKTOP_PROJECT_FILES } from '../data/desktopProject';

export const CodeExplorer: React.FC = () => {
  const [selectedPath, setSelectedPath] = useState<string>(DESKTOP_PROJECT_FILES[0].path);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const activeFile = useMemo(
    () => DESKTOP_PROJECT_FILES.find((f) => f.path === selectedPath) ?? DESKTOP_PROJECT_FILES[0],
    [selectedPath],
  );

  const handleCopyFile = async () => {
    await navigator.clipboard.writeText(activeFile.content);
    setCopiedPath(activeFile.path);
    setTimeout(() => setCopiedPath(null), 1800);
  };

  const lineCount = activeFile.content.split('\n').length;

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            Windows PC Installer &amp; Standalone .exe Build Instructions
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            All {DESKTOP_PROJECT_FILES.length} Windows desktop files live in the <code className="font-mono text-blue-700">SafeAllow/</code> folder of this repository (SmartAllowGuard engine).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-4 text-xs">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-blue-600" />
              01. Install on Windows PC
            </div>
            <p className="text-slate-600 leading-relaxed">
              Push or clone this repository to your Windows 10/11 PC (Python 3.11+), open <code className="font-mono text-slate-900">SafeAllow\</code>, and run{' '}
              <code className="font-mono text-slate-900">install.bat</code>. It installs to{' '}
              <code className="font-mono text-slate-800">%LOCALAPPDATA%\SafeAllow</code>, creates Desktop &amp; Start Menu shortcuts, and launches the floating HUD.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-blue-600" />
              02. Build Standalone .exe
            </div>
            <p className="text-slate-600 leading-relaxed">
              Run <code className="font-mono text-slate-900">build_exe.bat</code> inside <code className="font-mono text-slate-900">SafeAllow\</code> to run unit tests and compile{' '}
              <code className="font-mono text-slate-900">dist\SafeAllow.exe</code> via{' '}
              <code className="font-mono text-slate-800">SafeAllow.spec</code>.
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <Terminal className="w-3.5 h-3.5 text-blue-600" />
              03. Zero-Mouse Multi-Screen Safety
            </div>
            <p className="text-slate-600 leading-relaxed">
              Uses Windows UIA <code className="font-mono text-slate-900">InvokePattern</code> first so your physical mouse stays untouched across connected screens, and defers/restores cursor if pointer fallback is ever needed.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50 p-3">
          <div className="px-2 py-1.5 flex items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700">SafeAllow/</span>
            <span className="text-[10px] text-slate-400">SmartAllowGuard</span>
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
                      ? 'bg-blue-50 text-blue-700 font-medium border border-blue-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 border border-transparent'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileCode2 className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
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

          <pre className="p-4 bg-slate-50 text-slate-800 text-xs font-mono overflow-auto max-h-[640px] leading-relaxed flex-1">
            {activeFile.content}
          </pre>
        </div>
      </div>
    </div>
  );
};
