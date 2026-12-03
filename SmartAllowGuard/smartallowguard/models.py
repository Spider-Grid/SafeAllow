from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Optional


class SafeMode(str, Enum):
    ASK_BEFORE_CLICKING = "ask_before_clicking"
    AUTO_ALLOW_MATCHING = "auto_allow_matching"


class DecisionOutcome(str, Enum):
    ALLOWED = "ALLOWED"
    ASK_USER = "ASK_USER"
    BLOCKED = "BLOCKED"
    DRY_RUN_MATCH = "DRY_RUN_MATCH"


class ClickStrategy(str, Enum):
    UIA_NO_MOUSE_FIRST = "uia_no_mouse_first"
    HUMAN_MOUSE_WHEN_IDLE = "human_mouse_when_idle"


@dataclass(frozen=True)
class ScreenRegion:
    enabled: bool = True
    x: int = 100
    y: int = 100
    width: int = 1200
    height: int = 800

    @property
    def right(self) -> int:
        return self.x + self.width

    @property
    def bottom(self) -> int:
        return self.y + self.height

    def contains_point(self, px: int, py: int) -> bool:
        if not self.enabled:
            return True
        return self.x <= px <= self.right and self.y <= py <= self.bottom

    def contains_rect(self, left: int, top: int, right: int, bottom: int) -> bool:
        if not self.enabled:
            return True
        return (
            left >= self.x
            and top >= self.y
            and right <= self.right
            and bottom <= self.bottom
        )


@dataclass(frozen=True)
class Rect:
    left: int
    top: int
    right: int
    bottom: int

    @property
    def width(self) -> int:
        return max(0, self.right - self.left)

    @property
    def height(self) -> int:
        return max(0, self.bottom - self.top)

    @property
    def center(self) -> tuple[int, int]:
        return (
            self.left + self.width // 2,
            self.top + self.height // 2,
        )

    def contains_rect(self, inner: Rect) -> bool:
        return (
            inner.left >= self.left
            and inner.top >= self.top
            and inner.right <= self.right
            and inner.bottom <= self.bottom
        )


@dataclass(frozen=True)
class RateLimitConfig:
    min_cooldown_seconds: float = 3.0
    max_clicks_per_minute: int = 6
    same_dialog_cooldown_seconds: float = 15.0


@dataclass
class GuardConfig:
    allowed_folders: list[str] = field(default_factory=list)
    allowed_processes: list[str] = field(
        default_factory=lambda: [
            "devenv.exe",
            "Code.exe",
            "Cursor.exe",
            "WindowsTerminal.exe",
        ]
    )
    allowed_screen_region: ScreenRegion = field(default_factory=ScreenRegion)
    allowed_button_texts: list[str] = field(
        default_factory=lambda: ["Allow", "Allow access", "Yes", "Continue"]
    )
    blocked_keywords: list[str] = field(
        default_factory=lambda: [
            "delete",
            "format",
            "uninstall",
            "firewall",
            "administrator",
            "registry",
            "credential",
            "password",
            "payment",
            "outside",
            "system32",
            "powershell -enc",
            "rm -rf",
            "del /f",
            "regedit",
            "runas",
        ]
    )
    safe_mode: SafeMode = SafeMode.ASK_BEFORE_CLICKING
    dry_run: bool = True
    poll_interval_ms: int = 450
    rate_limit: RateLimitConfig = field(default_factory=RateLimitConfig)
    hotkey_toggle_pause: str = "Ctrl+Alt+P"
    auto_pause_on_blocked_keyword: bool = True
    allow_process_cwd_scope: bool = True
    click_strategy: ClickStrategy = ClickStrategy.UIA_NO_MOUSE_FIRST
    respect_active_mouse: bool = True
    mouse_idle_guard_ms: int = 1200
    restore_cursor_after_click: bool = True
    human_like_click: bool = True
    click_move_duration_ms: int = 140
    show_floating_hud: bool = True


@dataclass(frozen=True)
class DetectedButton:
    text: str
    rect: Rect
    automation_id: str = ""
    runtime_id: tuple[int, ...] = ()


@dataclass(frozen=True)
class DialogContext:
    hwnd: int
    process_name: str
    process_path: str
    window_title: str
    dialog_title: str
    prompt_text: str
    dialog_bounds: Rect
    candidate_buttons: tuple[DetectedButton, ...] = ()
    fingerprint: str = ""
    process_cwd: str = ""


@dataclass(frozen=True)
class RuleCheckResult:
    rule_name: str
    passed: bool
    detail: str


@dataclass(frozen=True)
class EvaluationDecision:
    outcome: DecisionOutcome
    reason: str
    target_button: Optional[DetectedButton]
    checks: tuple[RuleCheckResult, ...]
    matched_folder: Optional[str] = None
    blocked_keyword_hit: Optional[str] = None
    requires_auto_pause: bool = False


@dataclass(frozen=True)
class ActivityLogEntry:
    timestamp: str
    outcome: DecisionOutcome
    process_name: str
    window_title: str
    button_text: str
    reason: str
    dry_run: bool
    checks: tuple[RuleCheckResult, ...] = ()
