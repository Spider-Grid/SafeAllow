import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Code2,
  OctagonAlert,
  Pause,
  Play,
  Shield,
  SlidersHorizontal,
} from 'lucide-react';
import { CodeExplorer } from './components/CodeExplorer';
import { GuardSimulator } from './components/GuardSimulator';
import { PolicyEditor } from './components/PolicyEditor';
import {
  type ActivityLogEntry,
  createRateTracker,
  DEFAULT_CONFIG,
  type DialogContext,
  evaluateDialog,
  type EvaluationDecision,
  type GuardConfig,
} from './engine/policyEngine';

type ActiveTab = 'simulator' | 'policy' | 'code';

const TAB_LABELS: Record<ActiveTab, string> = {
  simulator: '2D Guard Stage & Floating HUD',
  policy: 'Policy Rules & Config',
  code: 'Windows Project & .exe Build',
};

const SidebarShield2D: React.FC<{ accent: string }> = ({ accent }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
    <path
      d="M12 2L20 5.4V12.2C20 17.1 16.5 20.8 12 22C7.5 20.8 4 17.1 4 12.2V5.4L12 2Z"
      fill="#EFF6FF"
      stroke={accent}
      strokeWidth="1.75"
    />
    <path
      d="M12 4.4L17.6 6.9V12.1C17.6 15.7 15.2 18.6 12 19.6C8.8 18.6 6.4 15.7 6.4 12.1V6.9L12 4.4Z"
      fill="#FFFFFF"
      stroke="#CBD5E1"
      strokeWidth="1"
    />
    <path
      d="M8.8 12.2L11 14.4L15.4 9.8"
      stroke={accent}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('simulator');
  const [config, setConfig] = useState<GuardConfig>(DEFAULT_CONFIG);
  const [guardActive, setGuardActive] = useState<boolean>(false);
  const [emergencyStopped, setEmergencyStopped] = useState<boolean>(false);
  const [userMouseOnScreen2, setUserMouseOnScreen2] = useState<boolean>(false);
  const [logEntries, setLogEntries] = useState<ActivityLogEntry[]>([]);
  const [lastDecision, setLastDecision] = useState<EvaluationDecision | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    context: DialogContext;
    decision: EvaluationDecision;
  } | null>(null);

  const rateTrackerRef = useRef(createRateTracker());

  const appendLog = useCallback((entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>) => {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    setLogEntries((prev) => [
      {
        ...entry,
        id: `${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: ts,
      },
      ...prev,
    ]);
  }, []);

  const triggerEmergencyStop = useCallback(() => {
    setGuardActive(false);
    setEmergencyStopped(true);
    setPendingApproval(null);
    appendLog({
      outcome: 'BLOCKED',
      process_name: 'SYSTEM',
      window_title: 'Emergency Stop',
      button_text: '-',
      reason: 'Emergency stop activated (Ctrl+Alt+P or ESC). All clicking halted.',
      dry_run: config.dry_run,
      checks: [],
    });
  }, [appendLog, config.dry_run]);

  const handleToggleGuard = useCallback(() => {
    if (emergencyStopped) {
      setEmergencyStopped(false);
      setGuardActive(true);
      return;
    }
    setGuardActive((prev) => !prev);
  }, [emergencyStopped]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey && e.altKey && e.key.toLowerCase() === 'p') || e.key === 'Escape') {
        e.preventDefault();
        if (guardActive || pendingApproval) {
          triggerEmergencyStop();
        } else {
          handleToggleGuard();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guardActive, handleToggleGuard, pendingApproval, triggerEmergencyStop]);

  const handleEvaluateContext = (ctx: DialogContext) => {
    if (emergencyStopped) return;
    const nowMs = Date.now();
    const decision = evaluateDialog(ctx, config, rateTrackerRef.current, nowMs);
    setLastDecision(decision);

    if (decision.requires_auto_pause) {
      setGuardActive(false);
    }

    if (decision.outcome === 'ASK_USER' && decision.target_button) {
      setPendingApproval({ context: ctx, decision });
      return;
    }

    if (decision.outcome === 'ALLOWED') {
      if (
        userMouseOnScreen2 &&
        config.click_strategy === 'human_mouse_when_idle' &&
        config.respect_active_mouse
      ) {
        appendLog({
          outcome: 'BLOCKED',
          process_name: ctx.process_name,
          window_title: ctx.dialog_title || ctx.window_title,
          button_text: decision.target_button?.text ?? '-',
          reason:
            'Deferred: user cursor is active on Screen 2 (Switch to UIA Zero-Mouse First to click without touching mouse).',
          dry_run: config.dry_run,
          checks: decision.checks,
        });
        return;
      }

      rateTrackerRef.current.lastClickMs = nowMs;
      rateTrackerRef.current.clickTimestampsMs.push(nowMs);
      rateTrackerRef.current.dialogLastClickedMs[ctx.fingerprint] = nowMs;

      const methodNote =
        config.click_strategy === 'uia_no_mouse_first'
          ? 'via UIA InvokePattern (zero mouse interference on Screen 2)'
          : 'via idle-guarded SendInput (cursor restored)';

      appendLog({
        outcome: 'ALLOWED',
        process_name: ctx.process_name || 'unknown',
        window_title: ctx.dialog_title || ctx.window_title,
        button_text: decision.target_button?.text ?? '-',
        reason: `ALLOWED: Executed '${decision.target_button?.text}' ${methodNote} within '${decision.matched_folder}'.`,
        dry_run: config.dry_run,
        checks: decision.checks,
      });
      return;
    }

    appendLog({
      outcome: decision.outcome,
      process_name: ctx.process_name || 'unknown',
      window_title: ctx.dialog_title || ctx.window_title,
      button_text: decision.target_button?.text ?? '-',
      reason: decision.reason,
      dry_run: config.dry_run,
      checks: decision.checks,
    });
  };

  const handleResolveApproval = (approved: boolean) => {
    if (!pendingApproval) return;
    const { context, decision } = pendingApproval;
    const btn = decision.target_button;
    setPendingApproval(null);

    if (approved && btn) {
      const nowMs = Date.now();
      rateTrackerRef.current.lastClickMs = nowMs;
      rateTrackerRef.current.clickTimestampsMs.push(nowMs);
      rateTrackerRef.current.dialogLastClickedMs[context.fingerprint] = nowMs;

      appendLog({
        outcome: 'ALLOWED',
        process_name: context.process_name,
        window_title: context.dialog_title,
        button_text: btn.text,
        reason: `ALLOWED: Operator approved single click on '${btn.text}' within '${decision.matched_folder}'.`,
        dry_run: config.dry_run,
        checks: decision.checks,
      });
    } else {
      appendLog({
        outcome: 'BLOCKED',
        process_name: context.process_name,
        window_title: context.dialog_title,
        button_text: btn?.text ?? '-',
        reason: 'BLOCKED: Operator declined approval in Ask-Before-Clicking prompt.',
        dry_run: config.dry_run,
        checks: decision.checks,
      });
    }
  };

  const handleResetRateLimiter = () => {
    rateTrackerRef.current = createRateTracker();
  };

  const statusText = emergencyStopped
    ? 'Emergency Stopped'
    : guardActive
      ? 'Monitoring Active'
      : 'Paused';

  const statusColor = emergencyStopped
    ? 'text-red-600'
    : guardActive
      ? 'text-emerald-600'
      : 'text-amber-600';

  const shieldAccent = emergencyStopped ? '#dc2626' : guardActive ? '#16a34a' : '#2563eb';

  return (
    <div className="min-h-screen bg-[#F4F7FB] text-slate-900 flex flex-col lg:flex-row">
      {/* Left Navigation & Guard Control Console */}
      <aside className="w-full lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col justify-between">
        <div>
          <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
            <SidebarShield2D accent={shieldAccent} />
            <div className="min-w-0 leading-tight">
              <div className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
                SafeAllow
              </div>
              <div className="text-[10px] font-medium text-slate-500 whitespace-nowrap">
                SmartAllowGuard
              </div>
            </div>
          </div>

          <nav className="p-3 space-y-1">
            {(
              [
                { id: 'simulator', label: '2D Stage & HUD', icon: Shield },
                { id: 'policy', label: 'Policy & Rules', icon: SlidersHorizontal },
                { id: 'code', label: 'Desktop Code & .exe', icon: Code2 },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-700 font-semibold border border-blue-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="mx-3 mt-2 pt-4 border-t border-slate-200 space-y-4">
            <div className="px-1">
              <div className="text-xs font-medium text-slate-500">Guard State</div>
              <div className={`text-sm font-semibold mt-0.5 ${statusColor}`}>{statusText}</div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={handleToggleGuard}
                className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  guardActive
                    ? 'text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300'
                    : 'text-white bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {guardActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                {emergencyStopped
                  ? 'Resume Guard'
                  : guardActive
                    ? 'Pause Guard'
                    : 'Start Guard'}
              </button>

              <button
                type="button"
                onClick={triggerEmergencyStop}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap"
              >
                <OctagonAlert className="w-3.5 h-3.5" />
                Emergency Stop (Ctrl+Alt+P)
              </button>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-3 px-1">
              <div>
                <div className="text-xs font-medium text-slate-600 mb-1.5">Safe Mode</div>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="safe_mode"
                      checked={config.safe_mode === 'ask_before_clicking'}
                      onChange={() =>
                        setConfig((c) => ({ ...c, safe_mode: 'ask_before_clicking' }))
                      }
                      className="accent-blue-600"
                    />
                    Ask Before Clicking
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="radio"
                      name="safe_mode"
                      checked={config.safe_mode === 'auto_allow_matching'}
                      onChange={() =>
                        setConfig((c) => ({ ...c, safe_mode: 'auto_allow_matching' }))
                      }
                      className="accent-blue-600"
                    />
                    Auto-Allow Matching Rules
                  </label>
                </div>
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={config.dry_run}
                  onChange={(e) => setConfig((c) => ({ ...c, dry_run: e.target.checked }))}
                  className="mt-0.5 rounded accent-blue-600"
                />
                <span>Dry-Run / Simulate only</span>
              </label>

              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.show_floating_hud}
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, show_floating_hud: e.target.checked }))
                  }
                  className="mt-0.5 rounded accent-blue-600"
                />
                <span>Floating On-Screen HUD</span>
              </label>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500">
          <div>Windows 10/11 Desktop Guard</div>
          <div className="mt-0.5 font-mono tabular-nums text-slate-700">
            {config.allowed_folders.length} folder · {config.allowed_processes.length} apps
          </div>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-700 font-medium whitespace-nowrap">SafeAllow</span>
            <span className="text-slate-400 text-xs whitespace-nowrap hidden sm:inline">
              (SmartAllowGuard)
            </span>
            <span className="text-slate-300" aria-hidden="true">/</span>
            <h1 className="font-semibold text-slate-900 truncate">{TAB_LABELS[activeTab]}</h1>
          </div>

          <div className="flex items-center gap-6 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap font-mono">
              {config.dry_run ? 'Dry-Run On' : 'Live Mode'}
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              {config.click_strategy === 'uia_no_mouse_first'
                ? 'UIA Zero-Mouse'
                : 'Idle Mouse Glide'}
            </span>
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === 'code' ? 'simulator' : 'code')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {activeTab === 'code' ? 'Back to 2D Stage' : 'Desktop Code & .exe Guide'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === 'simulator' && (
            <GuardSimulator
              config={config}
              onChangeConfig={setConfig}
              guardActive={guardActive}
              emergencyStopped={emergencyStopped}
              userMouseOnScreen2={userMouseOnScreen2}
              onToggleUserMouseScreen2={setUserMouseOnScreen2}
              onToggleGuard={handleToggleGuard}
              onEmergencyStop={triggerEmergencyStop}
              onOpenSettings={() => setActiveTab('policy')}
              logEntries={logEntries}
              lastDecision={lastDecision}
              onEvaluateContext={handleEvaluateContext}
              onClearLog={() => setLogEntries([])}
              onResetRateLimiter={handleResetRateLimiter}
            />
          )}
          {activeTab === 'policy' && (
            <PolicyEditor config={config} onChangeConfig={setConfig} />
          )}
          {activeTab === 'code' && <CodeExplorer />}
        </main>
      </div>

      {pendingApproval && pendingApproval.decision.target_button && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="approval-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-6 shadow-xl space-y-4">
            <div>
              <h2 id="approval-title" className="text-base font-semibold text-slate-900">
                Approve Single Click?
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                All 5 safety checks passed. Safe Mode is set to Ask Before Clicking.
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between gap-4">
                <span className="text-slate-500">Application</span>
                <span className="font-mono font-medium text-slate-900">
                  {pendingApproval.context.process_name}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500">Matched Folder</span>
                <span className="font-mono text-slate-900">
                  {pendingApproval.decision.matched_folder}
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-slate-500">Target Button</span>
                <span className="font-mono text-blue-700 font-semibold">
                  {pendingApproval.decision.target_button.text} at (
                  {Math.round(
                    (pendingApproval.decision.target_button.rect.left +
                      pendingApproval.decision.target_button.rect.right) /
                      2,
                  )}
                  ,{' '}
                  {Math.round(
                    (pendingApproval.decision.target_button.rect.top +
                      pendingApproval.decision.target_button.rect.bottom) /
                      2,
                  )}
                  )
                </span>
              </div>
            </div>

            <p className="text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded p-3 whitespace-pre-wrap">
              {pendingApproval.context.prompt_text}
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => handleResolveApproval(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
              >
                Block Action
              </button>
              <button
                type="button"
                onClick={() => handleResolveApproval(true)}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors"
              >
                Allow Once
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
