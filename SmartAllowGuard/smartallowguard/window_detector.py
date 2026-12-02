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
except ImportError:  # pragma: no cover
    psutil = None

try:
    import uiautomation as auto  # type: ignore
except ImportError:  # pragma: no cover
    auto = None


def _get_foreground_window_info() -> tuple[int, int, str, Rect]:
    """Return (hwnd, pid, window_title, window_rect) on Windows."""
    if not IS_WINDOWS:
        return 0, 0, "", Rect(0, 0, 0, 0)

    user32 = ctypes.windll.user32
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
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


def _get_process_details(pid: int) -> tuple[str, str]:
    if pid <= 0:
        return "", ""
    if psutil is not None:
        try:
            proc = psutil.Process(pid)
            return proc.name(), proc.exe()
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            return "", ""
    return "", ""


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
    """Inspects active Windows dialogs via Win32 + UI Automation (no external OCR required)."""

    def __init__(self, max_ui_nodes: int = 80) -> None:
        self.max_ui_nodes = max_ui_nodes

    def inspect_active_dialog(self, own_pid: Optional[int] = None) -> Optional[DialogContext]:
        if not IS_WINDOWS:
            return None

        hwnd, pid, window_title, window_rect = _get_foreground_window_info()
        if not hwnd or pid <= 0:
            return None

        # Never inspect SmartAllowGuard's own UI window to avoid self-triggering.
        current_pid = os.getpid() if own_pid is None else own_pid
        if pid == current_pid:
            return None

        process_name, process_path = _get_process_details(pid)
        if not process_name:
            return None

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
            )

        return self._inspect_via_uia(
            hwnd=hwnd,
            process_name=process_name,
            process_path=process_path,
            window_title=window_title,
            fallback_rect=window_rect,
        )

    def _inspect_via_uia(
        self,
        hwnd: int,
        process_name: str,
        process_path: str,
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
                    if d_rect_raw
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
                    elif ctype in ("TextControl", "EditControl", "DocumentControl") and name:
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
                )
        except Exception:
            return None

    @staticmethod
    def _find_modal_or_dialog_control(root: object) -> Optional[object]:
        try:
            for child in root.GetChildren():
                if child.ControlTypeName == "WindowControl":
                    return child
        except Exception:
            return None
        return None
