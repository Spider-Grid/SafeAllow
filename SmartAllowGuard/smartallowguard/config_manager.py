from __future__ import annotations

import json
import ntpath
import os
import re
from pathlib import Path
from typing import Any

from .models import ClickStrategy, GuardConfig, RateLimitConfig, SafeMode, ScreenRegion

_DRIVE_OR_ROOT_RE = re.compile(r"^([a-zA-Z]:[\\/]|\\\\|/)")
_WIN_PATH_PREFIX_RE = re.compile(r"^([a-zA-Z]:[\\/]|\\\\)")


def normalize_allowed_folder(raw_path: str) -> str:
    """Normalize and validate an allowed folder path.

    Rejects empty paths, relative paths, and any path containing '..' traversal segments.
    """
    cleaned = raw_path.strip().strip('"').strip("'")
    if not cleaned:
        raise ValueError("Folder path cannot be empty.")

    parts = re.split(r"[\\/]+", cleaned)
    if ".." in parts:
        raise ValueError(f"Path traversal '..' is not allowed: {raw_path}")

    expanded = os.path.expandvars(os.path.expanduser(cleaned))
    if not _DRIVE_OR_ROOT_RE.match(expanded) and not os.path.isabs(expanded):
        raise ValueError(f"Allowed folder must be an absolute path: {raw_path}")

    if _WIN_PATH_PREFIX_RE.match(expanded):
        return ntpath.normpath(expanded.replace("/", "\\"))

    return os.path.normpath(os.path.abspath(expanded))


def validate_config(config: GuardConfig) -> list[str]:
    errors: list[str] = []

    if config.allowed_screen_region.enabled:
        if config.allowed_screen_region.width <= 0 or config.allowed_screen_region.height <= 0:
            errors.append("allowed_screen_region width and height must be positive.")

    if config.poll_interval_ms < 150 or config.poll_interval_ms > 10000:
        errors.append("poll_interval_ms must be between 150 and 10000 ms.")

    if config.rate_limit.min_cooldown_seconds < 0.5:
        errors.append("min_cooldown_seconds must be at least 0.5 seconds.")

    if config.rate_limit.max_clicks_per_minute < 1:
        errors.append("max_clicks_per_minute must be at least 1.")

    for folder in config.allowed_folders:
        try:
            normalize_allowed_folder(folder)
        except ValueError as exc:
            errors.append(str(exc))

    return errors


def config_to_dict(config: GuardConfig) -> dict[str, Any]:
    return {
        "allowed_folders": list(config.allowed_folders),
        "allowed_processes": list(config.allowed_processes),
        "allowed_screen_region": {
            "enabled": config.allowed_screen_region.enabled,
            "x": config.allowed_screen_region.x,
            "y": config.allowed_screen_region.y,
            "width": config.allowed_screen_region.width,
            "height": config.allowed_screen_region.height,
        },
        "allowed_button_texts": list(config.allowed_button_texts),
        "blocked_keywords": list(config.blocked_keywords),
        "safe_mode": config.safe_mode.value,
        "dry_run": config.dry_run,
        "poll_interval_ms": config.poll_interval_ms,
        "rate_limit": {
            "min_cooldown_seconds": config.rate_limit.min_cooldown_seconds,
            "max_clicks_per_minute": config.rate_limit.max_clicks_per_minute,
            "same_dialog_cooldown_seconds": config.rate_limit.same_dialog_cooldown_seconds,
        },
        "hotkey_toggle_pause": config.hotkey_toggle_pause,
        "auto_pause_on_blocked_keyword": config.auto_pause_on_blocked_keyword,
        "allow_process_cwd_scope": config.allow_process_cwd_scope,
        "click_strategy": config.click_strategy.value,
        "respect_active_mouse": config.respect_active_mouse,
        "mouse_idle_guard_ms": config.mouse_idle_guard_ms,
        "restore_cursor_after_click": config.restore_cursor_after_click,
        "human_like_click": config.human_like_click,
        "click_move_duration_ms": config.click_move_duration_ms,
        "show_floating_hud": config.show_floating_hud,
    }


def config_from_dict(data: dict[str, Any]) -> GuardConfig:
    region_raw = data.get("allowed_screen_region", {})
    region = ScreenRegion(
        enabled=bool(region_raw.get("enabled", True)),
        x=int(region_raw.get("x", 100)),
        y=int(region_raw.get("y", 100)),
        width=max(1, int(region_raw.get("width", 1200))),
        height=max(1, int(region_raw.get("height", 800))),
    )

    rl_raw = data.get("rate_limit", {})
    rate_limit = RateLimitConfig(
        min_cooldown_seconds=max(0.5, float(rl_raw.get("min_cooldown_seconds", 3.0))),
        max_clicks_per_minute=max(1, int(rl_raw.get("max_clicks_per_minute", 6))),
        same_dialog_cooldown_seconds=max(
            1.0, float(rl_raw.get("same_dialog_cooldown_seconds", 15.0))
        ),
    )

    safe_mode_str = str(data.get("safe_mode", SafeMode.ASK_BEFORE_CLICKING.value))
    try:
        safe_mode = SafeMode(safe_mode_str)
    except ValueError:
        safe_mode = SafeMode.ASK_BEFORE_CLICKING

    strategy_str = str(data.get("click_strategy", ClickStrategy.UIA_NO_MOUSE_FIRST.value))
    try:
        click_strategy = ClickStrategy(strategy_str)
    except ValueError:
        click_strategy = ClickStrategy.UIA_NO_MOUSE_FIRST

    raw_folders = [str(item) for item in data.get("allowed_folders", []) if str(item).strip()]
    normalized_folders: list[str] = []
    for folder in raw_folders:
        try:
            norm = normalize_allowed_folder(folder)
            if norm not in normalized_folders:
                normalized_folders.append(norm)
        except ValueError:
            continue

    return GuardConfig(
        allowed_folders=normalized_folders,
        allowed_processes=[
            str(p).strip() for p in data.get("allowed_processes", []) if str(p).strip()
        ]
        or ["devenv.exe", "Code.exe", "Cursor.exe", "WindowsTerminal.exe"],
        allowed_screen_region=region,
        allowed_button_texts=[
            str(b).strip() for b in data.get("allowed_button_texts", []) if str(b).strip()
        ]
        or ["Allow", "Allow access", "Yes", "Continue"],
        blocked_keywords=[
            str(k).strip().lower()
            for k in data.get("blocked_keywords", [])
            if str(k).strip()
        ]
        or GuardConfig().blocked_keywords,
        safe_mode=safe_mode,
        dry_run=bool(data.get("dry_run", True)),
        poll_interval_ms=max(150, min(10000, int(data.get("poll_interval_ms", 450)))),
        rate_limit=rate_limit,
        hotkey_toggle_pause=str(data.get("hotkey_toggle_pause", "Ctrl+Alt+P")),
        auto_pause_on_blocked_keyword=bool(
            data.get("auto_pause_on_blocked_keyword", True)
        ),
        allow_process_cwd_scope=bool(data.get("allow_process_cwd_scope", True)),
        click_strategy=click_strategy,
        respect_active_mouse=bool(data.get("respect_active_mouse", True)),
        mouse_idle_guard_ms=max(200, min(10000, int(data.get("mouse_idle_guard_ms", 1200)))),
        restore_cursor_after_click=bool(data.get("restore_cursor_after_click", True)),
        human_like_click=bool(data.get("human_like_click", True)),
        click_move_duration_ms=max(
            0, min(800, int(data.get("click_move_duration_ms", 140)))
        ),
        show_floating_hud=bool(data.get("show_floating_hud", True)),
    )


class ConfigManager:
    def __init__(self, config_path: str | Path = "config.json") -> None:
        self.config_path = Path(config_path)

    def load(self) -> GuardConfig:
        if not self.config_path.exists():
            default_cfg = GuardConfig()
            self.save(default_cfg)
            return default_cfg

        with self.config_path.open("r", encoding="utf-8") as fh:
            raw = json.load(fh)
        if not isinstance(raw, dict):
            raise ValueError("config.json must contain a JSON object.")
        return config_from_dict(raw)

    def save(self, config: GuardConfig) -> None:
        self.config_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = self.config_path.with_suffix(".json.tmp")
        payload = config_to_dict(config)
        with tmp_path.open("w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2)
        os.replace(tmp_path, self.config_path)
