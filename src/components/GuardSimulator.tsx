import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Filter,
  Monitor,
  MousePointer,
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

export const GuardSimulator: React.FC<GuardSimulatorProps> = ({
  config,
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

  // Draggable Floating HUD position (% inside virtual monitor)
  const monitorRef = useRef<HTMLDivElement | null>(null);
  const [hudPos, setHudPos] = useState<{ xPct: number; yPct: number }>({ xPct: 50, yPct: 4 });
  const dragStateRef = useRef<{ dragging: boolean; offsetX: number; offsetY: number }>({
    dragging: false,
    offsetX: 0,
    offsetY: 0,
  });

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
      top: Math.max(20, buttonCenterY - 260),
      right: Math.min(1900, buttonCenterX + 180),
      bottom: Math.min(1060, buttonCenterY + 60),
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

  const handleHudPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = monitorRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragStateRef.current = {
      dragging: true,
      offsetX: e.clientX - (rect.left + (hudPos.xPct / 100) * rect.width),
      offsetY: e.clientY - (rect.top + (hudPos.yPct / 100) * rect.height),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleHudPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current.dragging) return;
    const rect = monitorRef.current?.getBoundingClientRect();
    if (!rect) return;
    const xPct = Math.max(2, Math.min(54, ((e.clientX - dragStateRef.current.offsetX - rect.left) / rect.width) * 100));
    const yPct = Math.max(2, Math.min(78, ((e.clientY - dragStateRef.current.offsetY - rect.top) / rect.height) * 100));
    setHudPos({ xPct, yPct });
  };

  const handleHudPointerUp = () => {
    dragStateRef.current.dragging = false;
  };

  const hudStatusLabel = emergencyStopped
    ? 'STOPPED'
    : guardActive
      ? 'ACTIVE'
      : 'PAUSED';
  const hudStatusColor = emergencyStopped
    ? 'text-red-400'
    : guardActive
      ? 'text-emerald-400'
      : 'text-amber-300';

  return (
    <div className="space-y-6">
      {/* Top Split: Scenario Builder + Virtual Desktop Region & Floating HUD Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Simulated Dialog Prompt
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Test real-PC scenarios including multi-monitor mouse safety.
                </p>
              </div>
              <button
                type="button"
                onClick={onResetRateLimiter}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Cooldown
              </button>
            </div>

            <div>
              <label
                htmlFor="preset-select"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Load Scenario Preset
              </label>
              <select
                id="preset-select"
                value={selectedPresetId}
                onChange={(e) => handleSelectPreset(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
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
                  Owner Process (.exe)
                </label>
                <input
                  type="text"
                  value={processName}
                  onChange={(e) => setProcessName(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Target Button Text
                </label>
                <input
                  type="text"
                  value={buttonText}
                  onChange={(e) => setButtonText(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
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
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Detected Prompt Text
              </label>
              <textarea
                rows={3}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md leading-relaxed focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Button Center X (px)
                </label>
                <input
                  type="number"
                  min={80}
                  max={1840}
                  value={buttonCenterX}
                  onChange={(e) => setButtonCenterX(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Button Center Y (px)
                </label>
                <input
                  type="number"
                  min={80}
                  max={1020}
                  value={buttonCenterY}
                  onChange={(e) => setButtonCenterY(Number(e.target.value) || 0)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>
            </div>

            {/* Multi-Screen / Active Mouse Simulation Toggle */}
            <div className="p-3 rounded-md border border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-700">
                <Monitor className="w-4 h-4 text-slate-500 shrink-0" />
                <span>Simulate user actively moving mouse on Screen 2</span>
              </div>
              <input
                type="checkbox"
                checked={userMouseOnScreen2}
                onChange={(e) => onToggleUserMouseScreen2(e.target.checked)}
                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
              />
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              {config.click_strategy === 'uia_no_mouse_first'
                ? 'UIA zero-mouse invoke first'
                : 'Human mouse when idle'}
            </span>
            <button
              type="button"
              onClick={() => onEvaluateContext(currentContext)}
              disabled={emergencyStopped}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4" />
              Inspect &amp; Evaluate
            </button>
          </div>
        </div>

        {/* Right: Virtual Monitor with Floating HUD + 5-Stage Rule Breakdown */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col gap-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Desktop Floating HUD &amp; Screen Region Preview
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Drag the floating bar below · Click Settings on the HUD to open Policy &amp; Config
              </p>
            </div>
            <span
              className={`text-xs font-mono ${
                btnInRegion ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {btnInRegion ? 'Button Inside Region' : 'Button Outside Region'}
            </span>
          </div>

          {/* Virtual Monitor Canvas */}
          <div
            ref={monitorRef}
            className="relative w-full aspect-[16/9] bg-slate-950 rounded-md border border-slate-800 overflow-hidden select-none"
          >
            <div
              className="absolute inset-0 opacity-15"
              style={{
                backgroundImage:
                  'linear-gradient(to right, #475569 1px, transparent 1px), linear-gradient(to bottom, #475569 1px, transparent 1px)',
                backgroundSize: '48px 48px',
              }}
            />

            {/* Screen 2 Indicator when user mouse is active on another monitor */}
            {userMouseOnScreen2 && (
              <div className="absolute bottom-3 left-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-900/95 border border-sky-500/50 text-[11px] font-mono text-sky-300">
                <MousePointer className="w-3 h-3" />
                User mouse active on Screen 2 (other app)
              </div>
            )}

            {/* Allowed Screen Region Overlay */}
            {region.enabled && (
              <div
                className="absolute border-2 border-dashed border-emerald-400/80 bg-emerald-500/10 pointer-events-none"
                style={{
                  left: pctX(region.x),
                  top: pctY(region.y),
                  width: pctX(region.width),
                  height: pctY(region.height),
                }}
              >
                <span className="inline-block px-2 py-0.5 text-[11px] font-mono text-emerald-300 bg-slate-950/85">
                  allowed_screen_region
                </span>
              </div>
            )}

            {/* Simulated Dialog Box */}
            <div
              className="absolute bg-white border border-slate-300 rounded shadow-lg p-2.5 flex flex-col justify-between overflow-hidden"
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
            >
              <div>
                <div className="flex items-center justify-between text-[11px] text-slate-500 border-b border-slate-100 pb-1">
                  <span className="font-mono truncate">{processName || 'unknown.exe'}</span>
                  <span className="truncate">{dialogTitle}</span>
                </div>
                <p className="mt-1.5 text-[11px] font-mono text-slate-700 line-clamp-3 leading-snug">
                  {promptText}
                </p>
              </div>
              <div className="flex justify-end">
                <span
                  className={`px-2.5 py-1 text-[11px] font-medium rounded border ${
                    lastDecision &&
                    (lastDecision.outcome === 'ALLOWED' ||
                      lastDecision.outcome === 'DRY_RUN_MATCH')
                      ? 'ring-2 ring-sky-400 ring-offset-1'
                      : ''
                  } ${
                    btnInRegion
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-red-600 text-white border-red-700'
                  }`}
                >
                  {buttonText || 'Allow'} ({buttonCenterX}, {buttonCenterY})
                </span>
              </div>
            </div>

            {/* Draggable Always-On-Top Floating HUD Simulation */}
            {config.show_floating_hud && (
              <div
                onPointerDown={handleHudPointerDown}
                onPointerMove={handleHudPointerMove}
                onPointerUp={handleHudPointerUp}
                style={{ left: `${hudPos.xPct}%`, top: `${hudPos.yPct}%` }}
                className="absolute z-20 w-[44%] min-w-[260px] bg-slate-900/95 border border-slate-700 rounded-lg px-3 py-2 shadow-xl cursor-grab active:cursor-grabbing"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-semibold text-white truncate">
                      SmartAllowGuard
                    </span>
                    <span className={`text-[10px] font-mono font-bold ${hudStatusColor}`}>
                      {hudStatusLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={onToggleGuard}
                      className="px-2 py-0.5 text-[10px] font-semibold text-white bg-slate-800 hover:bg-slate-700 rounded"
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
                <div className="text-[10px] text-slate-400 truncate mt-1 font-mono">
                  {logEntries[0]
                    ? `${logEntries[0].outcome} · ${logEntries[0].process_name}`
                    : 'Floating over all apps · Click Settings anytime'}
                </div>
              </div>
            )}
          </div>

          {/* 5-Stage Check Results */}
          <div className="border-t border-slate-200 pt-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold text-slate-800">
                5-Stage Safety Policy Evaluation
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
                Click <strong className="font-medium text-slate-700">Inspect &amp; Evaluate</strong>{' '}
                to inspect the active dialog against all 5 guardrails.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Bottom: Live Decision Log */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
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
