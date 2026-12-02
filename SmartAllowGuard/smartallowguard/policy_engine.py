from __future__ import annotations

import os
import re
import time
from collections import deque
from dataclasses import dataclass
from typing import Optional, Protocol

from .config_manager import normalize_allowed_folder
from .models import (
    DecisionOutcome,
    DetectedButton,
    DialogContext,
    EvaluationDecision,
    GuardConfig,
    RuleCheckResult,
    SafeMode,
)

# Match Windows drive paths (C:\foo\bar or C:/foo/bar), UNC paths (\\server\share\path),
# and Unix-like paths (/etc/passwd) embedded in dialog prose.
_WIN_PATH_RE = re.compile(
    r'(?:[a-zA-Z]:[\\/][^\s"\'<>|;*?\r\n]+|\\\\[^\s"\'<>|;*?\r\n]+)'
)
_POSIX_PATH_RE = re.compile(r'(?<![:\w])/(?:[a-zA-Z0-9._-]+/)*[a-zA-Z0-9._-]+')
_TRAVERSAL_RE = re.compile(r'(?:^|[\\/])\.\.(?:[\\/]|$)')
_DANGEROUS_ESCALATION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("encoded powershell", re.compile(r"powershell(?:\.exe)?\s+.*-(?:e|enc|encodedcommand)\b", re.I)),
    ("system32 reference", re.compile(r"[\\/]system32\b", re.I)),
    ("registry hive modification", re.compile(r"\b(?:hklm|hkcu|hkey_local_machine|hkey_current_user)\\", re.I)),
    ("remote pipe execution", re.compile(r"\b(?:curl|wget|irm|iwr)\b.*\|\s*(?:iex|sh|bash|powershell)\b", re.I)),
    ("privilege elevation", re.compile(r"\b(?:runas|uac|elevate|administrator privileges)\b", re.I)),
)


class PluggablePromptEvaluator(Protocol):
    """Optional local evaluator interface for custom heuristic or policy plugins."""

    def evaluate_extra(self, context: DialogContext, config: GuardConfig) -> tuple[bool, str]:
        ...


@dataclass
class RateLimiterState:
    click_timestamps: deque[float]
    dialog_last_clicked: dict[str, float]
    last_click_time: float = 0.0

    def __init__(self) -> None:
        self.click_timestamps = deque()
        self.dialog_last_clicked = {}
        self.last_click_time = 0.0

    def check_allowed(
        self,
        fingerprint: str,
        min_cooldown_s: float,
        max_per_minute: int,
        same_dialog_cooldown_s: float,
        now: Optional[float] = None,
    ) -> tuple[bool, str]:
        ts = time.monotonic() if now is None else now

        # Prune timestamps older than 60s
        while self.click_timestamps and ts - self.click_timestamps[0] > 60.0:
            self.click_timestamps.popleft()

        if self.last_click_time > 0:
            elapsed = ts - self.last_click_time
            if elapsed < min_cooldown_s:
                remaining = min_cooldown_s - elapsed
                return False, f"Rate limit active: wait {remaining:.1f}s before next click."

        if len(self.click_timestamps) >= max_per_minute:
            return False, f"Max clicks per minute ({max_per_minute}) reached."

        if fingerprint and fingerprint in self.dialog_last_clicked:
            dialog_elapsed = ts - self.dialog_last_clicked[fingerprint]
            if dialog_elapsed < same_dialog_cooldown_s:
                remaining = same_dialog_cooldown_s - dialog_elapsed
                return (
                    False,
                    f"Duplicate dialog cooldown: wait {remaining:.1f}s to prevent click loop.",
                )

        return True, f"Rate limit OK ({len(self.click_timestamps)}/{max_per_minute} clicks in 60s)."

    def record_click(self, fingerprint: str, now: Optional[float] = None) -> None:
        ts = time.monotonic() if now is None else now
        self.last_click_time = ts
        self.click_timestamps.append(ts)
        if fingerprint:
            self.dialog_last_clicked[fingerprint] = ts


def _is_windows_style_path(path_str: str) -> bool:
    return bool(re.match(r"^[a-zA-Z]:[\\/]|^\\\\", path_str))


def _canonical_compare_path(path_str: str) -> str:
    # Normalize slashes and lowercase on Windows drive paths so tests work cross-platform.
    cleaned = path_str.strip().rstrip("\\/")
    if _is_windows_style_path(cleaned):
        normalized = cleaned.replace("/", "\\")
        # Collapse '.' segments carefully without altering drive letters on POSIX
        parts: list[str] = []
        for idx, part in enumerate(normalized.split("\\")):
            if idx == 0:
                parts.append(part.lower())
            elif part and part != ".":
                parts.append(part.lower())
        return "\\".join(parts)
    return os.path.normcase(os.path.normpath(os.path.abspath(cleaned)))


def is_path_within_allowed_folders(
    candidate_path: str, allowed_folders: list[str]
) -> tuple[bool, Optional[str], str]:
    """Check if candidate_path strictly stays inside one of allowed_folders."""
    if not allowed_folders:
        return False, None, "No allowed_folders configured (defaulting to BLOCKED)."

    if _TRAVERSAL_RE.search(candidate_path):
        return False, None, f"Blocked path traversal ('..') in '{candidate_path}'."

    cand_norm = _canonical_compare_path(candidate_path)
    for folder in allowed_folders:
        try:
            folder_norm_raw = normalize_allowed_folder(folder)
        except ValueError:
            continue
        folder_norm = _canonical_compare_path(folder_norm_raw)
        if _is_windows_style_path(cand_norm) != _is_windows_style_path(folder_norm):
            continue
        sep = "\\" if _is_windows_style_path(folder_norm) else os.sep
        if cand_norm == folder_norm or cand_norm.startswith(folder_norm + sep):
            return True, folder, f"Path '{candidate_path}' is within '{folder}'."

    return False, None, f"Path '{candidate_path}' is outside allowed_folders."


def extract_paths_from_text(text: str) -> list[str]:
    paths: list[str] = []
    for match in _WIN_PATH_RE.findall(text):
        cleaned = match.rstrip(".,;:)]}\"'")
        if cleaned and cleaned not in paths:
            paths.append(cleaned)
    # Only scan POSIX paths if no drive letter prefix was already matched at that offset
    for match in _POSIX_PATH_RE.finditer(text):
        candidate = match.group(0).rstrip(".,;:)]}\"'")
        # Ignore common URL fragments or prose slashes like "Yes/No"
        if candidate.count("/") >= 2 and candidate not in paths:
            paths.append(candidate)
    return paths


class DeterministicPolicyEngine:
    """5-stage deterministic safety engine with fail-closed defaults."""

    def __init__(
        self,
        rate_limiter: Optional[RateLimiterState] = None,
        extra_evaluator: Optional[PluggablePromptEvaluator] = None,
    ) -> None:
        self.rate_limiter = rate_limiter or RateLimiterState()
        self.extra_evaluator = extra_evaluator

    def evaluate(
        self,
        context: DialogContext,
        config: GuardConfig,
        now: Optional[float] = None,
    ) -> EvaluationDecision:
        checks: list[RuleCheckResult] = []
        combined_text = "\n".join(
            part for part in (context.window_title, context.dialog_title, context.prompt_text) if part
        )

        # 1. Process allowlist check
        proc_lower = (context.process_name or "").strip().lower()
        allowed_procs_lower = {p.strip().lower() for p in config.allowed_processes if p.strip()}
        proc_ok = bool(proc_lower) and proc_lower in allowed_procs_lower
        checks.append(
            RuleCheckResult(
                rule_name="1. Allowed Process",
                passed=proc_ok,
                detail=(
                    f"Process '{context.process_name}' is allowlisted."
                    if proc_ok
                    else f"Process '{context.process_name or 'unknown'}' is not in allowed_processes."
                ),
            )
        )

        # 2. Folder scope & traversal check
        extracted_paths = extract_paths_from_text(combined_text)
        has_raw_traversal = bool(_TRAVERSAL_RE.search(combined_text))
        matched_folder: Optional[str] = None

        if has_raw_traversal:
            folder_ok = False
            folder_detail = "Blocked: path traversal ('..') detected in prompt text."
        elif not config.allowed_folders:
            folder_ok = False
            folder_detail = "Blocked: allowed_folders list is empty."
        elif not extracted_paths:
            folder_ok = False
            folder_detail = "Blocked: ambiguous context — no explicit path inside allowed_folders found."
        else:
            all_inside = True
            outside_reason = ""
            for p in extracted_paths:
                inside, folder_hit, detail = is_path_within_allowed_folders(
                    p, config.allowed_folders
                )
                if not inside:
                    all_inside = False
                    outside_reason = detail
                    break
                if matched_folder is None:
                    matched_folder = folder_hit
            folder_ok = all_inside
            folder_detail = (
                f"All {len(extracted_paths)} referenced path(s) stay inside '{matched_folder}'."
                if folder_ok
                else outside_reason
            )

        checks.append(
            RuleCheckResult(
                rule_name="2. Allowed Folder Scope",
                passed=folder_ok,
                detail=folder_detail,
            )
        )

        # 3. Blocked keywords & suspicious escalation check
        lowered_text = combined_text.lower()
        keyword_hit: Optional[str] = None
        for kw in config.blocked_keywords:
            kw_clean = kw.strip().lower()
            if kw_clean and kw_clean in lowered_text:
                keyword_hit = kw_clean
                break

        if keyword_hit is None:
            for label, pattern in _DANGEROUS_ESCALATION_PATTERNS:
                if pattern.search(combined_text):
                    keyword_hit = label
                    break

        keywords_ok = keyword_hit is None
        checks.append(
            RuleCheckResult(
                rule_name="3. Blocked Keywords & Escalation",
                passed=keywords_ok,
                detail=(
                    "No blocked keywords or escalation patterns detected."
                    if keywords_ok
                    else f"Blocked keyword/pattern detected: '{keyword_hit}'."
                ),
            )
        )

        # 4. Target button & screen region containment check
        allowed_labels_norm = {
            " ".join(b.strip().lower().split())
            for b in config.allowed_button_texts
            if b.strip()
        }
        matched_button: Optional[DetectedButton] = None
        for btn in context.candidate_buttons:
            norm_label = " ".join(btn.text.strip().lower().split())
            if norm_label in allowed_labels_norm:
                matched_button = btn
                break

        if matched_button is None:
            region_ok = False
            region_detail = "No button matching allowed_button_texts was found in dialog."
        else:
            cx, cy = matched_button.rect.center
            in_dialog = context.dialog_bounds.contains_rect(matched_button.rect)
            in_region = config.allowed_screen_region.contains_rect(
                matched_button.rect.left,
                matched_button.rect.top,
                matched_button.rect.right,
                matched_button.rect.bottom,
            )
            if not in_dialog:
                region_ok = False
                region_detail = (
                    f"Button '{matched_button.text}' center ({cx}, {cy}) lies outside dialog bounds."
                )
            elif not in_region:
                region_ok = False
                region_detail = (
                    f"Button '{matched_button.text}' rect lies outside allowed_screen_region."
                )
            else:
                region_ok = True
                region_detail = (
                    f"Button '{matched_button.text}' at ({cx}, {cy}) is inside dialog and allowed_screen_region."
                )

        checks.append(
            RuleCheckResult(
                rule_name="4. Button Label & Screen Region",
                passed=region_ok,
                detail=region_detail,
            )
        )

        # 5. Rate-limiting & click-loop cooldown check
        rate_ok, rate_detail = self.rate_limiter.check_allowed(
            fingerprint=context.fingerprint,
            min_cooldown_s=config.rate_limit.min_cooldown_seconds,
            max_per_minute=config.rate_limit.max_clicks_per_minute,
            same_dialog_cooldown_s=config.rate_limit.same_dialog_cooldown_seconds,
            now=now,
        )
        checks.append(
            RuleCheckResult(
                rule_name="5. Rate Limit & Cooldown",
                passed=rate_ok,
                detail=rate_detail,
            )
        )

        # Optional pluggable local evaluator
        if self.extra_evaluator is not None:
            extra_ok, extra_detail = self.extra_evaluator.evaluate_extra(context, config)
            checks.append(
                RuleCheckResult(
                    rule_name="6. Pluggable Evaluator",
                    passed=extra_ok,
                    detail=extra_detail,
                )
            )
            if not extra_ok:
                return EvaluationDecision(
                    outcome=DecisionOutcome.BLOCKED,
                    reason=f"BLOCKED: {extra_detail}",
                    target_button=matched_button,
                    checks=tuple(checks),
                    matched_folder=matched_folder,
                    blocked_keyword_hit=keyword_hit,
                    requires_auto_pause=False,
                )

        # Fail-closed resolution order (safety-critical checks first)
        if not keywords_ok:
            return EvaluationDecision(
                outcome=DecisionOutcome.BLOCKED,
                reason=f"BLOCKED: High-risk keyword '{keyword_hit}' triggered safety pause.",
                target_button=matched_button,
                checks=tuple(checks),
                matched_folder=matched_folder,
                blocked_keyword_hit=keyword_hit,
                requires_auto_pause=config.auto_pause_on_blocked_keyword,
            )

        if not proc_ok:
            return EvaluationDecision(
                outcome=DecisionOutcome.BLOCKED,
                reason=f"BLOCKED: {checks[0].detail}",
                target_button=matched_button,
                checks=tuple(checks),
            )

        if not folder_ok:
            return EvaluationDecision(
                outcome=DecisionOutcome.BLOCKED,
                reason=f"BLOCKED: {folder_detail}",
                target_button=matched_button,
                checks=tuple(checks),
            )

        if not region_ok:
            return EvaluationDecision(
                outcome=DecisionOutcome.BLOCKED,
                reason=f"BLOCKED: {region_detail}",
                target_button=matched_button,
                checks=tuple(checks),
            )

        if not rate_ok:
            return EvaluationDecision(
                outcome=DecisionOutcome.BLOCKED,
                reason=f"BLOCKED: {rate_detail}",
                target_button=matched_button,
                checks=tuple(checks),
                matched_folder=matched_folder,
            )

        # All 5 safety checks passed!
        if config.dry_run:
            return EvaluationDecision(
                outcome=DecisionOutcome.DRY_RUN_MATCH,
                reason=(
                    f"DRY-RUN MATCH: All safety checks passed for '{matched_button.text}' "
                    f"in '{matched_folder}' (no real click sent)."
                ),
                target_button=matched_button,
                checks=tuple(checks),
                matched_folder=matched_folder,
            )

        if config.safe_mode == SafeMode.ASK_BEFORE_CLICKING:
            return EvaluationDecision(
                outcome=DecisionOutcome.ASK_USER,
                reason=(
                    f"ASK USER: Rules matched '{matched_button.text}' in '{matched_folder}'; "
                    "waiting for manual approval."
                ),
                target_button=matched_button,
                checks=tuple(checks),
                matched_folder=matched_folder,
            )

        return EvaluationDecision(
            outcome=DecisionOutcome.ALLOWED,
            reason=(
                f"ALLOWED: Auto-clicking '{matched_button.text}' for {context.process_name} "
                f"within '{matched_folder}'."
            ),
            target_button=matched_button,
            checks=tuple(checks),
            matched_folder=matched_folder,
        )
