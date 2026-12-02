from __future__ import annotations

import ctypes
import sys
import threading
from ctypes import wintypes
from typing import Callable, Optional

from .models import DetectedButton, DialogContext, GuardConfig

IS_WINDOWS = sys.platform == "win32"

MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
WM_HOTKEY = 0x0312
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_NOREPEAT = 0x4000


class SafeClickExecutor:
    """Executes mouse clicks only after TOCTOU foreground & coordinate verification."""

    def click_button(
        self,
        context: DialogContext,
        button: DetectedButton,
        config: GuardConfig,
        is_emergency_stopped: Callable[[], bool],
    ) -> tuple[bool, str]:
        if is_emergency_stopped():
            return False, "Click aborted: emergency stop is active."

        if config.dry_run:
            cx, cy = button.rect.center
            return True, f"[DRY-RUN] Simulated click on '{button.text}' at ({cx}, {cy})."

        if not IS_WINDOWS:
            return False, "Real mouse clicks are only supported on Windows."

        user32 = ctypes.windll.user32

        # TOCTOU check: ensure the same HWND is still foreground right before clicking.
        current_hwnd = int(user32.GetForegroundWindow())
        if current_hwnd != context.hwnd:
            return (
                False,
                "Click aborted: foreground window changed between evaluation and execution.",
            )

        cx, cy = button.rect.center
        if not config.allowed_screen_region.contains_point(cx, cy):
            return False, f"Click aborted: ({cx}, {cy}) is outside allowed_screen_region."

        if not user32.SetCursorPos(cx, cy):
            return False, "Click aborted: SetCursorPos failed."

        user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        return True, f"Clicked '{button.text}' at ({cx}, {cy})."


class GlobalHotkeyListener:
    """Registers Ctrl+Alt+P on Windows using Win32 RegisterHotKey (no external hook driver)."""

    def __init__(self, on_trigger: Callable[[], None]) -> None:
        self._on_trigger = on_trigger
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._thread_id: Optional[int] = None
        self.registered = False

    def start(self) -> None:
        if not IS_WINDOWS or self._thread is not None:
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if IS_WINDOWS and self._thread_id is not None:
            try:
                ctypes.windll.user32.PostThreadMessageW(self._thread_id, 0x0012, 0, 0)
            except Exception:
                pass
        if self._thread is not None:
            self._thread.join(timeout=1.5)
            self._thread = None

    def _run_loop(self) -> None:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        self._thread_id = int(kernel32.GetCurrentThreadId())
        hotkey_id = 101
        vk_p = 0x50  # 'P'

        self.registered = bool(
            user32.RegisterHotKey(None, hotkey_id, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, vk_p)
        )
        msg = wintypes.MSG()
        try:
            while not self._stop_event.is_set():
                ret = user32.GetMessageW(ctypes.byref(msg), None, 0, 0)
                if ret <= 0:
                    break
                if msg.message == WM_HOTKEY and msg.wParam == hotkey_id:
                    self._on_trigger()
        finally:
            if self.registered:
                user32.UnregisterHotKey(None, hotkey_id)
                self.registered = False
