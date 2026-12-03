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
    rowBg: 'hover:bg-emerald-50/70',
  },
  DRY_RUN_MATCH: {
    label: 'DRY-RUN',
    textClass: 'text-blue-700 font-semibold',
    rowBg: 'hover:bg-blue-50/70',
  },
  ASK_USER: {
    label: 'ASK USER',
    textClass: 'text-amber-700 font-semibold',
    rowBg: 'hover:bg-amber-50/70',
  },
  BLOCKED: {
    label: 'BLOCKED',
    textClass: 'text-red-700 font-semibold',
    rowBg: 'hover:bg-red-50/70',
  },
};

const ShieldMark2D: React.FC<{ accentColor: string }> = ({ accentColor }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
    <path
      d="M12 2L20 5.5V12.5C20 17.2 16.5 20.8 12 22C7.5 20.8 4 17.2 4 12.5V5.5L12 2Z"
      fill="#EFF6FF"
      stroke={accentColor}
      strokeWidth="1.75"
    />
    <path
      d="M8.8 12.2L11 14.4L15.4 9.8"
      stroke={accentColor}
      strokeWidth="2"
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
  const [hudPos, setHudPos] = useState<{ xPct: number; yPct: number }>({ xPct: 51, yPct: 5 });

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
      left: Math.max(24, buttonCenterX - 390),
      top: Math.max(36, buttonCenterY - 235),
      right: Math.min(1896, buttonCenterX + 140),
      bottom: Math.min(990, buttonCenterY + 46),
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
    link.download = 'safeallow_decision_log.csv';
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

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragRef.current;
    if (mode.kind === 'none') return;
    const rect = monitorRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (mode.kind === 'hud') {
      const xPct = Math.max(2, Math.min(54, ((e.clientX - mode.offsetX - rect.left) / rect.width) * 100));
      const yPct = Math.max(4, Math.min(76, ((e.clientY - mode.offsetY - rect.top) / rect.height) * 100));
      setHudPos({ xPct, yPct });
      return;
    }

    const dxVirtual = Math.round(((e.clientX - mode.startClientX) / rect.width) * 1920);
    const dyVirtual = Math.round(((e.clientY - mode.startClientY) / rect.height) * 1080);

    if (mode.kind === 'dialog') {
      setButtonCenterX(Math.max(430, Math.min(1740, mode.origBtnX + dxVirtual)));
      setButtonCenterY(Math.max(290, Math.min(930, mode.origBtnY + dyVirtual)));
    } else if (mode.kind === 'regionMove') {
      const nx = Math.max(0, Math.min(1920 - region.width, mode.origX + dxVirtual));
      const ny = Math.max(0, Math.min(1080 - region.height, mode.origY + dyVirtual));
      onChangeConfig({
        ...config,
        allowed_screen_region: { ...region, x: nx, y: ny },
      });
    } else if (mode.kind === 'regionResize') {
      const nw = Math.max(260, Math.min(1920 - region.x, mode.origW + dxVirtual));
      const nh = Math.max(200, Math.min(1080 - region.y, mode.origH + dyVirtual));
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
  const hudAccent = emergencyStopped ? '#dc2626' : guardActive ? '#16a34a' : '#d97706';

  const showSuccessReticle =
    lastDecision !== null &&
    (lastDecision.outcome === 'ALLOWED' || lastDecision.outcome === 'DRY_RUN_MATCH');

  const stageOrder = ['1. Process', '2. Folder Scope', '3. Region', '4. Safety Filter', '5. Rate Limit'];

  return (
    <div className="space-y-6">
      {/* HERO FOCAL ANCHOR: Full-Width Daylight 2D Multi-Monitor Workspace Stage */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              2D Multi-Monitor Workspace &amp; Floating HUD
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              Region: {region.enabled ? `(${region.x}, ${region.y}) ${region.width}×${region.height}` : 'Disabled'}
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              Target: ({buttonCenterX}, {buttonCenterY})
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              Drag region, dialog, or HUD directly on Screen 1
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer whitespace-nowrap shrink-0">
              <input
                type="checkbox"
                checked={userMouseOnScreen2}
                onChange={(e) => onToggleUserMouseScreen2(e.target.checked)}
                className="rounded accent-blue-600"
              />
              <Monitor className="w-3.5 h-3.5 text-blue-600" />
              <span>Screen 2 Active Mouse</span>
            </label>

            <span
              className={`inline-flex items-center gap-1.5 text-xs font-mono font-semibold whitespace-nowrap ${
                btnInRegion ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {btnInRegion ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              {btnInRegion ? 'Inside Region Bounds' : 'Outside Region Bounds'}
            </span>
          </div>
        </div>

        {/* 2D Multi-Monitor Canvas Grid */}
        <div className={`grid gap-3 ${userMouseOnScreen2 ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'}`}>
          {/* Screen 1: 1920x1080 Interactive Daylight 2D Desktop */}
          <div
            ref={monitorRef}
            onPointerMove={onStagePointerMove}
            onPointerUp={onStagePointerUp}
            onPointerLeave={onStagePointerUp}
            className={`${
              userMouseOnScreen2 ? 'lg:col-span-8' : ''
            } relative w-full aspect-[16/9] min-h-[340px] bg-[#EAF0F8] rounded-md border border-slate-300 overflow-hidden select-none shadow-inner`}
          >
            {/* Subtle 2D Blueprint Coordinate Grid */}
            <div
              className="absolute inset-0 opacity-60 pointer-events-none"
              style={{
                backgroundImage:
                  'linear-gradient(to right, #D8E2EF 1px, transparent 1px), linear-gradient(to bottom, #D8E2EF 1px, transparent 1px)',
                backgroundSize: '48px 48px',
              }}
            />

            {/* Top X-Axis Pixel Ruler */}
            <div className="absolute inset-x-0 top-0 h-5 bg-white/90 border-b border-slate-300 px-3 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-600 pointer-events-none z-10">
              <span className="font-semibold text-slate-800">Screen 1 · 1920×1080</span>
              <div className="hidden sm:flex items-center gap-10">
                <span>480</span>
                <span>960</span>
                <span>1440</span>
                <span>1920px</span>
              </div>
            </div>

            {/* Authentic Layered 2D Light IDE Background Window */}
            <div className="absolute left-[4%] top-[9%] w-[66%] h-[78%] rounded bg-white border border-slate-300 shadow-lg pointer-events-none flex flex-col overflow-hidden">
              <div className="h-6 bg-slate-100 border-b border-slate-200 px-3 flex items-center justify-between text-[10px] font-mono text-slate-700">
                <span className="truncate font-semibold">
                  {processName || 'Code.exe'} — {config.allowed_folders[0] ?? 'C:\\Projects\\MyApp'}
                </span>
                <span className="text-slate-400 shrink-0">— □ ×</span>
              </div>

              <div className="flex-1 grid grid-cols-12 overflow-hidden">
                <div className="col-span-4 border-r border-slate-200 bg-slate-50 p-2.5 text-[10px] font-mono text-slate-600 space-y-1">
                  <div className="text-slate-800 font-semibold">WORKSPACE</div>
                  <div className="text-blue-700 pl-1 font-medium">src/</div>
                  <div className="pl-3">main.py</div>
                  <div className="pl-3">policy_engine.py</div>
                  <div className="pl-3 text-slate-400">config.json</div>
                </div>

                <div className="col-span-8 p-3 text-[10px] font-mono leading-relaxed text-slate-800 space-y-1 bg-white">
                  <div>
                    <span className="text-purple-700 font-medium">export async function</span>{' '}
                    <span className="text-blue-700 font-medium">runBuildTask</span>() {'{'}
                  </div>
                  <div className="pl-3 text-slate-600">
                    const cwd = <span className="text-emerald-700">"{config.allowed_folders[0] ?? 'C:\\Projects\\MyApp'}"</span>;
                  </div>
                  <div className="pl-3 text-slate-600">
                    await <span className="text-blue-700">verifyWorkspaceTrust</span>(cwd);
                  </div>
                  <div>{'}'}</div>
                  <div className="mt-4 pt-2 border-t border-slate-200 text-slate-500">
                    PS {config.allowed_folders[0] ?? 'C:\\Projects\\MyApp'}&gt; pytest -q
                  </div>
                </div>
              </div>
            </div>

            {/* 2D Cursor Trajectory SVG Overlay */}
            {showSuccessReticle && config.click_strategy === 'human_mouse_when_idle' && (
              <svg
                viewBox="0 0 1920 1080"
                className="absolute inset-0 w-full h-full pointer-events-none z-10"
              >
                <defs>
                  <marker
                    id="arrow-blue"
                    markerWidth="8"
                    markerHeight="8"
                    refX="6"
                    refY="4"
                    orient="auto"
                  >
                    <path d="M0,0 L8,4 L0,8 Z" fill="#2563eb" />
                  </marker>
                </defs>
                <path
                  d={`M 260 880 Q ${(260 + buttonCenterX) / 2} ${Math.max(120, buttonCenterY - 210)} ${buttonCenterX} ${buttonCenterY}`}
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="4"
                  strokeDasharray="12 10"
                  markerEnd="url(#arrow-blue)"
                />
                <circle cx="260" cy="880" r="10" fill="#475569" stroke="#ffffff" strokeWidth="3" />
              </svg>
            )}

            {/* Interactive Draggable & Resizable 2D Allowed Screen Region */}
            {region.enabled && (
              <div
                style={{
                  left: pctX(region.x),
                  top: pctY(region.y),
                  width: pctX(region.width),
                  height: pctY(region.height),
                }}
                className={`absolute z-10 border-2 border-dashed transition-colors ${
                  btnInRegion
                    ? 'border-emerald-600 bg-emerald-500/10'
                    : 'border-red-600 bg-red-500/10'
                }`}
              >
                <span className="absolute -top-0.5 -left-0.5 w-2.5 h-2.5 border-t-2 border-l-2 border-emerald-700 pointer-events-none" />
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 border-t-2 border-r-2 border-emerald-700 pointer-events-none" />
                <span className="absolute -bottom-0.5 -left-0.5 w-2.5 h-2.5 border-b-2 border-l-2 border-emerald-700 pointer-events-none" />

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
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-mono font-medium text-emerald-900 bg-emerald-50/95 border-b border-r border-emerald-600/50 cursor-move"
                >
                  <Move className="w-2.5 h-2.5 text-emerald-700" />
                  allowed_screen_region ({region.width}×{region.height})
                </div>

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
                  className="absolute -right-2 -bottom-2 w-4 h-4 bg-emerald-600 border border-white rounded-xs flex items-center justify-center cursor-nwse-resize shadow-xs"
                >
                  <Maximize2 className="w-2.5 h-2.5 text-white" />
                </div>
              </div>
            )}

            {/* Draggable High-Craft Light Windows 11 2D Permission Dialog */}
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
              className="absolute z-20 bg-white border border-slate-300 rounded-md shadow-xl flex flex-col justify-between overflow-hidden cursor-grab active:cursor-grabbing"
            >
              <div>
                <div className="flex items-center justify-between px-3 py-1.5 bg-slate-100 border-b border-slate-200 text-[10px]">
                  <span className="font-mono font-semibold text-blue-700 truncate">
                    {processName || 'unknown.exe'}
                  </span>
                  <span className="truncate text-slate-600 ml-2">{dialogTitle}</span>
                </div>
                <p className="p-3 text-[11px] font-mono text-slate-800 line-clamp-3 leading-relaxed">
                  {promptText}
                </p>
              </div>

              <div className="px-3 pb-2.5 flex items-center justify-between gap-2 bg-slate-50 pt-2 border-t border-slate-200">
                <span className="text-[10px] font-mono text-slate-500 truncate">
                  Drag dialog anywhere
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2 py-1 text-[10px] font-medium text-slate-700 bg-white border border-slate-300 rounded">
                    Cancel
                  </span>
                  <div className="relative">
                    {showSuccessReticle && (
                      <span
                        aria-hidden="true"
                        className="absolute -inset-1 rounded border-2 border-blue-600 pointer-events-none"
                      />
                    )}
                    <span
                      className={`inline-block px-2.5 py-1 text-[10px] font-semibold rounded border font-mono tabular-nums ${
                        btnInRegion
                          ? 'bg-blue-600 text-white border-blue-700'
                          : 'bg-red-600 text-white border-red-700'
                      }`}
                    >
                      {buttonText || 'Allow'} ({buttonCenterX}, {buttonCenterY})
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Draggable Always-On-Top Crisp Light 2D Floating HUD */}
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
                className="absolute z-30 w-[46%] min-w-[280px] bg-white/95 border border-slate-300 rounded-lg px-3 py-2 shadow-xl cursor-grab active:cursor-grabbing"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ShieldMark2D accentColor={hudAccent} />
                    <div className="leading-none min-w-0">
                      <div className="text-[11px] font-bold text-slate-900 truncate">
                        SafeAllow
                      </div>
                      <div className="text-[9px] text-slate-500 truncate mt-0.5">
                        SmartAllowGuard
                      </div>
                    </div>
                    <span
                      className="text-[10px] font-mono font-bold shrink-0"
                      style={{ color: hudAccent }}
                    >
                      {hudStatusLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={onToggleGuard}
                      className="px-2 py-0.5 text-[10px] font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded"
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
                      className="px-2 py-0.5 text-[10px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded"
                    >
                      Settings
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] text-slate-700 truncate font-mono">
                  {logEntries[0]
                    ? `${logEntries[0].outcome} · ${logEntries[0].process_name}`
                    : 'Always on top · Click Settings to edit rules'}
                </div>
              </div>
            )}

            {/* Windows 11 Light 2D Taskbar Strip */}
            <div className="absolute inset-x-0 bottom-0 h-7 bg-white/95 border-t border-slate-300 px-3 flex items-center justify-between text-[10px] font-mono text-slate-600 pointer-events-none z-10">
              <div className="flex items-center gap-4">
                <span className="text-blue-600 font-semibold">Start</span>
                <span className="text-slate-900 font-medium">{processName || 'Code.exe'}</span>
                <span>SafeAllow</span>
              </div>
              <span className="font-semibold text-slate-700">{config.dry_run ? 'DRY-RUN' : 'LIVE'}</span>
            </div>
          </div>

          {/* Screen 2: Secondary Connected Monitor */}
          {userMouseOnScreen2 && (
            <div className="lg:col-span-4 relative aspect-[16/9] lg:aspect-auto bg-[#EEF3F9] rounded-md border border-slate-300 overflow-hidden select-none flex flex-col justify-between p-3.5 shadow-inner">
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-600">
                <span className="font-semibold text-slate-800">Screen 2 · Secondary Monitor</span>
                <span className="text-blue-700 font-semibold">User Working</span>
              </div>

              <div className="my-auto bg-white border border-slate-300 rounded-md overflow-hidden shadow-sm">
                <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 text-[10px] font-mono text-slate-700 flex justify-between">
                  <span className="font-medium">Documentation Browser</span>
                  <span className="text-slate-500">msedge.exe</span>
                </div>
                <div className="p-3 space-y-2 text-[11px] text-slate-700">
                  <div className="font-semibold text-slate-900">Windows UI Automation Reference</div>
                  <p className="text-[10px] text-slate-600 leading-relaxed">
                    Background UIA InvokePattern interacts with Screen 1 controls without moving the system pointer.
                  </p>
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200 text-[10px] font-mono text-blue-700 font-medium">
                    <MousePointer className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {config.click_strategy === 'uia_no_mouse_first'
                        ? 'Cursor stays untouched on Screen 2'
                        : 'Guard defers until cursor is idle'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="text-[10px] font-mono text-slate-500">
                Isolated from Screen 1 automation
              </div>
            </div>
          )}
        </div>
      </section>

      {/* MIDDLE 2-COLUMN BALANCED SPLIT: Scenario Builder + 5-Stage Pipeline */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Scenario Controls */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4 shadow-xs">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Prompt Scenario</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure a test prompt or drag directly on the 2D screen above.
                </p>
              </div>
              <button
                type="button"
                onClick={onResetRateLimiter}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Limit
              </button>
            </div>

            <div>
              <label htmlFor="preset-select" className="block text-xs font-medium text-slate-700 mb-1.5">
                Scenario Preset
              </label>
              <select
                id="preset-select"
                value={selectedPresetId}
                onChange={(e) => handleSelectPreset(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white"
              >
                {DIALOG_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    [{preset.category}] {preset.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Process</label>
                <input
                  type="text"
                  value={processName}
                  onChange={(e) => setProcessName(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Button</label>
                <input
                  type="text"
                  value={buttonText}
                  onChange={(e) => setButtonText(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Btn X (px)</label>
                <input
                  type="number"
                  min={80}
                  max={1840}
                  value={buttonCenterX}
                  onChange={(e) => setButtonCenterX(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Btn Y (px)</label>
                <input
                  type="number"
                  min={80}
                  max={1020}
                  value={buttonCenterY}
                  onChange={(e) => setButtonCenterY(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Dialog Title</label>
              <input
                type="text"
                value={dialogTitle}
                onChange={(e) => setDialogTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Prompt Context Text</label>
              <textarea
                rows={2}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 text-slate-900 rounded-md leading-relaxed focus:outline-none focus:border-blue-600 focus:bg-white"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 font-mono">
              {config.click_strategy === 'uia_no_mouse_first'
                ? 'UIA Zero-Mouse First'
                : 'Idle Mouse Glide'}
            </span>
            <button
              type="button"
              onClick={() => onEvaluateContext(currentContext)}
              disabled={emergencyStopped}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              Inspect &amp; Execute
            </button>
          </div>
        </section>

        {/* Right: 5-Stage Deterministic Safety Pipeline */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between shadow-xs">
          <div className="space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  5-Stage Safety Pipeline
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Every prompt must pass all five deterministic checks before any action fires.
                </p>
              </div>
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

            {/* Compact 5-Node Visual Strip */}
            <div className="grid grid-cols-5 gap-2">
              {stageOrder.map((label, idx) => {
                const chk = lastDecision?.checks[idx];
                const nodeStyle = !chk
                  ? 'border-slate-200 bg-slate-50 text-slate-600'
                  : chk.passed
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-red-300 bg-red-50 text-red-800';
                return (
                  <div
                    key={label}
                    className={`px-2 py-2 rounded border text-center text-[11px] font-medium truncate ${nodeStyle}`}
                  >
                    {label}
                  </div>
                );
              })}
            </div>

            {lastDecision ? (
              <div className="divide-y divide-slate-200 border border-slate-200 bg-slate-50 rounded-md">
                {lastDecision.checks.map((chk) => (
                  <div
                    key={chk.rule_name}
                    className="flex items-start justify-between gap-4 px-3.5 py-2.5 text-xs"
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
              <div className="border border-slate-200 bg-slate-50 rounded-md p-6 text-center space-y-2">
                <p className="text-xs text-slate-500">
                  Run <strong className="font-medium text-slate-800">Inspect &amp; Execute</strong> to inspect the current prompt across all five stages.
                </p>
              </div>
            )}
          </div>

          {lastDecision && (
            <div className="mt-4 pt-3 border-t border-slate-200 text-xs font-mono text-slate-700">
              {lastDecision.reason}
            </div>
          )}
        </section>
      </div>

      {/* BOTTOM: Live Decision Log */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Live Decision Log</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {logEntries.length} recorded inspection{logEntries.length === 1 ? '' : 's'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-slate-100 border border-slate-200 p-1 rounded-md">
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
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 text-slate-900 rounded-md focus:outline-none focus:border-blue-600 focus:bg-white"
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
            <p className="text-sm font-medium text-slate-800">No decision events match this view</p>
            <p className="text-xs text-slate-500 mt-1 mb-4">
              Inspect a dialog preset above to verify how SafeAllow logs ALLOWED or BLOCKED decisions.
            </p>
            <button
              type="button"
              onClick={() => onEvaluateContext(currentContext)}
              disabled={emergencyStopped}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors"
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
              <tbody className="divide-y divide-slate-200 text-xs">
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
      </section>
    </div>
  );
};
