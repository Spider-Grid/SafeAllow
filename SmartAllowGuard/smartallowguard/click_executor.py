from __future__ import annotations

import ctypes
import math
import sys
import threading
import time
from ctypes import wintypes
from typing import Callable, Optional

from .models import ClickStrategy, DetectedButton, DialogContext, GuardConfig

IS_WINDOWS = sys.platform == "win32"

try:
    import uiautomation as auto  # type: ignore
except ImportError:
    auto = None

INPUT_MOUSE = 0
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_VIRTUALDESK = 0x4000

WM_HOTKEY = 0x0312
MOD_ALT = 0x0001
MOD_CONTROL = 0x0002
MOD_NOREPEAT = 0x4000

SM_XVIRTUALSCREEN = 76
SM_YVIRTUALSCREEN = 77
SM_CXVIRTUALSCREEN = 78
SM_CYVIRTUALSCREEN = 79
MONITOR_DEFAULTTONEAREST = 2


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(wintypes.ULONG)),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", wintypes.DWORD),
        ("union", _INPUT_UNION),
    ]


class LASTINPUTINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.UINT),
        ("dwTime", wintypes.DWORD),
    ]


def _send_mouse_input(dx: int, dy: int, flags: int) -> None:
    extra = wintypes.ULONG(0)
    inp = INPUT(
        type=INPUT_MOUSE,
        union=_INPUT_UNION(
            mi=MOUSEINPUT(
                dx=dx,
                dy=dy,
                mouseData=0,
                dwFlags=flags,
                time=0,
                dwExtraInfo=ctypes.pointer(extra),
            )
        ),
    )
    ctypes.windll.user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def _to_absolute_virtual_coords(px: int, py: int) -> tuple[int, int]:
    user32 = ctypes.windll.user32
    vx = user32.GetSystemMetrics(SM_XVIRTUALSCREEN)
    vy = user32.GetSystemMetrics(SM_YVIRTUALSCREEN)
    vw = max(1, user32.GetSystemMetrics(SM_CXVIRTUALSCREEN))
    vh = max(1, user32.GetSystemMetrics(SM_CYVIRTUALSCREEN))
    abs_x = int(((px - vx) * 65535) / max(1, vw - 1))
    abs_y = int(((py - vy) * 65535) / max(1, vh - 1))
    return max(0, min(65535, abs_x)), max(0, min(65535, abs_y))


def _ease_out_cubic(t: float) -> float:
    return 1.0 - math.pow(1.0 - t, 3)


def _get_user_idle_ms() -> int:
    """Return milliseconds since the user's last physical mouse/keyboard input on Windows."""
    if not IS_WINDOWS:
        return 999999
    lii = LASTINPUTINFO()
    lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
    if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(lii)):
        return 999999
    tick_now = int(ctypes.windll.kernel32.GetTickCount())
    return max(0, (tick_now - int(lii.dwTime)) & 0xFFFFFFFF)


def _is_cursor_on_different_monitor(target_x: int, target_y: int) -> tuple[bool, int, int]:
    """Return (different_monitor, cursor_x, cursor_y)."""
    user32 = ctypes.windll.user32
    pt = wintypes.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    cx, cy = int(pt.x), int(pt.y)
    cur_mon = user32.MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST)
    tgt_pt = wintypes.POINT(target_x, target_y)
    tgt_mon = user32.MonitorFromPoint(tgt_pt, MONITOR_DEFAULTTONEAREST)
    return (bool(cur_mon and tgt_mon and cur_mon != tgt_mon), cx, cy)


def _try_uia_invoke_without_mouse(context: DialogContext, button: DetectedButton) -> tuple[bool, str]:
    """Invoke the target button via Windows UI Automation InvokePattern without touching the mouse."""
    if not IS_WINDOWS or auto is None:
        return False, "UI Automation not available."

    try:
        with auto.UIAutomationInitializerInThread():
            root = auto.ControlFromHandle(context.hwnd)
            if root is None:
                return False, "Window handle no longer valid."

            target_norm = " ".join(button.text.strip().lower().split())
            stack = [root]
            visited = 0
            while stack and visited < 240:
                node = stack.pop(0)
                visited += 1
                if node.ControlTypeName == "ButtonControl":
                    name_norm = " ".join((node.Name or "").strip().lower().split())
                    if name_norm == target_norm:
                        rect = node.BoundingRectangle
                        if rect and (
                            abs(int(rect.left) - button.rect.left) <= 6
                            and abs(int(rect.top) - button.rect.top) <= 6
                        ):
                            try:
                                invoke_pattern = node.GetInvokePattern()
                                if invoke_pattern is not None:
                                    invoke_pattern.Invoke()
                                    return (
                                        True,
                                        f"Invoked '{button.text}' via UIA (zero mouse interference).",
                                    )
                            except Exception:
                                pass
                try:
                    children = node.GetChildren()
                    if children:
                        stack.extend(children)
                except Exception:
                    continue
        return False, "Button does not expose UIA InvokePattern."
    except Exception as exc:
        return False, f"UIA invoke error: {exc}"


class SafeClickExecutor:
    """Executes clicks without interfering with the user's mouse or other connected monitors."""

    def click_button(
        self,
        context: DialogContext,
        button: DetectedButton,
        config: GuardConfig,
        is_emergency_stopped: Callable[[], bool],
    ) -> tuple[bool, str]:
        if is_emergency_stopped():
            return False, "Click aborted: emergency stop is active."

        cx, cy = button.rect.center
        if config.dry_run:
            return True, f"[DRY-RUN] Verified '{button.text}' at ({cx}, {cy}) — no real click sent."

        if not IS_WINDOWS:
            return False, "Real clicks are only supported on Windows."

        user32 = ctypes.windll.user32
        if not user32.IsWindow(context.hwnd) or not user32.IsWindowVisible(context.hwnd):
            return False, "Click aborted: target dialog window is no longer visible."

        if not config.allowed_screen_region.contains_point(cx, cy):
            return False, f"Click aborted: ({cx}, {cy}) is outside allowed_screen_region."

        # 1. Prefer zero-mouse UIA InvokePattern so we NEVER yank the user's cursor or disrupt another screen.
        if config.click_strategy == ClickStrategy.UIA_NO_MOUSE_FIRST:
            invoked, invoke_msg = _try_uia_invoke_without_mouse(context, button)
            if invoked:
                return True, invoke_msg

        # 2. Mouse fallback / human-like click: protect active user mouse & multi-monitor workflow!
        diff_monitor, orig_x, orig_y = _is_cursor_on_different_monitor(cx, cy)
        idle_ms = _get_user_idle_ms()

        if config.respect_active_mouse:
            if idle_ms < config.mouse_idle_guard_ms:
                return (
                    False,
                    f"Deferred: user actively using mouse/keyboard ({idle_ms}ms ago < {config.mouse_idle_guard_ms}ms).",
                )
            if diff_monitor and idle_ms < max(2500, config.mouse_idle_guard_ms * 2):
                return (
                    False,
                    "Deferred: user cursor is active on another connected monitor.",
                )

        prev_fg = int(user32.GetForegroundWindow())

        # Bring target dialog forward only if needed for pointer hit-testing
        if prev_fg != context.hwnd:
            try:
                user32.SetForegroundWindow(context.hwnd)
                time.sleep(0.04)
            except Exception:
                pass

        if config.human_like_click and config.click_move_duration_ms > 0 and not diff_monitor:
            steps = max(8, min(20, config.click_move_duration_ms // 10))
            step_sleep = (config.click_move_duration_ms / 1000.0) / steps
            for i in range(1, steps + 1):
                if is_emergency_stopped():
                    return False, "Click aborted mid-glide: emergency stop activated."
                # Abort immediately if user physically moves mouse while gliding!
                pt_now = wintypes.POINT()
                user32.GetCursorPos(ctypes.byref(pt_now))
                if i > 1:
                    expected_prev_x = int(round(orig_x + (cx - orig_x) * _ease_out_cubic((i - 1) / steps)))
                    expected_prev_y = int(round(orig_y + (cy - orig_y) * _ease_out_cubic((i - 1) / steps)))
                    if abs(int(pt_now.x) - expected_prev_x) > 35 or abs(int(pt_now.y) - expected_prev_y) > 35:
                        return False, "Click aborted: physical mouse movement detected (user took control)."

                progress = _ease_out_cubic(i / steps)
                cur_x = int(round(orig_x + (cx - orig_x) * progress))
                cur_y = int(round(orig_y + (cy - orig_y) * progress))
                ax, ay = _to_absolute_virtual_coords(cur_x, cur_y)
                _send_mouse_input(
                    ax, ay, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
                )
                time.sleep(step_sleep)
        else:
            ax, ay = _to_absolute_virtual_coords(cx, cy)
            _send_mouse_input(
                ax, ay, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
            )

        if is_emergency_stopped():
            return False, "Click aborted: emergency stop activated."
        if not user32.IsWindowVisible(context.hwnd):
            return False, "Click aborted: target dialog closed before click."

        ax, ay = _to_absolute_virtual_coords(cx, cy)
        _send_mouse_input(
            ax, ay, MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
        )
        time.sleep(0.045)
        _send_mouse_input(
            ax, ay, MOUSEEVENTF_LEFTUP | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
        )

        # Immediately restore cursor (and prior window on other monitor) so user workflow stays undisturbed!
        if config.restore_cursor_after_click:
            rx, ry = _to_absolute_virtual_coords(orig_x, orig_y)
            _send_mouse_input(
                rx, ry, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK
            )
            if diff_monitor and prev_fg and prev_fg != context.hwnd and user32.IsWindow(prev_fg):
                try:
                    user32.SetForegroundWindow(prev_fg)
                except Exception:
                    pass

        return True, f"Clicked '{button.text}' at ({cx}, {cy}) and restored cursor."


class GlobalHotkeyListener:
    """Registers Ctrl+Alt+P on Windows using Win32 RegisterHotKey."""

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
