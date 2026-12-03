from __future__ import annotations

import ctypes
import hashlib
import os
import sys
from ctypes import wintypes
from typing import Optional

from .models import DetectedButton, DialogContext, Rect

IS_WINDOWS = sys.platform == "win32"

try:
    import psutil  # type: ignore
except ImportError:
    psutil = None

try:
    import uiautomation as auto  # type: ignore
except ImportError:
    auto = None


def _get_window_info(hwnd: int) -> tuple[int, int, str, Rect]:
    """Return (hwnd, pid, window_title, window_rect) for a given HWND on Windows."""
    if not IS_WINDOWS or not hwnd:
        return 0, 0, "", Rect(0, 0, 0, 0)

    user32 = ctypes.windll.user32
    if not user32.IsWindowVisible(hwnd):
        return 0, 0, "", Rect(0, 0, 0, 0)

    pid = wintypes.DWORD(0)
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))

    length = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    title = buf.value

    rect = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    bounds = Rect(rect.left, rect.top, rect.right, rect.bottom)
    return int(hwnd), int(pid.value), title, bounds


def _get_candidate_window_handles(own_pid: int) -> list[int]:
    """Return foreground window plus any visible popup/modal windows on screen."""
    if not IS_WINDOWS:
        return []

    user32 = ctypes.windll.user32
    handles: list[int] = []

    fg = int(user32.GetForegroundWindow())
    if fg:
        handles.append(fg)
        # Check if foreground window has an active owned popup dialog (GW_ENABLEDPOPUP = 6)
        popup = int(user32.GetWindow(fg, 6))
        if popup and popup not in handles:
            handles.insert(0, popup)

    # Also scan visible top-level windows in Z-order (catches floating IDE permission dialogs)
    found: list[int] = []
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def _callback(hwnd: int, _lparam: int) -> bool:
        if user32.IsWindowVisible(hwnd) and not user32.IsIconic(hwnd):
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if int(pid.value) != own_pid:
                found.append(int(hwnd))
        return len(found) < 12

    user32.EnumWindows(EnumWindowsProc(_callback), 0)
    for h in found:
        if h not in handles:
            handles.append(h)

    return handles


def _get_process_details(pid: int) -> tuple[str, str, str]:
    """Return (process_name, exe_path, cwd) safely."""
    if pid <= 0 or psutil is None:
        return "", "", ""
    try:
        proc = psutil.Process(pid)
        name = proc.name()
        exe = ""
        cwd = ""
        try:
            exe = proc.exe()
        except (psutil.AccessDenied, psutil.NoSuchProcess):
            pass
        try:
            cwd = proc.cwd()
        except (psutil.AccessDenied, psutil.NoSuchProcess):
            pass
        return name, exe, cwd
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return "", "", ""


def compute_dialog_fingerprint(
    process_name: str,
    dialog_title: str,
    prompt_text: str,
    buttons: tuple[DetectedButton, ...],
) -> str:
    h = hashlib.sha256()
    h.update(process_name.lower().encode("utf-8", errors="ignore"))
    h.update(b"|")
    h.update(dialog_title.encode("utf-8", errors="ignore"))
    h.update(b"|")
    h.update(prompt_text[:600].encode("utf-8", errors="ignore"))
    for btn in buttons:
        h.update(f"|{btn.text}@{btn.rect.left},{btn.rect.top}".encode("utf-8"))
    return h.hexdigest()[:16]


class WindowsDialogDetector:
    """Inspects active Windows dialogs and popups via Win32 + UI Automation."""

    def __init__(self, max_ui_nodes: int = 220) -> None:
        self.max_ui_nodes = max_ui_nodes

    def inspect_active_dialog(
        self,
        own_pid: Optional[int] = None,
        allowed_processes: Optional[list[str]] = None,
    ) -> Optional[DialogContext]:
        if not IS_WINDOWS:
            return None

        current_pid = os.getpid() if own_pid is None else own_pid
        allowed_set = (
            {p.strip().lower() for p in allowed_processes if p.strip()}
            if allowed_processes
            else None
        )

        for hwnd in _get_candidate_window_handles(current_pid):
            _, pid, window_title, window_rect = _get_window_info(hwnd)
            if not hwnd or pid <= 0 or pid == current_pid:
                continue
            if window_rect.width <= 0 or window_rect.height <= 0:
                continue

            process_name, process_path, process_cwd = _get_process_details(pid)
            if not process_name:
                continue

            # Skip non-allowlisted background windows during Z-order scan,
            # while always inspecting the foreground window so blocked attempts get logged!
            fg_hwnd = int(ctypes.windll.user32.GetForegroundWindow())
            if hwnd != fg_hwnd and allowed_set is not None:
                if process_name.lower() not in allowed_set:
                    continue

            if auto is None:
                return DialogContext(
                    hwnd=hwnd,
                    process_name=process_name,
                    process_path=process_path,
                    window_title=window_title,
                    dialog_title=window_title,
                    prompt_text="",
                    dialog_bounds=window_rect,
                    candidate_buttons=(),
                    fingerprint=compute_dialog_fingerprint(process_name, window_title, "", ()),
                    process_cwd=process_cwd,
                )

            ctx = self._inspect_via_uia(
                hwnd=hwnd,
                process_name=process_name,
                process_path=process_path,
                process_cwd=process_cwd,
                window_title=window_title,
                fallback_rect=window_rect,
            )
            if ctx is not None:
                return ctx

        return None

    def _inspect_via_uia(
        self,
        hwnd: int,
        process_name: str,
        process_path: str,
        process_cwd: str,
        window_title: str,
        fallback_rect: Rect,
    ) -> Optional[DialogContext]:
        try:
            with auto.UIAutomationInitializerInThread():
                root = auto.ControlFromHandle(hwnd)
                if root is None:
                    return None

                dialog_control = self._find_modal_or_dialog_control(root) or root
                d_rect_raw = dialog_control.BoundingRectangle
                dialog_bounds = (
                    Rect(
                        int(d_rect_raw.left),
                        int(d_rect_raw.top),
                        int(d_rect_raw.right),
                        int(d_rect_raw.bottom),
                    )
                    if d_rect_raw and d_rect_raw.width() > 0
                    else fallback_rect
                )
                dialog_title = dialog_control.Name or window_title

                texts: list[str] = []
                buttons: list[DetectedButton] = []
                visited = 0

                stack = [dialog_control]
                while stack and visited < self.max_ui_nodes:
                    node = stack.pop(0)
                    visited += 1
                    ctype = node.ControlTypeName
                    name = (node.Name or "").strip()

                    if ctype == "ButtonControl" and name:
                        rect_raw = node.BoundingRectangle
                        if rect_raw and rect_raw.width() > 0 and rect_raw.height() > 0:
                            buttons.append(
                                DetectedButton(
                                    text=name,
                                    rect=Rect(
                                        int(rect_raw.left),
                                        int(rect_raw.top),
                                        int(rect_raw.right),
                                        int(rect_raw.bottom),
                                    ),
                                    automation_id=str(getattr(node, "AutomationId", "") or ""),
                                )
                            )
                    elif (
                        ctype in ("TextControl", "EditControl", "DocumentControl", "PaneControl")
                        and name
                        and len(name) <= 500
                    ):
                        if name not in texts:
                            texts.append(name)

                    try:
                        children = node.GetChildren()
                        if children:
                            stack.extend(children)
                    except Exception:
                        continue

                if not buttons:
                    return None

                prompt_text = "\n".join(texts)
                btn_tuple = tuple(buttons)
                fp = compute_dialog_fingerprint(
                    process_name, dialog_title, prompt_text, btn_tuple
                )
                return DialogContext(
                    hwnd=hwnd,
                    process_name=process_name,
                    process_path=process_path,
                    window_title=window_title,
                    dialog_title=dialog_title,
                    prompt_text=prompt_text,
                    dialog_bounds=dialog_bounds,
                    candidate_buttons=btn_tuple,
                    fingerprint=fp,
                    process_cwd=process_cwd,
                )
        except Exception:
            return None

    @staticmethod
    def _find_modal_or_dialog_control(root: object) -> Optional[object]:
        try:
            for child in root.GetChildren():
                if child.ControlTypeName in ("WindowControl", "CustomControl") and (
                    getattr(child, "Name", "") or ""
                ):
                    return child
        except Exception:
            return None
        return None
