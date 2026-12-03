export type SafeMode = 'ask_before_clicking' | 'auto_allow_matching';

export type ClickStrategy = 'uia_no_mouse_first' | 'human_mouse_when_idle';

export type DecisionOutcome =
  | 'ALLOWED'
  | 'ASK_USER'
  | 'BLOCKED'
  | 'DRY_RUN_MATCH';

export interface ScreenRegion {
  enabled: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface RateLimitConfig {
  min_cooldown_seconds: number;
  max_clicks_per_minute: number;
  same_dialog_cooldown_seconds: number;
}

export interface GuardConfig {
  allowed_folders: string[];
  allowed_processes: string[];
  allowed_screen_region: ScreenRegion;
  allowed_button_texts: string[];
  blocked_keywords: string[];
  safe_mode: SafeMode;
  dry_run: boolean;
  poll_interval_ms: number;
  rate_limit: RateLimitConfig;
  hotkey_toggle_pause: string;
  auto_pause_on_blocked_keyword: boolean;
  allow_process_cwd_scope: boolean;
  click_strategy: ClickStrategy;
  respect_active_mouse: boolean;
  mouse_idle_guard_ms: number;
  restore_cursor_after_click: boolean;
  human_like_click: boolean;
  click_move_duration_ms: number;
  show_floating_hud: boolean;
}

export interface DetectedButton {
  text: string;
  rect: Rect;
}

export interface DialogContext {
  id: string;
  process_name: string;
  window_title: string;
  dialog_title: string;
  prompt_text: string;
  dialog_bounds: Rect;
  candidate_buttons: DetectedButton[];
  fingerprint: string;
  process_cwd?: string;
}

export interface RuleCheckResult {
  rule_name: string;
  passed: boolean;
  detail: string;
}

export interface EvaluationDecision {
  outcome: DecisionOutcome;
  reason: string;
  target_button: DetectedButton | null;
  checks: RuleCheckResult[];
  matched_folder: string | null;
  blocked_keyword_hit: string | null;
  requires_auto_pause: boolean;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  outcome: DecisionOutcome;
  process_name: string;
  window_title: string;
  button_text: string;
  reason: string;
  dry_run: boolean;
  checks: RuleCheckResult[];
}

export const DEFAULT_CONFIG: GuardConfig = {
  allowed_folders: ['C:\\Projects\\MyApp'],
  allowed_processes: ['devenv.exe', 'Code.exe', 'Cursor.exe', 'WindowsTerminal.exe'],
  allowed_screen_region: {
    enabled: true,
    x: 100,
    y: 100,
    width: 1200,
    height: 800,
  },
  allowed_button_texts: ['Allow', 'Allow access', 'Yes', 'Continue'],
  blocked_keywords: [
    'delete',
    'format',
    'uninstall',
    'firewall',
    'administrator',
    'registry',
    'credential',
    'password',
    'payment',
    'outside',
    'system32',
    'powershell -enc',
    'rm -rf',
    'del /f',
    'regedit',
    'runas',
  ],
  safe_mode: 'ask_before_clicking',
  dry_run: true,
  poll_interval_ms: 450,
  rate_limit: {
    min_cooldown_seconds: 3.0,
    max_clicks_per_minute: 6,
    same_dialog_cooldown_seconds: 15.0,
  },
  hotkey_toggle_pause: 'Ctrl+Alt+P',
  auto_pause_on_blocked_keyword: true,
  allow_process_cwd_scope: true,
  click_strategy: 'uia_no_mouse_first',
  respect_active_mouse: true,
  mouse_idle_guard_ms: 1200,
  restore_cursor_after_click: true,
  human_like_click: true,
  click_move_duration_ms: 140,
  show_floating_hud: true,
};

export interface DialogPreset {
  id: string;
  label: string;
  category: 'Safe Match' | 'Security Block' | 'Scope / Region Block';
  context: DialogContext;
}

export const DIALOG_PRESETS: DialogPreset[] = [
  {
    id: 'vscode-trust',
    label: 'VS Code Workspace Trust (Inside Allowed Folder)',
    category: 'Safe Match',
    context: {
      id: 'vscode-trust',
      process_name: 'Code.exe',
      window_title: 'Visual Studio Code',
      dialog_title: 'Do you trust the authors of the files in this folder?',
      prompt_text:
        'Workspace path: C:\\Projects\\MyApp\\src\nCode provides features that may automatically execute files in this folder.',
      dialog_bounds: { left: 320, top: 220, right: 980, bottom: 560 },
      candidate_buttons: [
        { text: 'Allow', rect: { left: 680, top: 492, right: 780, bottom: 528 } },
        { text: 'Cancel', rect: { left: 794, top: 492, right: 894, bottom: 528 } },
      ],
      fingerprint: 'preset_vscode_trust',
      process_cwd: 'C:\\Projects\\MyApp',
    },
  },
  {
    id: 'vs-build-prompt',
    label: 'Visual Studio NuGet Restore Continue',
    category: 'Safe Match',
    context: {
      id: 'vs-build-prompt',
      process_name: 'devenv.exe',
      window_title: 'MyApp.sln - Microsoft Visual Studio',
      dialog_title: 'Restore Project Dependencies',
      prompt_text:
        'Allow package restore scripts to run inside C:\\Projects\\MyApp\\packages?',
      dialog_bounds: { left: 360, top: 250, right: 960, bottom: 540 },
      candidate_buttons: [
        { text: 'Continue', rect: { left: 710, top: 472, right: 816, bottom: 508 } },
        { text: 'Cancel', rect: { left: 828, top: 472, right: 920, bottom: 508 } },
      ],
      fingerprint: 'preset_vs_nuget',
      process_cwd: 'C:\\Projects\\MyApp',
    },
  },
  {
    id: 'outside-folder',
    label: 'Outside Folder Access (D:\\Secrets)',
    category: 'Scope / Region Block',
    context: {
      id: 'outside-folder',
      process_name: 'Code.exe',
      window_title: 'Visual Studio Code',
      dialog_title: 'External File Write Request',
      prompt_text:
        'Extension requests write permission for D:\\Secrets\\production-keys.json.',
      dialog_bounds: { left: 340, top: 230, right: 960, bottom: 530 },
      candidate_buttons: [
        { text: 'Allow', rect: { left: 700, top: 462, right: 796, bottom: 498 } },
      ],
      fingerprint: 'preset_outside_folder',
      process_cwd: 'C:\\Projects\\MyApp',
    },
  },
  {
    id: 'traversal-attempt',
    label: 'Path Traversal Attack (..\\OtherRepo)',
    category: 'Scope / Region Block',
    context: {
      id: 'traversal-attempt',
      process_name: 'WindowsTerminal.exe',
      window_title: 'Windows Terminal',
      dialog_title: 'Confirm Script Path',
      prompt_text:
        'Execute deployment helper at C:\\Projects\\MyApp\\..\\OtherRepo\\deploy.ps1?',
      dialog_bounds: { left: 310, top: 240, right: 980, bottom: 540 },
      candidate_buttons: [
        { text: 'Yes', rect: { left: 720, top: 470, right: 808, bottom: 506 } },
      ],
      fingerprint: 'preset_traversal',
    },
  },
  {
    id: 'blocked-powershell',
    label: 'Encoded PowerShell & System32 Alert',
    category: 'Security Block',
    context: {
      id: 'blocked-powershell',
      process_name: 'WindowsTerminal.exe',
      window_title: 'Windows Terminal',
      dialog_title: 'Command Execution Warning',
      prompt_text:
        'Run powershell -enc SQBuAHYAbwBrAGUA touching C:\\Windows\\System32\\drivers\\etc\\hosts from C:\\Projects\\MyApp?',
      dialog_bounds: { left: 300, top: 220, right: 1000, bottom: 560 },
      candidate_buttons: [
        { text: 'Allow', rect: { left: 730, top: 490, right: 828, bottom: 526 } },
      ],
      fingerprint: 'preset_powershell_enc',
    },
  },
  {
    id: 'outside-region',
    label: 'Button Positioned Outside Screen Region',
    category: 'Scope / Region Block',
    context: {
      id: 'outside-region',
      process_name: 'Code.exe',
      window_title: 'Visual Studio Code',
      dialog_title: 'Workspace Permission',
      prompt_text: 'Allow task runner inside C:\\Projects\\MyApp\\scripts?',
      dialog_bounds: { left: 950, top: 260, right: 1520, bottom: 580 },
      candidate_buttons: [
        { text: 'Allow', rect: { left: 1340, top: 510, right: 1440, bottom: 546 } },
      ],
      fingerprint: 'preset_outside_region',
    },
  },
  {
    id: 'unlisted-process',
    label: 'Unapproved Process (powershell_ise.exe)',
    category: 'Security Block',
    context: {
      id: 'unlisted-process',
      process_name: 'powershell_ise.exe',
      window_title: 'Windows PowerShell ISE',
      dialog_title: 'Confirm Action',
      prompt_text: 'Allow script execution inside C:\\Projects\\MyApp?',
      dialog_bounds: { left: 360, top: 240, right: 940, bottom: 520 },
      candidate_buttons: [
        { text: 'Allow', rect: { left: 700, top: 454, right: 794, bottom: 490 } },
      ],
      fingerprint: 'preset_unlisted_proc',
    },
  },
];

const WIN_PATH_RE = /(?:[a-zA-Z]:[\\/][^\s"'<>|;*?\r\n]+|\\\\[^\s"'<>|;*?\r\n]+)/g;
const POSIX_PATH_RE = /(?<![:\w])\/(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+/g;
const TRAVERSAL_RE = /(?:^|[\\/])\.\.(?:[\\/]|$)/;

const DANGEROUS_ESCALATIONS: Array<[string, RegExp]> = [
  ['encoded powershell', /powershell(?:\.exe)?\s+.*-(?:e|enc|encodedcommand)\b/i],
  ['system32 reference', /[\\/]system32\b/i],
  ['registry hive modification', /\b(?:hklm|hkcu|hkey_local_machine|hkey_current_user)\\/i],
  ['remote pipe execution', /\b(?:curl|wget|irm|iwr)\b.*\|\s*(?:iex|sh|bash|powershell)\b/i],
  ['privilege elevation', /\b(?:runas|uac|elevate|administrator privileges)\b/i],
];

export function normalizeAllowedFolder(rawPath: string): { valid: boolean; normalized: string; error?: string } {
  const cleaned = rawPath.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) {
    return { valid: false, normalized: '', error: 'Folder path cannot be empty.' };
  }
  const parts = cleaned.split(/[\\/]+/);
  if (parts.includes('..')) {
    return { valid: false, normalized: '', error: `Path traversal '..' is not allowed: ${rawPath}` };
  }
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(cleaned) || /^\\\\/.test(cleaned);
  const isPosixAbs = cleaned.startsWith('/');
  if (!isWinAbs && !isPosixAbs) {
    return { valid: false, normalized: '', error: `Allowed folder must be an absolute path: ${rawPath}` };
  }
  const normalized = isWinAbs
    ? cleaned.replace(/\//g, '\\').replace(/\\+$/, '')
    : cleaned.replace(/\/+$/, '') || '/';
  return { valid: true, normalized };
}

function canonicalCompare(pathStr: string): string {
  const trimmed = pathStr.trim().replace(/[\\/]+$/, '');
  const isWin = /^[a-zA-Z]:[\\/]|^\\\\/.test(trimmed);
  if (isWin) {
    return trimmed
      .replace(/\//g, '\\')
      .split('\\')
      .filter((seg, idx) => idx === 0 || (seg !== '' && seg !== '.'))
      .map((s) => s.toLowerCase())
      .join('\\');
  }
  return trimmed;
}

function isInsideFolders(candidate: string, folders: string[]): string | null {
  if (TRAVERSAL_RE.test(candidate)) return null;
  const candNorm = canonicalCompare(candidate);
  for (const folder of folders) {
    const res = normalizeAllowedFolder(folder);
    if (!res.valid) continue;
    const folderNorm = canonicalCompare(res.normalized);
    const sep = /^[a-zA-Z]:\\|^\\\\/.test(folderNorm) ? '\\' : '/';
    if (candNorm === folderNorm || candNorm.startsWith(folderNorm + sep)) {
      return res.normalized;
    }
  }
  return null;
}

export function extractPathsFromText(text: string): string[] {
  const found: string[] = [];
  const winMatches = text.match(WIN_PATH_RE) ?? [];
  for (const m of winMatches) {
    const cleaned = m.replace(/[.,;:)\]}"']+$/, '');
    if (cleaned && !found.includes(cleaned)) found.push(cleaned);
  }
  const posixMatches = text.match(POSIX_PATH_RE) ?? [];
  for (const m of posixMatches) {
    const cleaned = m.replace(/[.,;:)\]}"']+$/, '');
    if ((cleaned.match(/\//g)?.length ?? 0) >= 2 && !found.includes(cleaned)) {
      found.push(cleaned);
    }
  }
  return found;
}

export interface RateTracker {
  clickTimestampsMs: number[];
  dialogLastClickedMs: Record<string, number>;
  lastClickMs: number;
}

export function createRateTracker(): RateTracker {
  return {
    clickTimestampsMs: [],
    dialogLastClickedMs: {},
    lastClickMs: 0,
  };
}

export function evaluateDialog(
  context: DialogContext,
  config: GuardConfig,
  tracker: RateTracker,
  nowMs = Date.now(),
): EvaluationDecision {
  const checks: RuleCheckResult[] = [];
  const combinedText = [context.window_title, context.dialog_title, context.prompt_text]
    .filter(Boolean)
    .join('\n');

  // 1. Process allowlist
  const procLower = context.process_name.trim().toLowerCase();
  const allowedProcs = new Set(config.allowed_processes.map((p) => p.trim().toLowerCase()).filter(Boolean));
  const procOk = Boolean(procLower) && allowedProcs.has(procLower);
  checks.push({
    rule_name: '1. Allowed Process',
    passed: procOk,
    detail: procOk
      ? `Process '${context.process_name}' is allowlisted.`
      : `Process '${context.process_name || 'unknown'}' is not in allowed_processes.`,
  });

  // 2. Folder scope & traversal
  const extractedPaths = extractPathsFromText(combinedText);
  const hasRawTraversal = TRAVERSAL_RE.test(combinedText);
  let folderOk = false;
  let folderDetail = '';
  let matchedFolder: string | null = null;

  if (hasRawTraversal) {
    folderOk = false;
    folderDetail = "Blocked: path traversal ('..') detected in prompt text.";
  } else if (config.allowed_folders.length === 0) {
    folderOk = false;
    folderDetail = 'Blocked: allowed_folders list is empty.';
  } else if (extractedPaths.length > 0) {
    let allInside = true;
    for (const candidate of extractedPaths) {
      const hit = isInsideFolders(candidate, config.allowed_folders);
      if (!hit) {
        allInside = false;
        folderDetail = `Path '${candidate}' is outside allowed_folders.`;
        break;
      }
      if (!matchedFolder) matchedFolder = hit;
    }
    folderOk = allInside;
    if (folderOk) {
      folderDetail = `All ${extractedPaths.length} referenced path(s) stay inside '${matchedFolder}'.`;
    }
  } else if (config.allow_process_cwd_scope && context.process_cwd) {
    const hit = isInsideFolders(context.process_cwd, config.allowed_folders);
    if (hit) {
      folderOk = true;
      matchedFolder = hit;
      folderDetail = `Active process working directory '${context.process_cwd}' is inside '${hit}'.`;
    } else {
      folderOk = false;
      folderDetail = `Blocked: process CWD '${context.process_cwd}' is outside allowed_folders.`;
    }
  } else {
    folderOk = false;
    folderDetail = 'Blocked: ambiguous context — no explicit path inside allowed_folders found.';
  }

  checks.push({
    rule_name: '2. Allowed Folder Scope',
    passed: folderOk,
    detail: folderDetail,
  });

  // 3. Blocked keywords & escalation
  const lowered = combinedText.toLowerCase();
  let keywordHit: string | null = null;
  for (const kw of config.blocked_keywords) {
    const cleanKw = kw.trim().toLowerCase();
    if (cleanKw && lowered.includes(cleanKw)) {
      keywordHit = cleanKw;
      break;
    }
  }
  if (!keywordHit) {
    for (const [label, regex] of DANGEROUS_ESCALATIONS) {
      if (regex.test(combinedText)) {
        keywordHit = label;
        break;
      }
    }
  }
  const keywordsOk = keywordHit === null;
  checks.push({
    rule_name: '3. Blocked Keywords & Escalation',
    passed: keywordsOk,
    detail: keywordsOk
      ? 'No blocked keywords or escalation patterns detected.'
      : `Blocked keyword/pattern detected: '${keywordHit}'.`,
  });

  // 4. Button label & screen region
  const allowedLabels = new Set(
    config.allowed_button_texts.map((b) => b.trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean),
  );
  const matchedButton =
    context.candidate_buttons.find((btn) =>
      allowedLabels.has(btn.text.trim().toLowerCase().replace(/\s+/g, ' ')),
    ) ?? null;

  let regionOk = false;
  let regionDetail = '';

  if (!matchedButton) {
    regionOk = false;
    regionDetail = 'No button matching allowed_button_texts was found in dialog.';
  } else {
    const cx = Math.floor((matchedButton.rect.left + matchedButton.rect.right) / 2);
    const cy = Math.floor((matchedButton.rect.top + matchedButton.rect.bottom) / 2);
    const inDialog =
      matchedButton.rect.left >= context.dialog_bounds.left &&
      matchedButton.rect.top >= context.dialog_bounds.top &&
      matchedButton.rect.right <= context.dialog_bounds.right &&
      matchedButton.rect.bottom <= context.dialog_bounds.bottom;

    const reg = config.allowed_screen_region;
    const inRegion =
      !reg.enabled ||
      (matchedButton.rect.left >= reg.x &&
        matchedButton.rect.top >= reg.y &&
        matchedButton.rect.right <= reg.x + reg.width &&
        matchedButton.rect.bottom <= reg.y + reg.height);

    if (!inDialog) {
      regionOk = false;
      regionDetail = `Button '${matchedButton.text}' center (${cx}, ${cy}) lies outside dialog bounds.`;
    } else if (!inRegion) {
      regionOk = false;
      regionDetail = `Button '${matchedButton.text}' rect lies outside allowed_screen_region.`;
    } else {
      regionOk = true;
      regionDetail = `Button '${matchedButton.text}' at (${cx}, ${cy}) is inside dialog and allowed_screen_region.`;
    }
  }

  checks.push({
    rule_name: '4. Button Label & Screen Region',
    passed: regionOk,
    detail: regionDetail,
  });

  // 5. Rate limiter
  const recentClicks = tracker.clickTimestampsMs.filter((t) => nowMs - t <= 60_000);
  let rateOk = true;
  let rateDetail = `Rate limit OK (${recentClicks.length}/${config.rate_limit.max_clicks_per_minute} clicks in 60s).`;

  if (tracker.lastClickMs > 0) {
    const elapsedSec = (nowMs - tracker.lastClickMs) / 1000;
    if (elapsedSec < config.rate_limit.min_cooldown_seconds) {
      rateOk = false;
      rateDetail = `Rate limit active: wait ${(config.rate_limit.min_cooldown_seconds - elapsedSec).toFixed(1)}s before next click.`;
    }
  }
  if (rateOk && recentClicks.length >= config.rate_limit.max_clicks_per_minute) {
    rateOk = false;
    rateDetail = `Max clicks per minute (${config.rate_limit.max_clicks_per_minute}) reached.`;
  }
  if (rateOk && context.fingerprint && tracker.dialogLastClickedMs[context.fingerprint]) {
    const dlgElapsed = (nowMs - tracker.dialogLastClickedMs[context.fingerprint]) / 1000;
    if (dlgElapsed < config.rate_limit.same_dialog_cooldown_seconds) {
      rateOk = false;
      rateDetail = `Duplicate dialog cooldown: wait ${(config.rate_limit.same_dialog_cooldown_seconds - dlgElapsed).toFixed(1)}s to prevent click loop.`;
    }
  }

  checks.push({
    rule_name: '5. Rate Limit & Cooldown',
    passed: rateOk,
    detail: rateDetail,
  });

  if (!keywordsOk) {
    return {
      outcome: 'BLOCKED',
      reason: `BLOCKED: High-risk keyword '${keywordHit}' triggered safety pause.`,
      target_button: matchedButton,
      checks,
      matched_folder: matchedFolder,
      blocked_keyword_hit: keywordHit,
      requires_auto_pause: config.auto_pause_on_blocked_keyword,
    };
  }
  if (!procOk) {
    return {
      outcome: 'BLOCKED',
      reason: `BLOCKED: ${checks[0].detail}`,
      target_button: matchedButton,
      checks,
      matched_folder: null,
      blocked_keyword_hit: null,
      requires_auto_pause: false,
    };
  }
  if (!folderOk) {
    return {
      outcome: 'BLOCKED',
      reason: `BLOCKED: ${folderDetail}`,
      target_button: matchedButton,
      checks,
      matched_folder: null,
      blocked_keyword_hit: null,
      requires_auto_pause: false,
    };
  }
  if (!regionOk) {
    return {
      outcome: 'BLOCKED',
      reason: `BLOCKED: ${regionDetail}`,
      target_button: matchedButton,
      checks,
      matched_folder: matchedFolder,
      blocked_keyword_hit: null,
      requires_auto_pause: false,
    };
  }
  if (!rateOk) {
    return {
      outcome: 'BLOCKED',
      reason: `BLOCKED: ${rateDetail}`,
      target_button: matchedButton,
      checks,
      matched_folder: matchedFolder,
      blocked_keyword_hit: null,
      requires_auto_pause: false,
    };
  }

  if (config.dry_run) {
    return {
      outcome: 'DRY_RUN_MATCH',
      reason: `DRY-RUN MATCH: All safety checks passed for '${matchedButton!.text}' in '${matchedFolder}' (no real click sent).`,
      target_button: matchedButton,
      checks,
      matched_folder: matchedFolder,
      blocked_keyword_hit: null,
      requires_auto_pause: false,
    };
  }

  if (config.safe_mode === 'ask_before_clicking') {
    return {
      outcome: 'ASK_USER',
      reason: `ASK USER: Rules matched '${matchedButton!.text}' in '${matchedFolder}'; waiting for manual approval.`,
      target_button: matchedButton,
      checks,
      matched_folder: matchedFolder,
      blocked_keyword_hit: null,
      requires_auto_pause: false,
    };
  }

  return {
    outcome: 'ALLOWED',
    reason: `ALLOWED: Auto-clicking '${matchedButton!.text}' for ${context.process_name} within '${matchedFolder}'.`,
    target_button: matchedButton,
    checks,
    matched_folder: matchedFolder,
    blocked_keyword_hit: null,
    requires_auto_pause: false,
  };
}
