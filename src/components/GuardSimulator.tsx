import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Filter,
  Maximize2,
  Monitor,
  MousePointer,
  Move,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  type ActivityLogEntry,
  type DecisionOutcome,
  DIALOG_PRESETS,
  type DialogContext,
  type EvaluationDecision,
  type GuardConfig,
} from '../engine/policyEngine';

interface GuardSimulatorProps {
  config: GuardConfig;
  onChangeConfig: (next: GuardConfig) => void;
  guardActive: boolean;
  emergencyStopped: boolean;
  userMouseOnScreen2: boolean;
  onToggleUserMouseScreen2: (active: boolean) => void;
  onToggleGuard: () => void;
  onEmergencyStop: () => void;
  onOpenSettings: () => void;
  logEntries: ActivityLogEntry[];
  lastDecision: EvaluationDecision | null;
  onEvaluateContext: (ctx: DialogContext) => void;
  onClearLog: () => void;
  onResetRateLimiter: () => void;
}

const OUTCOME_STYLE: Record<
  DecisionOutcome,
  { label: string; textClass: string; rowBg: string }
> = {
  ALLOWED: {
    label: 'ALLOWED',
    textClass: 'text-emerald-700 font-semibold',
    rowBg: 'hover:bg-emerald-50/40',
  },
  DRY_RUN_MATCH: {
    label: 'DRY-RUN',
    textClass: 'text-sky-700 font-semibold',
    rowBg: 'hover:bg-sky-50/40',
  },
  ASK_USER: {
    label: 'ASK USER',
    textClass: 'text-amber-700 font-semibold',
    rowBg: 'hover:bg-amber-50/40',
  },
  BLOCKED: {
    label: 'BLOCKED',
    textClass: 'text-red-700 font-semibold',
    rowBg: 'hover:bg-red-50/40',
  },
};

const ShieldMark2D: React.FC<{ accentColor: string }> = ({ accentColor }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
    <path
      d="M12 2L20 5.5V12.5C20 17.2 16.5 20.8 12 22C7.5 20.8 4 17.2 4 12.5V5.5L12 2Z"
      fill="#0f172a"
      stroke={accentColor}
      strokeWidth="1.75"
    />
    <path
      d="M8.8 12.2L11 14.4L15.4 9.8"
      stroke={accentColor}
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const GuardSimulator: React.FC<GuardSimulatorProps> = ({
  config,
  onChangeConfig,
  guardActive,
  emergencyStopped,
  userMouseOnScreen2,
  onToggleUserMouseScreen2,
  onToggleGuard,
  onEmergencyStop,
  onOpenSettings,
  logEntries,
  lastDecision,
  onEvaluateContext,
  onClearLog,
  onResetRateLimiter,
}) => {
  const [selectedPresetId, setSelectedPresetId] = useState<string>(DIALOG_PRESETS[0].id);
  const [processName, setProcessName] = useState<string>(DIALOG_PRESETS[0].context.process_name);
  const [dialogTitle, setDialogTitle] = useState<string>(DIALOG_PRESETS[0].context.dialog_title);
  const [promptText, setPromptText] = useState<string>(DIALOG_PRESETS[0].context.prompt_text);
  const [buttonText, setButtonText] = useState<string>(
    DIALOG_PRESETS[0].context.candidate_buttons[0]?.text ?? 'Allow',
  );
  const [buttonCenterX, setButtonCenterX] = useState<number>(730);
  const [buttonCenterY, setButtonCenterY] = useState<number>(510);
  const [logFilter, setLogFilter] = useState<'ALL' | DecisionOutcome>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const monitorRef = useRef<HTMLDivElement | null>(null);
  const [hudPos, setHudPos] = useState<{ xPct: number; yPct: number }>({ xPct: 48, yPct: 4 });

  type DragMode =
    | { kind: 'none' }
    | { kind: 'hud'; offsetX: number; offsetY: number }
    | { kind: 'dialog'; startClientX: number; startClientY: number; origBtnX: number; origBtnY: number }
    | { kind: 'regionMove'; startClientX: number; startClientY: number; origX: number; origY: number }
    | { kind: 'regionResize'; startClientX: number; startClientY: number; origW: number; origH: number };

  const dragRef = useRef<DragMode>({ kind: 'none' });

  const handleSelectPreset = (presetId: string) => {
    const found = DIALOG_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setSelectedPresetId(presetId);
    setProcessName(found.context.process_name);
    setDialogTitle(found.context.dialog_title);
    setPromptText(found.context.prompt_text);
    const primaryBtn = found.context.candidate_buttons[0];
    setButtonText(primaryBtn?.text ?? 'Allow');
    if (primaryBtn) {
      setButtonCenterX(Math.round((primaryBtn.rect.left + primaryBtn.rect.right) / 2));
      setButtonCenterY(Math.round((primaryBtn.rect.top + primaryBtn.rect.bottom) / 2));
    }
  };

  const currentContext: DialogContext = useMemo(() => {
    const presetCwd = DIALOG_PRESETS.find((p) => p.id === selectedPresetId)?.context.process_cwd;
    const btnRect = {
      left: buttonCenterX - 48,
      top: buttonCenterY - 18,
      right: buttonCenterX + 48,
      bottom: buttonCenterY + 18,
    };
    const dlgBounds = {
      left: Math.max(20, buttonCenterX - 380),
      top: Math.max(20, buttonCenterY - 250),
      right: Math.min(1900, buttonCenterX + 180),
      bottom: Math.min(1000, buttonCenterY + 60),
    };
    return {
      id: selectedPresetId,
      process_name: processName.trim(),
      window_title: `${processName.trim()} — Active Window`,
      dialog_title: dialogTitle.trim(),
      prompt_text: promptText,
      dialog_bounds: dlgBounds,
      candidate_buttons: [{ text: buttonText.trim(), rect: btnRect }],
      fingerprint: `sim_${selectedPresetId}_${processName}_${buttonText}_${buttonCenterX}_${buttonCenterY}`,
      process_cwd: presetCwd,
    };
  }, [selectedPresetId, processName, dialogTitle, promptText, buttonText, buttonCenterX, buttonCenterY]);

  const filteredLogs = useMemo(() => {
    return logEntries.filter((entry) => {
      if (logFilter !== 'ALL' && entry.outcome !== logFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          entry.process_name.toLowerCase().includes(q) ||
          entry.reason.toLowerCase().includes(q) ||
          entry.button_text.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [logEntries, logFilter, searchQuery]);

  const handleExportCsv = () => {
    if (logEntries.length === 0) return;
    const escape = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const rows = [
      ['Timestamp', 'Decision', 'Process', 'Window', 'Button', 'DryRun', 'Reason'].join(','),
      ...logEntries.map((e) =>
        [
          escape(e.timestamp),
          escape(e.outcome),
          escape(e.process_name),
          escape(e.window_title),
          escape(e.button_text),
          String(e.dry_run),
          escape(e.reason),
        ].join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smartallowguard_decision_log.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const region = config.allowed_screen_region;
  const pctX = (v: number) => `${Math.max(0, Math.min(100, (v / 1920) * 100))}%`;
  const pctY = (v: number) => `${Math.max(0, Math.min(100, (v / 1080) * 100))}%`;

  const btnInRegion =
    !region.enabled ||
    (currentContext.candidate_buttons[0].rect.left >= region.x &&
      currentContext.candidate_buttons[0].rect.top >= region.y &&
      currentContext.candidate_buttons[0].rect.right <= region.x + region.width &&
      currentContext.candidate_buttons[0].rect.bottom <= region.y + region.height);

  // Unified 2D Stage pointer drag handlers (HUD, Target Dialog, Region Move, Region Resize)
  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragRef.current;
    if (mode.kind === 'none') return;
    const rect = monitorRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (mode.kind === 'hud') {
      const xPct = Math.max(2, Math.min(50, ((e.clientX - mode.offsetX - rect.left) / rect.width) * 100));
      const yPct = Math.max(2, Math.min(72, ((e.clientY - mode.offsetY - rect.top) / rect.height) * 100));
      setHudPos({ xPct, yPct });
      return;
    }

    const dxVirtual = Math.round(((e.clientX - mode.startClientX) / rect.width) * 1920);
    const dyVirtual = Math.round(((e.clientY - mode.startClientY) / rect.height) * 1080);

    if (mode.kind === 'dialog') {
      setButtonCenterX(Math.max(430, Math.min(1720, mode.origBtnX + dxVirtual)));
      setButtonCenterY(Math.max(290, Math.min(940, mode.origBtnY + dyVirtual)));
    } else if (mode.kind === 'regionMove') {
      const nx = Math.max(0, Math.min(1920 - region.width, mode.origX + dxVirtual));
      const ny = Math.max(0, Math.min(1080 - region.height, mode.origY + dyVirtual));
      onChangeConfig({
        ...config,
        allowed_screen_region: { ...region, x: nx, y: ny },
      });
    } else if (mode.kind === 'regionResize') {
      const nw = Math.max(240, Math.min(1920 - region.x, mode.origW + dxVirtual));
      const nh = Math.max(180, Math.min(1080 - region.y, mode.origH + dyVirtual));
      onChangeConfig({
        ...config,
        allowed_screen_region: { ...region, width: nw, height: nh },
      });
    }
  };

  const onStagePointerUp = () => {
    dragRef.current = { kind: 'none' };
  };

  const hudStatusLabel = emergencyStopped
    ? 'STOPPED'
    : guardActive
      ? 'ACTIVE'
      : 'PAUSED';
  const hudAccent = emergencyStopped ? '#f87171' : guardActive ? '#4ade80' : '#fbbf24';

  const showSuccessReticle =
    lastDecision !== null &&
    (lastDecision.outcome === 'ALLOWED' || lastDecision.outcome === 'DRY_RUN_MATCH');

  return (
    <div className="space-y-6">
      {/* Top Split: Scenario Builder + Interactive 2D Desktop Stage */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left: Scenario Controls */}
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between shadow-xs">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Prompt Scenario
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Drag the dialog or region directly on the 2D monitor.
                </p>
              </div>
              <button
                type="button"
                onClick={onResetRateLimiter}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Limit
              </button>
            </div>

            <div>
              <label
                htmlFor="preset-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Scenario Preset
              </label>
              <select
                id="preset-select"
                value={selectedPresetId}
                onChange={(e) => handleSelectPreset(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              >
                {DIALOG_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    [{preset.category}] {preset.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Process (.exe)
                </label>
                <input
                  type="text"
                  value={processName}
                  onChange={(e) => setProcessName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Button
                </label>
                <input
                  type="text"
                  value={buttonText}
                  onChange={(e) => setButtonText(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Dialog Title
              </label>
              <input
                type="text"
                value={dialogTitle}
                onChange={(e) => setDialogTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Prompt Context Text
              </label>
              <textarea
                rows={3}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md leading-relaxed focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Button X (px)
                </label>
                <input
                  type="number"
                  min={80}
                  max={1840}
                  value={buttonCenterX}
                  onChange={(e) => setButtonCenterX(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Button Y (px)
                </label>
                <input
                  type="number"
                  min={80}
                  max={1020}
                  value={buttonCenterY}
                  onChange={(e) => setButtonCenterY(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
            </div>

            <label className="p-3 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2 text-xs text-slate-700">
                <Monitor className="w-4 h-4 text-slate-500 shrink-0" />
                <span>Connect Screen 2 (active user cursor)</span>
              </div>
              <input
                type="checkbox"
                checked={userMouseOnScreen2}
                onChange={(e) => onToggleUserMouseScreen2(e.target.checked)}
                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
              />
            </label>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 font-mono">
              {config.click_strategy === 'uia_no_mouse_first'
                ? 'UIA Zero-Mouse'
                : 'Idle Mouse Glide'}
            </span>
            <button
              type="button"
              onClick={() => onEvaluateContext(currentContext)}
              disabled={emergencyStopped}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              Inspect &amp; Execute
            </button>
          </div>
        </div>

        {/* Right: Interactive 2D Windows Desktop Stage */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                2D Desktop Workspace &amp; Floating HUD Stage
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Region: {region.enabled ? `(${region.x}, ${region.y}) ${region.width}×${region.height}` : 'Disabled'} · Drag region, dialog, or HUD
              </p>
            </div>
            <span
              className={`text-xs font-mono font-semibold ${
                btnInRegion ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {btnInRegion ? 'Inside Region Bounds' : 'Outside Region Bounds'}
            </span>
          </div>

          {/* 2D Multi-Monitor Stage Container */}
          <div className={`grid gap-3 ${userMouseOnScreen2 ? 'grid-cols-1 md:grid-cols-12' : 'grid-cols-1'}`}>
            {/* Screen 1: Guarded Primary 2D Desktop */}
            <div
              ref={monitorRef}
              onPointerMove={onStagePointerMove}
              onPointerUp={onStagePointerUp}
              onPointerLeave={onStagePointerUp}
              className={`${
                userMouseOnScreen2 ? 'md:col-span-8' : ''
              } relative w-full aspect-[16/9] bg-[#0B1120] rounded-lg border-2 border-slate-800 overflow-hidden select-none shadow-inner`}
            >
              {/* Subtle 2D Blueprint Grid */}
              <div
                className="absolute inset-0 opacity-20 pointer-events-none"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, #334155 1px, transparent 1px), linear-gradient(to bottom, #334155 1px, transparent 1px)',
                  backgroundSize: '40px 40px',
                }}
              />

              {/* Monitor Label */}
              <div className="absolute top-2.5 left-3 text-[10px] font-mono text-slate-400 pointer-events-none">
                Screen 1 · 1920×1080
              </div>

              {/* Background Open IDE Window Layer (2D Depth) */}
              <div
                className="absolute left-[6%] top-[10%] w-[64%] h-[74%] rounded-md bg-slate-900/90 border border-slate-700/80 shadow-xl pointer-events-none flex flex-col overflow-hidden"
              >
                <div className="h-6 bg-slate-800/90 border-b border-slate-700 px-2.5 flex items-center justify-between text-[10px] font-mono text-slate-300">
                  <span>{processName || 'Code.exe'} — {config.allowed_folders[0] ?? 'Workspace'}</span>
                  <span>_ □ ×</span>
                </div>
                <div className="p-3 space-y-1.5 font-mono text-[10px] text-slate-500">
                  <div className="w-3/4 h-2 bg-slate-800 rounded" />
                  <div className="w-1/2 h-2 bg-slate-800 rounded" />
                  <div className="w-5/6 h-2 bg-slate-800/70 rounded" />
                  <div className="w-2/3 h-2 bg-slate-800/70 rounded" />
                </div>
              </div>

              {/* 2D SVG Trajectory Arc (when human mouse glide is active and matched) */}
              {showSuccessReticle && config.click_strategy === 'human_mouse_when_idle' && (
                <svg
                  viewBox="0 0 1920 1080"
                  className="absolute inset-0 w-full h-full pointer-events-none z-10"
                >
                  <path
                    d={`M 260 880 Q ${(260 + buttonCenterX) / 2} ${Math.max(120, buttonCenterY - 200)} ${buttonCenterX} ${buttonCenterY}`}
                    fill="none"
                    stroke="#38bdf8"
                    strokeWidth="4"
                    strokeDasharray="12 10"
                  />
                  <circle cx="260" cy="880" r="10" fill="#94a3b8" />
                </svg>
              )}

              {/* Draggable & Resizable 2D Allowed Screen Region */}
              {region.enabled && (
                <div
                  style={{
                    left: pctX(region.x),
                    top: pctY(region.y),
                    width: pctX(region.width),
                    height: pctY(region.height),
                  }}
                  className="absolute z-10 border-2 border-dashed border-emerald-400/90 bg-emerald-500/8 rounded-xs"
                >
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      dragRef.current = {
                        kind: 'regionMove',
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origX: region.x,
                        origY: region.y,
                      };
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono text-emerald-200 bg-slate-950/90 border-b border-r border-emerald-500/40 cursor-move"
                  >
                    <Move className="w-2.5 h-2.5" />
                    allowed_screen_region
                  </div>

                  {/* Corner Resize Handle */}
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      dragRef.current = {
                        kind: 'regionResize',
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origW: region.width,
                        origH: region.height,
                      };
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    title="Drag to resize allowed_screen_region"
                    className="absolute -right-1.5 -bottom-1.5 w-4 h-4 bg-emerald-400 border border-slate-950 rounded-xs flex items-center justify-center cursor-nwse-resize"
                  >
                    <Maximize2 className="w-2.5 h-2.5 text-slate-950" />
                  </div>
                </div>
              )}

              {/* Draggable 2D Permission Dialog Box */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = {
                    kind: 'dialog',
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origBtnX: buttonCenterX,
                    origBtnY: buttonCenterY,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                style={{
                  left: pctX(currentContext.dialog_bounds.left),
                  top: pctY(currentContext.dialog_bounds.top),
                  width: pctX(
                    currentContext.dialog_bounds.right - currentContext.dialog_bounds.left,
                  ),
                  height: pctY(
                    currentContext.dialog_bounds.bottom - currentContext.dialog_bounds.top,
                  ),
                }}
                className="absolute z-20 bg-white border border-slate-300 rounded-md shadow-2xl flex flex-col justify-between overflow-hidden cursor-grab active:cursor-grabbing"
              >
                <div>
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-slate-100 border-b border-slate-200 text-[10px] text-slate-700">
                    <span className="font-mono font-semibold truncate">{processName || 'unknown.exe'}</span>
                    <span className="truncate text-slate-500 ml-2">{dialogTitle}</span>
                  </div>
                  <p className="p-2.5 text-[10px] font-mono text-slate-700 line-clamp-3 leading-snug">
                    {promptText}
                  </p>
                </div>

                <div className="px-2.5 pb-2 flex items-center justify-between gap-2">
                  <span className="text-[9px] font-mono text-slate-400">
                    Drag dialog to test region
                  </span>
                  <div className="relative">
                    {showSuccessReticle && (
                      <span
                        aria-hidden="true"
                        className="absolute -inset-1 rounded border-2 border-sky-400 pointer-events-none"
                      />
                    )}
                    <span
                      className={`inline-block px-2.5 py-1 text-[10px] font-semibold rounded border ${
                        btnInRegion
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-red-600 text-white border-red-700'
                      }`}
                    >
                      {buttonText || 'Allow'} ({buttonCenterX}, {buttonCenterY})
                    </span>
                  </div>
                </div>
              </div>

              {/* Draggable Always-On-Top 2D Floating HUD */}
              {config.show_floating_hud && (
                <div
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    const rect = monitorRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    dragRef.current = {
                      kind: 'hud',
                      offsetX: e.clientX - (rect.left + (hudPos.xPct / 100) * rect.width),
                      offsetY: e.clientY - (rect.top + (hudPos.yPct / 100) * rect.height),
                    };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  style={{ left: `${hudPos.xPct}%`, top: `${hudPos.yPct}%` }}
                  className="absolute z-30 w-[49%] min-w-[270px] bg-[#0B1120]/95 border border-slate-600 rounded-lg px-3 py-2 shadow-2xl cursor-grab active:cursor-grabbing"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <ShieldMark2D accentColor={hudAccent} />
                      <span className="text-[11px] font-semibold text-white truncate">
                        SmartAllowGuard
                      </span>
                      <span
                        className="text-[10px] font-mono font-bold"
                        style={{ color: hudAccent }}
                      >
                        {hudStatusLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={onToggleGuard}
                        className="px-2 py-0.5 text-[10px] font-semibold text-white bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded"
                      >
                        {guardActive ? 'Pause' : 'Start'}
                      </button>
                      <button
                        type="button"
                        onClick={onEmergencyStop}
                        className="px-2 py-0.5 text-[10px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded"
                      >
                        Stop
                      </button>
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="px-2 py-0.5 text-[10px] font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded"
                      >
                        Settings
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 px-2 py-0.5 rounded bg-slate-900/90 text-[10px] text-slate-300 truncate font-mono">
                    {logEntries[0]
                      ? `${logEntries[0].outcome} · ${logEntries[0].process_name}`
                      : 'Always on top · Click Settings to edit rules'}
                  </div>
                </div>
              )}

              {/* Windows 2D Taskbar Strip */}
              <div className="absolute inset-x-0 bottom-0 h-7 bg-slate-900/95 border-t border-slate-700/80 px-3 flex items-center justify-between text-[10px] font-mono text-slate-400 pointer-events-none">
                <div className="flex items-center gap-3">
                  <span className="text-sky-400 font-semibold">Win</span>
                  <span className="text-slate-300">{processName || 'Code.exe'}</span>
                  <span>SmartAllowGuard</span>
                </div>
                <span>{config.dry_run ? 'DRY-RUN' : 'LIVE'}</span>
              </div>
            </div>

            {/* Screen 2: Secondary Connected Monitor (shows user working uninterrupted) */}
            {userMouseOnScreen2 && (
              <div className="md:col-span-4 relative aspect-[16/9] md:aspect-auto bg-[#0F172A] rounded-lg border-2 border-slate-700 overflow-hidden select-none flex flex-col justify-between p-3">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>Screen 2 · Secondary Display</span>
                  <span className="text-sky-400">Mouse Active</span>
                </div>

                <div className="my-auto bg-slate-900 border border-slate-700 rounded p-3 space-y-2 relative">
                  <div className="text-[10px] font-mono text-slate-300 border-b border-slate-800 pb-1">
                    Browser / Documentation App
                  </div>
                  <div className="space-y-1.5">
                    <div className="w-4/5 h-2 bg-slate-800 rounded" />
                    <div className="w-3/5 h-2 bg-slate-800 rounded" />
                    <div className="w-2/3 h-2 bg-slate-800 rounded" />
                  </div>
                  <div className="flex items-center gap-1.5 pt-2 text-[10px] font-mono text-sky-300">
                    <MousePointer className="w-3.5 h-3.5" />
                    <span>
                      {config.click_strategy === 'uia_no_mouse_first'
                        ? 'Cursor stays untouched on Screen 2'
                        : 'Guard defers until cursor is idle'}
                    </span>
                  </div>
                </div>

                <div className="text-[10px] font-mono text-slate-500">
                  Isolated from Screen 1 automation
                </div>
              </div>
            )}
          </div>

          {/* 5-Stage Check Pipeline */}
          <div className="border-t border-slate-200 pt-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-slate-800">
                5-Stage Deterministic Safety Pipeline
              </span>
              {lastDecision && (
                <span
                  className={`inline-flex items-center gap-1.5 text-xs ${
                    OUTCOME_STYLE[lastDecision.outcome].textClass
                  }`}
                >
                  {lastDecision.outcome === 'BLOCKED' ? (
                    <ShieldAlert className="w-3.5 h-3.5" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  {OUTCOME_STYLE[lastDecision.outcome].label}
                </span>
              )}
            </div>

            {lastDecision ? (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                {lastDecision.checks.map((chk) => (
                  <div
                    key={chk.rule_name}
                    className="flex items-start justify-between gap-4 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 shrink-0">
                      {chk.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      )}
                      <span className="font-medium text-slate-900">{chk.rule_name}</span>
                    </div>
                    <span className="text-slate-600 font-mono text-right break-all">
                      {chk.detail}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-2">
                Click <strong className="font-medium text-slate-700">Inspect &amp; Execute</strong>{' '}
                to run all 5 deterministic safety checks against the 2D stage above.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Bottom: Live Decision Log */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Live Decision Log</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {logEntries.length} recorded inspection{logEntries.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-slate-100 p-1 rounded-md">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'DRY_RUN_MATCH', label: 'Dry-Run' },
                  { id: 'ALLOWED', label: 'Allowed' },
                  { id: 'BLOCKED', label: 'Blocked' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLogFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    logFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter process or reason..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={logEntries.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>

            <button
              type="button"
              onClick={onClearLog}
              disabled={logEntries.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium text-slate-700">No decision events match this view</p>
            <p className="text-xs text-slate-500 mt-1 mb-4">
              Inspect a dialog preset above to verify how SmartAllowGuard logs ALLOWED or BLOCKED decisions.
            </p>
            <button
              type="button"
              onClick={() => onEvaluateContext(currentContext)}
              disabled={emergencyStopped}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors"
            >
              Inspect Current Scenario
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4 whitespace-nowrap">Time</th>
                  <th className="py-2.5 pr-4 whitespace-nowrap">Decision</th>
                  <th className="py-2.5 pr-4 whitespace-nowrap">Process</th>
                  <th className="py-2.5 pr-4 whitespace-nowrap">Button</th>
                  <th className="py-2.5 whitespace-nowrap">Evaluation Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredLogs.map((entry) => {
                  const st = OUTCOME_STYLE[entry.outcome];
                  return (
                    <tr key={entry.id} className={st.rowBg}>
                      <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                        {entry.timestamp}
                      </td>
                      <td className={`py-2.5 pr-4 whitespace-nowrap ${st.textClass}`}>
                        {st.label}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-slate-800 whitespace-nowrap">
                        {entry.process_name}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-700 whitespace-nowrap">
                        {entry.button_text}
                      </td>
                      <td className="py-2.5 text-slate-700">{entry.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
