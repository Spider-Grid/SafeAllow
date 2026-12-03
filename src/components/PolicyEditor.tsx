import React, { useState } from 'react';
import { Check, Copy, Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  DEFAULT_CONFIG,
  type GuardConfig,
  normalizeAllowedFolder,
} from '../engine/policyEngine';

interface PolicyEditorProps {
  config: GuardConfig;
  onChangeConfig: (next: GuardConfig) => void;
}

export const PolicyEditor: React.FC<PolicyEditorProps> = ({
  config,
  onChangeConfig,
}) => {
  const [newFolder, setNewFolder] = useState('');
  const [folderError, setFolderError] = useState('');
  const [newProcess, setNewProcess] = useState('');
  const [newButton, setNewButton] = useState('');
  const [newKeyword, setNewKeyword] = useState('');
  const [copiedJson, setCopiedJson] = useState(false);

  const handleAddFolder = () => {
    const res = normalizeAllowedFolder(newFolder);
    if (!res.valid) {
      setFolderError(res.error ?? 'Invalid folder path.');
      return;
    }
    setFolderError('');
    if (!config.allowed_folders.includes(res.normalized)) {
      onChangeConfig({
        ...config,
        allowed_folders: [...config.allowed_folders, res.normalized],
      });
    }
    setNewFolder('');
  };

  const handleRemoveFolder = (folder: string) => {
    onChangeConfig({
      ...config,
      allowed_folders: config.allowed_folders.filter((f) => f !== folder),
    });
  };

  const handleAddListItem = (
    key: 'allowed_processes' | 'allowed_button_texts' | 'blocked_keywords',
    value: string,
    clear: () => void,
    lowercase = false,
  ) => {
    const trimmed = lowercase ? value.trim().toLowerCase() : value.trim();
    if (!trimmed) return;
    if (!config[key].includes(trimmed)) {
      onChangeConfig({
        ...config,
        [key]: [...config[key], trimmed],
      });
    }
    clear();
  };

  const handleRemoveListItem = (
    key: 'allowed_processes' | 'allowed_button_texts' | 'blocked_keywords',
    value: string,
  ) => {
    onChangeConfig({
      ...config,
      [key]: config[key].filter((item) => item !== value),
    });
  };

  const jsonPreview = JSON.stringify(config, null, 2);

  const handleCopyJson = async () => {
    await navigator.clipboard.writeText(jsonPreview);
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 1800);
  };

  const handleDownloadConfig = () => {
    const blob = new Blob([jsonPreview], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'config.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 space-y-6">
        {/* Allowed Folders */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
          <div className="flex items-center justify-between gap-4 mb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Allowed Folders</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Absolute paths only. Relative paths and <code className="font-mono text-slate-800">..</code> traversals are rejected.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onChangeConfig(DEFAULT_CONFIG)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Defaults
            </button>
          </div>

          <div className="flex gap-2 mb-2">
            <input
              type="text"
              value={newFolder}
              onChange={(e) => {
                setNewFolder(e.target.value);
                if (folderError) setFolderError('');
              }}
              onKeyDown={(e) => e.key === 'Enter' && handleAddFolder()}
              placeholder="e.g. C:\Projects\ClientPortal"
              className="flex-1 px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
            />
            <button
              type="button"
              onClick={handleAddFolder}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              Add Folder
            </button>
          </div>
          {folderError && <p className="text-xs text-red-600 mb-2">{folderError}</p>}

          <div className="divide-y divide-slate-200 border border-slate-200 bg-slate-50 rounded-md mt-3">
            {config.allowed_folders.length === 0 ? (
              <p className="px-3 py-3 text-xs text-amber-700">
                No allowed folders configured — SmartAllowGuard will block every prompt until at least one folder is added.
              </p>
            ) : (
              config.allowed_folders.map((folder) => (
                <div key={folder} className="flex items-center justify-between px-3 py-2 text-xs">
                  <span className="font-mono text-slate-800 break-all">{folder}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveFolder(folder)}
                    aria-label={`Remove ${folder}`}
                    className="p-1 text-slate-400 hover:text-red-600 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 mt-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.allow_process_cwd_scope}
              onChange={(e) =>
                onChangeConfig({ ...config, allow_process_cwd_scope: e.target.checked })
              }
              className="rounded accent-blue-600"
            />
            Allow verified process working directory (CWD) when dialog text omits full path
          </label>
        </section>

        {/* Allowed Processes & Button Labels */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5 shadow-xs">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Allowed Processes &amp; Button Labels
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Only foreground windows owned by these executables with matching button labels are eligible.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Allowed Processes (.exe)
              </label>
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={newProcess}
                  onChange={(e) => setNewProcess(e.target.value)}
                  onKeyDown={(e) =>
                    e.key === 'Enter' &&
                    handleAddListItem('allowed_processes', newProcess, () => setNewProcess(''))
                  }
                  placeholder="e.g. msbuild.exe"
                  className="flex-1 px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleAddListItem('allowed_processes', newProcess, () => setNewProcess(''))
                  }
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  Add
                </button>
              </div>
              <div className="divide-y divide-slate-200 border border-slate-200 bg-slate-50 rounded-md">
                {config.allowed_processes.map((proc) => (
                  <div key={proc} className="flex items-center justify-between px-3 py-1.5 text-xs">
                    <span className="font-mono text-slate-800">{proc}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveListItem('allowed_processes', proc)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Allowed Button Texts
              </label>
              <div className="flex gap-2 mb-2">
                <input
                  type="text"
                  value={newButton}
                  onChange={(e) => setNewButton(e.target.value)}
                  onKeyDown={(e) =>
                    e.key === 'Enter' &&
                    handleAddListItem('allowed_button_texts', newButton, () => setNewButton(''))
                  }
                  placeholder="e.g. Trust Folder"
                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleAddListItem('allowed_button_texts', newButton, () => setNewButton(''))
                  }
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  Add
                </button>
              </div>
              <div className="divide-y divide-slate-200 border border-slate-200 bg-slate-50 rounded-md">
                {config.allowed_button_texts.map((btn) => (
                  <div key={btn} className="flex items-center justify-between px-3 py-1.5 text-xs">
                    <span className="text-slate-800">{btn}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveListItem('allowed_button_texts', btn)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Non-Intrusive Multi-Screen Mouse Protection & Region */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Screen Region &amp; Multi-Monitor Mouse Safety
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Prevents cursor hijacking when you are actively working on another monitor or app.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={config.allowed_screen_region.enabled}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    allowed_screen_region: {
                      ...config.allowed_screen_region,
                      enabled: e.target.checked,
                    },
                  })
                }
                className="rounded accent-blue-600"
              />
              Enforce Region
            </label>
          </div>

          <div className="space-y-2 border border-slate-200 rounded-md p-3.5 bg-slate-50">
            <div className="text-xs font-medium text-slate-700">Click Strategy</div>
            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="click_strategy"
                checked={config.click_strategy === 'uia_no_mouse_first'}
                onChange={() =>
                  onChangeConfig({ ...config, click_strategy: 'uia_no_mouse_first' })
                }
                className="mt-0.5 accent-blue-600"
              />
              <span>
                <strong className="text-slate-900">UIA Zero-Mouse First</strong> — invokes button via Windows Accessibility without moving your cursor or disturbing another monitor.
              </span>
            </label>
            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="click_strategy"
                checked={config.click_strategy === 'human_mouse_when_idle'}
                onChange={() =>
                  onChangeConfig({ ...config, click_strategy: 'human_mouse_when_idle' })
                }
                className="mt-0.5 accent-blue-600"
              />
              <span>
                <strong className="text-slate-900">Human Mouse Glide When Idle</strong> — smoothly glides pointer only when idle and restores your cursor immediately after clicking.
              </span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-200">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.respect_active_mouse}
                  onChange={(e) =>
                    onChangeConfig({ ...config, respect_active_mouse: e.target.checked })
                  }
                  className="rounded accent-blue-600"
                />
                Defer pointer if user mouse is active
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.restore_cursor_after_click}
                  onChange={(e) =>
                    onChangeConfig({ ...config, restore_cursor_after_click: e.target.checked })
                  }
                  className="rounded accent-blue-600"
                />
                Restore cursor &amp; window after click
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(
              [
                ['x', 'Region X'],
                ['y', 'Region Y'],
                ['width', 'Width'],
                ['height', 'Height'],
              ] as const
            ).map(([field, label]) => (
              <div key={field}>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  {label} (px)
                </label>
                <input
                  type="number"
                  value={config.allowed_screen_region[field]}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      allowed_screen_region: {
                        ...config.allowed_screen_region,
                        [field]: Number(e.target.value) || 0,
                      },
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Min Cooldown (s)
              </label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={config.rate_limit.min_cooldown_seconds}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    rate_limit: {
                      ...config.rate_limit,
                      min_cooldown_seconds: Math.max(0.5, Number(e.target.value) || 0.5),
                    },
                  })
                }
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Max Clicks/Min
              </label>
              <input
                type="number"
                min="1"
                value={config.rate_limit.max_clicks_per_minute}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    rate_limit: {
                      ...config.rate_limit,
                      max_clicks_per_minute: Math.max(1, Number(e.target.value) || 1),
                    },
                  })
                }
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Same-Dialog (s)
              </label>
              <input
                type="number"
                min="1"
                value={config.rate_limit.same_dialog_cooldown_seconds}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    rate_limit: {
                      ...config.rate_limit,
                      same_dialog_cooldown_seconds: Math.max(1, Number(e.target.value) || 1),
                    },
                  })
                }
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Mouse Idle (ms)
              </label>
              <input
                type="number"
                min="200"
                step="100"
                value={config.mouse_idle_guard_ms}
                onChange={(e) =>
                  onChangeConfig({
                    ...config,
                    mouse_idle_guard_ms: Math.max(200, Number(e.target.value) || 1200),
                  })
                }
                className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md"
              />
            </div>
          </div>
        </section>

        {/* Blocked Keywords */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
          <h2 className="text-base font-semibold text-slate-900">Blocked Keywords</h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-3">
            High-risk terms immediately block automation and trigger a safety pause.
          </p>

          <div className="flex gap-2 mb-3">
            <input
              type="text"
              value={newKeyword}
              onChange={(e) => setNewKeyword(e.target.value)}
              onKeyDown={(e) =>
                e.key === 'Enter' &&
                handleAddListItem('blocked_keywords', newKeyword, () => setNewKeyword(''), true)
              }
              placeholder="e.g. certutil"
              className="flex-1 px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
            />
            <button
              type="button"
              onClick={() =>
                handleAddListItem('blocked_keywords', newKeyword, () => setNewKeyword(''), true)
              }
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
            >
              Add Keyword
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-48 overflow-y-auto border border-slate-200 bg-slate-50 rounded-md p-2.5">
            {config.blocked_keywords.map((kw) => (
              <div
                key={kw}
                className="flex items-center justify-between gap-2 px-2.5 py-1 text-xs bg-white border border-slate-200 rounded"
              >
                <span className="font-mono text-slate-800 truncate">{kw}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveListItem('blocked_keywords', kw)}
                  className="text-slate-400 hover:text-red-600 shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Right: Live config.json Preview */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 sticky top-6 shadow-xs">
        <div className="flex items-center justify-between gap-3 pb-3 mb-3 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">config.json</h2>
            <p className="text-xs text-slate-500">Live policy schema</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedJson ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={handleDownloadConfig}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Save config.json
            </button>
          </div>
        </div>

        <pre className="p-4 bg-slate-50 border border-slate-200 text-slate-800 rounded-md text-xs font-mono overflow-x-auto max-h-[600px] leading-relaxed">
          {jsonPreview}
        </pre>
      </div>
    </div>
  );
};
