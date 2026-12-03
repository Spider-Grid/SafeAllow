from __future__ import annotations

import csv
import ctypes
import datetime as dt
import queue
import sys
import threading
import tkinter as tk
from ctypes import wintypes
from pathlib import Path
from tkinter import filedialog, messagebox, ttk
from typing import Callable, Optional

import customtkinter as ctk

from . import __app_name__, __sub_name__, __version__
from .click_executor import GlobalHotkeyListener, SafeClickExecutor
from .config_manager import ConfigManager, normalize_allowed_folder
from .models import (
    ActivityLogEntry,
    ClickStrategy,
    DecisionOutcome,
    DetectedButton,
    DialogContext,
    GuardConfig,
    RateLimitConfig,
    Rect,
    SafeMode,
    ScreenRegion,
)
from .policy_engine import DeterministicPolicyEngine
from .window_detector import WindowsDialogDetector, compute_dialog_fingerprint

try:
    import pystray  # type: ignore
    from PIL import Image, ImageDraw  # type: ignore
except ImportError:
    pystray = None
    Image = None
    ImageDraw = None

IS_WINDOWS = sys.platform == "win32"


def _make_click_through(hwnd: int) -> None:
    """Make an overlay window click-through and non-focus-stealing on Windows."""
    if not IS_WINDOWS or not hwnd:
        return
    try:
        GWL_EXSTYLE = -20
        WS_EX_LAYERED = 0x00080000
        WS_EX_TRANSPARENT = 0x00000020
        WS_EX_NOACTIVATE = 0x08000000
        WS_EX_TOOLWINDOW = 0x00000080
        user32 = ctypes.windll.user32
        style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
        user32.SetWindowLongW(
            hwnd,
            GWL_EXSTYLE,
            style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
        )
    except Exception:
        pass


def _enumerate_monitors(fallback_w: int, fallback_h: int) -> list[Rect]:
    """Return physical bounding rectangles for all connected monitors."""
    if not IS_WINDOWS:
        return [Rect(0, 0, fallback_w, fallback_h)]

    monitors: list[Rect] = []
    MONITORENUMPROC = ctypes.WINFUNCTYPE(
        wintypes.BOOL,
        wintypes.HMONITOR,
        wintypes.HDC,
        ctypes.POINTER(wintypes.RECT),
        wintypes.LPARAM,
    )

    def _cb(_hmon, _hdc, lprect, _lparam) -> bool:
        r = lprect.contents
        monitors.append(Rect(int(r.left), int(r.top), int(r.right), int(r.bottom)))
        return True

    try:
        ctypes.windll.user32.EnumDisplayMonitors(None, None, MONITORENUMPROC(_cb), 0)
    except Exception:
        pass
    return monitors or [Rect(0, 0, fallback_w, fallback_h)]


def _draw_2d_shield_badge(canvas: tk.Canvas, size: int = 24, accent: str = "#2563eb") -> None:
    """Draw a crisp 2D layered vector shield mark directly on a Canvas."""
    canvas.delete("all")
    s = size
    cx = s / 2.0
    outer = [
        cx, s * 0.08,
        s * 0.88, s * 0.22,
        s * 0.82, s * 0.64,
        cx, s * 0.92,
        s * 0.18, s * 0.64,
        s * 0.12, s * 0.22,
    ]
    inner = [
        cx, s * 0.17,
        s * 0.78, s * 0.28,
        s * 0.73, s * 0.60,
        cx, s * 0.82,
        s * 0.27, s * 0.60,
        s * 0.22, s * 0.28,
    ]
    canvas.create_polygon(outer, fill="#eff6ff", outline=accent, width=1.6, smooth=False)
    canvas.create_polygon(inner, fill="#ffffff", outline="#cbd5e1", width=1.0, smooth=False)
    canvas.create_line(
        s * 0.35, s * 0.51,
        s * 0.47, s * 0.63,
        s * 0.68, s * 0.38,
        fill=accent,
        width=2.2,
        capstyle=tk.ROUND,
        joinstyle=tk.ROUND,
    )


class ClickHighlightOverlay(tk.Toplevel):
    """Click-through 2D reticle indicator shown briefly where SafeAllow aims."""

    def __init__(self, master: tk.Misc, rect: Rect, color: str = "#38bdf8") -> None:
        super().__init__(master)
        pad = 8
        x = rect.left - pad
        y = rect.top - pad
        w = max(28, rect.width + pad * 2)
        h = max(28, rect.height + pad * 2)

        self.overrideredirect(True)
        self.attributes("-topmost", True)
        self.attributes("-alpha", 0.82)
        self.geometry(f"{w}x{h}+{x}+{y}")
        self.configure(bg="#010101")
        try:
            self.attributes("-transparentcolor", "#010101")
        except tk.TclError:
            pass

        canvas = tk.Canvas(self, width=w, height=h, bg="#010101", highlightthickness=0)
        canvas.pack(fill=tk.BOTH, expand=True)
        canvas.create_rectangle(2, 2, w - 2, h - 2, outline=color, width=2)
        corner = 8
        for cx0, cy0, dx, dy in (
            (2, 2, 1, 1),
            (w - 2, 2, -1, 1),
            (2, h - 2, 1, -1),
            (w - 2, h - 2, -1, -1),
        ):
            canvas.create_line(cx0, cy0, cx0 + dx * corner, cy0, fill="#ffffff", width=2)
            canvas.create_line(cx0, cy0, cx0, cy0 + dy * corner, fill="#ffffff", width=2)

        self.update_idletasks()
        _make_click_through(self.winfo_id())
        self.after(520, self.destroy)


class ScreenRegionPicker(tk.Toplevel):
    """Multi-monitor virtual desktop drag-selector for allowed_screen_region."""

    def __init__(self, master: tk.Misc, on_selected: Callable[[int, int, int, int], None]) -> None:
        super().__init__(master)
        self.on_selected = on_selected
        self.start_x = 0
        self.start_y = 0
        self.rect_id: Optional[int] = None
        self.label_id: Optional[int] = None

        if IS_WINDOWS:
            user32 = ctypes.windll.user32
            self.vx = int(user32.GetSystemMetrics(76))
            self.vy = int(user32.GetSystemMetrics(77))
            self.vw = max(800, int(user32.GetSystemMetrics(78)))
            self.vh = max(600, int(user32.GetSystemMetrics(79)))
        else:
            self.vx, self.vy = 0, 0
            self.vw = self.winfo_screenwidth()
            self.vh = self.winfo_screenheight()

        self.overrideredirect(True)
        self.attributes("-topmost", True)
        self.attributes("-alpha", 0.34)
        self.geometry(f"{self.vw}x{self.vh}+{self.vx}+{self.vy}")
        self.configure(bg="#0b1120", cursor="crosshair")

        self.canvas = tk.Canvas(self, bg="#0b1120", highlightthickness=0)
        self.canvas.pack(fill=tk.BOTH, expand=True)
        self.canvas.create_text(
            self.winfo_screenwidth() // 2,
            54,
            text="Drag across any monitor to define allowed_screen_region  |  ESC to cancel",
            fill="#f8fafc",
            font=("Segoe UI", 14, "bold"),
        )

        self.canvas.bind("<ButtonPress-1>", self._on_press)
        self.canvas.bind("<B1-Motion>", self._on_drag)
        self.canvas.bind("<ButtonRelease-1>", self._on_release)
        self.bind("<Escape>", lambda _e: self.destroy())
        self.focus_force()

    def _on_press(self, event: tk.Event) -> None:
        self.start_x = event.x_root
        self.start_y = event.y_root
        if self.rect_id is not None:
            self.canvas.delete(self.rect_id)
        if self.label_id is not None:
            self.canvas.delete(self.label_id)
        self.rect_id = self.canvas.create_rectangle(
            event.x, event.y, event.x, event.y, outline="#38bdf8", width=3, fill="#0284c7"
        )
        self.label_id = self.canvas.create_text(
            event.x + 8, event.y - 14, text="", fill="#e0f2fe", font=("Consolas", 11, "bold"), anchor="w"
        )

    def _on_drag(self, event: tk.Event) -> None:
        if self.rect_id is not None:
            self.canvas.coords(
                self.rect_id,
                self.start_x - self.vx,
                self.start_y - self.vy,
                event.x_root - self.vx,
                event.y_root - self.vy,
            )
            w = abs(event.x_root - self.start_x)
            h = abs(event.y_root - self.start_y)
            if self.label_id is not None:
                self.canvas.coords(
                    self.label_id,
                    min(self.start_x, event.x_root) - self.vx + 6,
                    min(self.start_y, event.y_root) - self.vy - 14,
                )
                self.canvas.itemconfigure(self.label_id, text=f"{w} x {h} px")

    def _on_release(self, event: tk.Event) -> None:
        x1 = min(self.start_x, event.x_root)
        y1 = min(self.start_y, event.y_root)
        x2 = max(self.start_x, event.x_root)
        y2 = max(self.start_y, event.y_root)
        width = max(80, x2 - x1)
        height = max(80, y2 - y1)
        self.destroy()
        self.on_selected(x1, y1, width, height)


class FloatingHudWindow(ctk.CTkToplevel):
    """Always-on-top compact 2D floating HUD bar over any application."""

    def __init__(
        self,
        master: ctk.CTk,
        on_toggle_guard: Callable[[], None],
        on_emergency_stop: Callable[[], None],
        on_open_settings: Callable[[], None],
    ) -> None:
        super().__init__(master)
        self._on_toggle_guard = on_toggle_guard
        self._on_emergency_stop = on_emergency_stop
        self._on_open_settings = on_open_settings
        self._drag_offset_x = 0
        self._drag_offset_y = 0

        self.overrideredirect(True)
        self.attributes("-topmost", True)
        try:
            self.attributes("-alpha", 0.96)
        except tk.TclError:
            pass

        sw = self.winfo_screenwidth()
        w, h = 490, 96
        x = max(16, sw - w - 24)
        y = 20
        self.geometry(f"{w}x{h}+{x}+{y}")
        self.configure(fg_color="#ffffff")

        outer = ctk.CTkFrame(
            self,
            fg_color="#ffffff",
            border_width=1,
            border_color="#cbd5e1",
            corner_radius=12,
        )
        outer.pack(fill=tk.BOTH, expand=True, padx=1, pady=1)

        top_row = ctk.CTkFrame(outer, fg_color="transparent")
        top_row.pack(fill=tk.X, padx=12, pady=(10, 4))

        self.shield_canvas = tk.Canvas(
            top_row, width=22, height=22, bg="#ffffff", highlightthickness=0
        )
        self.shield_canvas.pack(side=tk.LEFT, padx=(0, 8))
        _draw_2d_shield_badge(self.shield_canvas, size=22, accent="#d97706")

        hud_title_col = ctk.CTkFrame(top_row, fg_color="transparent")
        hud_title_col.pack(side=tk.LEFT)

        self.drag_lbl = ctk.CTkLabel(
            hud_title_col,
            text="SafeAllow",
            font=ctk.CTkFont(family="Segoe UI", size=13, weight="bold"),
            text_color="#0f172a",
            cursor="fleur",
        )
        self.drag_lbl.pack(anchor="w")

        self.sub_drag_lbl = ctk.CTkLabel(
            hud_title_col,
            text="SmartAllowGuard",
            font=ctk.CTkFont(family="Segoe UI", size=9),
            text_color="#64748b",
            cursor="fleur",
        )
        self.sub_drag_lbl.pack(anchor="w")

        self.status_lbl = ctk.CTkLabel(
            top_row,
            text="PAUSED · DRY-RUN",
            font=ctk.CTkFont(family="Consolas", size=11, weight="bold"),
            text_color="#d97706",
        )
        self.status_lbl.pack(side=tk.LEFT, padx=(10, 0))

        btn_row = ctk.CTkFrame(top_row, fg_color="transparent")
        btn_row.pack(side=tk.RIGHT)

        self.btn_toggle = ctk.CTkButton(
            btn_row,
            text="Start",
            width=64,
            height=28,
            corner_radius=6,
            fg_color="#f1f5f9",
            border_width=1,
            border_color="#cbd5e1",
            text_color="#0f172a",
            hover_color="#e2e8f0",
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._on_toggle_guard,
        )
        self.btn_toggle.pack(side=tk.LEFT, padx=(0, 4))

        self.btn_stop = ctk.CTkButton(
            btn_row,
            text="Stop",
            width=54,
            height=28,
            corner_radius=6,
            fg_color="#dc2626",
            hover_color="#b91c1c",
            text_color="#ffffff",
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._on_emergency_stop,
        )
        self.btn_stop.pack(side=tk.LEFT, padx=(0, 4))

        self.btn_settings = ctk.CTkButton(
            btn_row,
            text="Settings",
            width=74,
            height=28,
            corner_radius=6,
            fg_color="#2563eb",
            hover_color="#1d4ed8",
            text_color="#ffffff",
            font=ctk.CTkFont(size=11, weight="bold"),
            command=self._on_open_settings,
        )
        self.btn_settings.pack(side=tk.LEFT)

        footer_bar = ctk.CTkFrame(outer, fg_color="#f1f5f9", corner_radius=6)
        footer_bar.pack(fill=tk.X, padx=12, pady=(2, 8))

        self.last_event_lbl = ctk.CTkLabel(
            footer_bar,
            text="Ready · Click Settings anytime · Non-intrusive mouse guard",
            font=ctk.CTkFont(family="Consolas", size=10),
            text_color="#475569",
            anchor="w",
        )
        self.last_event_lbl.pack(fill=tk.X, padx=8, pady=3)

        for widget in (
            outer,
            top_row,
            self.shield_canvas,
            hud_title_col,
            self.drag_lbl,
            self.sub_drag_lbl,
            self.status_lbl,
            footer_bar,
            self.last_event_lbl,
        ):
            widget.bind("<ButtonPress-1>", self._start_drag)
            widget.bind("<B1-Motion>", self._on_drag)

        self._keep_on_top()

    def _start_drag(self, event: tk.Event) -> None:
        self._drag_offset_x = event.x_root - self.winfo_x()
        self._drag_offset_y = event.y_root - self.winfo_y()

    def _on_drag(self, event: tk.Event) -> None:
        nx = event.x_root - self._drag_offset_x
        ny = event.y_root - self._drag_offset_y
        self.geometry(f"+{nx}+{ny}")

    def _keep_on_top(self) -> None:
        if self.winfo_exists():
            try:
                self.attributes("-topmost", True)
            except tk.TclError:
                pass
            self.after(2000, self._keep_on_top)

    def update_state(self, is_running: bool, emergency_stopped: bool, dry_run: bool) -> None:
        mode = "DRY-RUN" if dry_run else "LIVE"
        if emergency_stopped:
            self.status_lbl.configure(text=f"STOPPED · {mode}", text_color="#dc2626")
            self.btn_toggle.configure(text="Resume")
            _draw_2d_shield_badge(self.shield_canvas, size=22, accent="#dc2626")
        elif is_running:
            self.status_lbl.configure(text=f"ACTIVE · {mode}", text_color="#16a34a")
            self.btn_toggle.configure(text="Pause")
            _draw_2d_shield_badge(self.shield_canvas, size=22, accent="#16a34a")
        else:
            self.status_lbl.configure(text=f"PAUSED · {mode}", text_color="#d97706")
            self.btn_toggle.configure(text="Start")
            _draw_2d_shield_badge(self.shield_canvas, size=22, accent="#d97706")

    def set_last_event(self, text: str) -> None:
        trimmed = text if len(text) <= 66 else text[:63] + "..."
        self.last_event_lbl.configure(text=trimmed)


class SmartAllowGuardApp:
    def __init__(self, root: ctk.CTk, config_path: str | Path = "config.json") -> None:
        self.root = root
        self.root.title(f"{__app_name__} v{__version__} · {__sub_name__} — Precision Desktop Permission Guard")
        self.root.geometry("1260x820")
        self.root.minsize(1040, 700)

        self.config_manager = ConfigManager(config_path)
        self.config: GuardConfig = self.config_manager.load()
        self.policy_engine = DeterministicPolicyEngine()
        self.detector = WindowsDialogDetector()
        self.executor = SafeClickExecutor()

        self.is_running = False
        self.emergency_stopped = False
        self.pending_prompt_open = False
        self._last_seen_fingerprint = ""
        self._stop_worker = threading.Event()
        self._ui_queue: queue.Queue[tuple] = queue.Queue()
        self.log_entries: list[ActivityLogEntry] = []
        self._tree_id_to_entry: dict[str, ActivityLogEntry] = {}
        self._tray_icon = None

        self.hotkey_listener = GlobalHotkeyListener(on_trigger=self._on_global_hotkey)
        self.hotkey_listener.start()

        self._build_ui()
        self.hud = FloatingHudWindow(
            self.root,
            on_toggle_guard=self.toggle_guard,
            on_emergency_stop=self.emergency_stop,
            on_open_settings=self.show_settings_window,
        )
        self._load_config_into_ui()
        self._start_tray_icon()

        self.root.bind("<Escape>", lambda _e: self.emergency_stop())
        self.root.protocol("WM_DELETE_WINDOW", self._on_window_close_button)

        self._worker_thread = threading.Thread(target=self._monitor_loop, daemon=True)
        self._worker_thread.start()
        self.root.after(100, self._drain_ui_queue)
        self.root.after(400, self._refresh_2d_minimap)

    def _build_ui(self) -> None:
        self.root.grid_columnconfigure(1, weight=1)
        self.root.grid_rowconfigure(0, weight=1)

        # Left Sidebar — Clean Light Windows 2D Control Panel
        sidebar = ctk.CTkFrame(
            self.root, width=262, corner_radius=0, fg_color="#ffffff", border_width=1, border_color="#e2e8f0"
        )
        sidebar.grid(row=0, column=0, sticky="nsew")
        sidebar.grid_propagate(False)

        brand_row = ctk.CTkFrame(sidebar, fg_color="transparent")
        brand_row.pack(fill=tk.X, padx=18, pady=(20, 4))
        self.sidebar_shield = tk.Canvas(
            brand_row, width=28, height=28, bg="#ffffff", highlightthickness=0
        )
        self.sidebar_shield.pack(side=tk.LEFT, padx=(0, 10))
        _draw_2d_shield_badge(self.sidebar_shield, size=28, accent="#2563eb")

        brand_text_col = ctk.CTkFrame(brand_row, fg_color="transparent")
        brand_text_col.pack(side=tk.LEFT)
        ctk.CTkLabel(
            brand_text_col,
            text="SafeAllow",
            font=ctk.CTkFont(family="Segoe UI", size=18, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w")
        ctk.CTkLabel(
            brand_text_col,
            text="SmartAllowGuard",
            font=ctk.CTkFont(family="Segoe UI", size=10),
            text_color="#64748b",
        ).pack(anchor="w")

        self.status_var = tk.StringVar(value="PAUSED · DRY-RUN")
        self.status_label = ctk.CTkLabel(
            sidebar,
            textvariable=self.status_var,
            font=ctk.CTkFont(family="Consolas", size=11, weight="bold"),
            text_color="#d97706",
        )
        self.status_label.pack(anchor="w", padx=20, pady=(2, 16))

        self.nav_buttons: dict[str, ctk.CTkButton] = {}
        for key, label in [
            ("log", "Live Activity & Inspector"),
            ("folders", "Allowed Folders"),
            ("rules", "Apps & Blocked Rules"),
            ("mouse", "2D Region & Mouse Safety"),
        ]:
            btn = ctk.CTkButton(
                sidebar,
                text=label,
                anchor="w",
                height=38,
                corner_radius=8,
                fg_color="transparent",
                hover_color="#f1f5f9",
                text_color="#475569",
                font=ctk.CTkFont(size=13, weight="bold"),
                command=lambda k=key: self._switch_page(k),
            )
            btn.pack(fill=tk.X, padx=14, pady=3)
            self.nav_buttons[key] = btn

        ctk.CTkFrame(sidebar, height=1, fg_color="#e2e8f0").pack(fill=tk.X, padx=16, pady=14)

        self.btn_toggle = ctk.CTkButton(
            sidebar,
            text="Start Guard",
            height=40,
            corner_radius=8,
            fg_color="#2563eb",
            hover_color="#1d4ed8",
            text_color="#ffffff",
            font=ctk.CTkFont(size=13, weight="bold"),
            command=self.toggle_guard,
        )
        self.btn_toggle.pack(fill=tk.X, padx=16, pady=(0, 8))

        self.btn_stop = ctk.CTkButton(
            sidebar,
            text="EMERGENCY STOP (Ctrl+Alt+P)",
            height=38,
            corner_radius=8,
            fg_color="#dc2626",
            hover_color="#b91c1c",
            text_color="#ffffff",
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.emergency_stop,
        )
        self.btn_stop.pack(fill=tk.X, padx=16, pady=(0, 8))

        ctk.CTkButton(
            sidebar,
            text="Simulate Prompt",
            height=34,
            corner_radius=8,
            fg_color="#f8fafc",
            border_width=1,
            border_color="#cbd5e1",
            text_color="#0f172a",
            hover_color="#e2e8f0",
            command=self.open_simulator_dialog,
        ).pack(fill=tk.X, padx=16, pady=(0, 8))

        ctk.CTkButton(
            sidebar,
            text="Save Config",
            height=34,
            corner_radius=8,
            fg_color="#f8fafc",
            border_width=1,
            border_color="#cbd5e1",
            text_color="#0f172a",
            hover_color="#e2e8f0",
            command=self.save_config_from_ui,
        ).pack(fill=tk.X, padx=16, pady=(0, 14))

        self.safe_mode_var = tk.StringVar(value=self.config.safe_mode.value)
        ctk.CTkLabel(
            sidebar,
            text="Safe Mode",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#475569",
        ).pack(anchor="w", padx=18, pady=(4, 4))

        ctk.CTkRadioButton(
            sidebar,
            text="Ask Before Clicking",
            value=SafeMode.ASK_BEFORE_CLICKING.value,
            variable=self.safe_mode_var,
            text_color="#0f172a",
            command=self._on_mode_changed,
        ).pack(anchor="w", padx=18, pady=3)

        ctk.CTkRadioButton(
            sidebar,
            text="Auto-Allow Matching",
            value=SafeMode.AUTO_ALLOW_MATCHING.value,
            variable=self.safe_mode_var,
            text_color="#0f172a",
            command=self._on_mode_changed,
        ).pack(anchor="w", padx=18, pady=3)

        self.dry_run_var = tk.BooleanVar(value=self.config.dry_run)
        ctk.CTkCheckBox(
            sidebar,
            text="Dry-Run (Simulate only)",
            variable=self.dry_run_var,
            text_color="#0f172a",
            command=self._on_mode_changed,
        ).pack(anchor="w", padx=18, pady=(10, 4))

        self.show_hud_var = tk.BooleanVar(value=self.config.show_floating_hud)
        ctk.CTkCheckBox(
            sidebar,
            text="Floating On-Screen HUD",
            variable=self.show_hud_var,
            text_color="#0f172a",
            command=self._on_toggle_hud_visibility,
        ).pack(anchor="w", padx=18, pady=(4, 12))

        ctk.CTkButton(
            sidebar,
            text="Quit Completely",
            height=30,
            corner_radius=6,
            fg_color="transparent",
            border_width=1,
            border_color="#cbd5e1",
            hover_color="#f1f5f9",
            text_color="#475569",
            command=self.quit_app,
        ).pack(side=tk.BOTTOM, fill=tk.X, padx=16, pady=16)

        # Right Content Area — Crisp Daylight 2D Workspace
        self.content_area = ctk.CTkFrame(self.root, corner_radius=0, fg_color="#f4f7fb")
        self.content_area.grid(row=0, column=1, sticky="nsew")
        self.content_area.grid_rowconfigure(0, weight=1)
        self.content_area.grid_columnconfigure(0, weight=1)

        self.pages: dict[str, ctk.CTkFrame] = {}
        self._build_log_page()
        self._build_folders_page()
        self._build_rules_page()
        self._build_mouse_page()
        self._switch_page("log")

    def _switch_page(self, page_key: str) -> None:
        for key, frame in self.pages.items():
            if key == page_key:
                frame.grid(row=0, column=0, sticky="nsew", padx=22, pady=22)
            else:
                frame.grid_forget()
        for key, btn in self.nav_buttons.items():
            if key == page_key:
                btn.configure(fg_color="#eff6ff", text_color="#1d4ed8")
            else:
                btn.configure(fg_color="transparent", text_color="#475569")

    def _build_log_page(self) -> None:
        page = ctk.CTkFrame(self.content_area, fg_color="transparent")
        self.pages["log"] = page

        header = ctk.CTkFrame(page, fg_color="transparent")
        header.pack(fill=tk.X, pady=(0, 12))

        title_col = ctk.CTkFrame(header, fg_color="transparent")
        title_col.pack(side=tk.LEFT)
        ctk.CTkLabel(
            title_col,
            text="Live Activity & 5-Stage Rule Inspector",
            font=ctk.CTkFont(size=20, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w")
        self.stats_lbl = ctk.CTkLabel(
            title_col,
            text="0 inspected  ·  0 allowed  ·  0 blocked",
            font=ctk.CTkFont(family="Consolas", size=11),
            text_color="#64748b",
        )
        self.stats_lbl.pack(anchor="w")

        ctk.CTkButton(
            header,
            text="Export CSV",
            width=104,
            height=34,
            fg_color="#2563eb",
            hover_color="#1d4ed8",
            text_color="#ffffff",
            font=ctk.CTkFont(size=12, weight="bold"),
            command=self.export_log_csv,
        ).pack(side=tk.RIGHT, padx=(6, 0))
        ctk.CTkButton(
            header,
            text="Clear",
            width=80,
            height=34,
            fg_color="#ffffff",
            border_width=1,
            border_color="#cbd5e1",
            text_color="#0f172a",
            hover_color="#f1f5f9",
            command=self.clear_log,
        ).pack(side=tk.RIGHT)

        # 2D Visual 5-Stage Pipeline Strip
        self.pipeline_canvas = tk.Canvas(
            page, height=58, bg="#ffffff", highlightthickness=1, highlightbackground="#cbd5e1"
        )
        self.pipeline_canvas.pack(fill=tk.X, pady=(0, 12))
        self.pipeline_canvas.bind("<Configure>", lambda _e: self._draw_pipeline_strip([]))

        table_card = ctk.CTkFrame(
            page, fg_color="#ffffff", border_width=1, border_color="#cbd5e1", corner_radius=10
        )
        table_card.pack(fill=tk.BOTH, expand=True, pady=(0, 12))

        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure(
            "Guard.Treeview",
            background="#ffffff",
            foreground="#0f172a",
            fieldbackground="#ffffff",
            bordercolor="#e2e8f0",
            rowheight=32,
            font=("Segoe UI", 10),
        )
        style.map(
            "Guard.Treeview",
            background=[("selected", "#eff6ff")],
            foreground=[("selected", "#1d4ed8")],
        )
        style.configure(
            "Guard.Treeview.Heading",
            background="#f8fafc",
            foreground="#475569",
            relief="flat",
            font=("Segoe UI", 10, "bold"),
        )

        columns = ("time", "outcome", "process", "button", "reason")
        self.log_tree = ttk.Treeview(
            table_card, columns=columns, show="headings", style="Guard.Treeview"
        )
        self.log_tree.heading("time", text="Time")
        self.log_tree.heading("outcome", text="Decision")
        self.log_tree.heading("process", text="App")
        self.log_tree.heading("button", text="Button")
        self.log_tree.heading("reason", text="Evaluation Reason")

        self.log_tree.column("time", width=80, stretch=False)
        self.log_tree.column("outcome", width=116, stretch=False)
        self.log_tree.column("process", width=130, stretch=False)
        self.log_tree.column("button", width=96, stretch=False)
        self.log_tree.column("reason", width=460, stretch=True)

        self.log_tree.tag_configure("ALLOWED", foreground="#15803d")
        self.log_tree.tag_configure("DRY_RUN_MATCH", foreground="#1d4ed8")
        self.log_tree.tag_configure("ASK_USER", foreground="#b45309")
        self.log_tree.tag_configure("BLOCKED", foreground="#dc2626")
        self.log_tree.bind("<<TreeviewSelect>>", self._on_select_log_row)

        scroll_y = ttk.Scrollbar(table_card, orient=tk.VERTICAL, command=self.log_tree.yview)
        self.log_tree.configure(yscrollcommand=scroll_y.set)
        self.log_tree.pack(side=tk.LEFT, fill=tk.BOTH, expand=True, padx=8, pady=8)
        scroll_y.pack(side=tk.RIGHT, fill=tk.Y, pady=8, padx=(0, 6))

        # Bottom 5-Stage Rule Breakdown Card
        inspector_card = ctk.CTkFrame(
            page, fg_color="#ffffff", border_width=1, border_color="#cbd5e1", corner_radius=10
        )
        inspector_card.pack(fill=tk.X)
        ctk.CTkLabel(
            inspector_card,
            text="Selected Event — Deterministic Check Breakdown",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w", padx=14, pady=(10, 4))
        self.inspector_box = ctk.CTkTextbox(
            inspector_card,
            height=110,
            font=ctk.CTkFont(family="Consolas", size=11),
            fg_color="#f8fafc",
            text_color="#0f172a",
            border_width=1,
            border_color="#cbd5e1",
            corner_radius=6,
        )
        self.inspector_box.pack(fill=tk.X, padx=14, pady=(0, 12))
        self.inspector_box.insert("1.0", "Select any log entry or run Simulate Prompt to inspect all 5 checks.")
        self.inspector_box.configure(state="disabled")

    def _draw_pipeline_strip(self, checks) -> None:
        if not hasattr(self, "pipeline_canvas") or not self.pipeline_canvas.winfo_exists():
            return
        c = self.pipeline_canvas
        cw = max(560, c.winfo_width())
        ch = max(54, c.winfo_height())
        c.delete("all")
        labels = ["1. Process", "2. Folder Scope", "3. Region Bounds", "4. Keyword Filter", "5. Rate Limit"]
        gap = 12
        pad_x = 12
        node_w = (cw - pad_x * 2 - gap * 4) / 5.0
        y1, y2 = 10, ch - 10
        for idx, lbl in enumerate(labels):
            x1 = pad_x + idx * (node_w + gap)
            x2 = x1 + node_w
            chk = checks[idx] if idx < len(checks) else None
            if chk is None:
                fill, outline, txt = "#f8fafc", "#cbd5e1", "#475569"
            elif chk.passed:
                fill, outline, txt = "#ecfdf5", "#16a34a", "#166534"
            else:
                fill, outline, txt = "#fef2f2", "#dc2626", "#991b1b"
            c.create_rectangle(x1, y1, x2, y2, fill=fill, outline=outline, width=1.5)
            c.create_text(
                (x1 + x2) / 2.0,
                (y1 + y2) / 2.0,
                text=lbl,
                fill=txt,
                font=("Segoe UI", 9, "bold"),
            )
            if idx < 4:
                c.create_line(x2, (y1 + y2) / 2.0, x2 + gap, (y1 + y2) / 2.0, fill="#cbd5e1", width=2)

    def _build_folders_page(self) -> None:
        page = ctk.CTkFrame(self.content_area, fg_color="transparent")
        self.pages["folders"] = page

        ctk.CTkLabel(
            page,
            text="Allowed Working Folders",
            font=ctk.CTkFont(size=20, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w")
        ctk.CTkLabel(
            page,
            text="Prompts outside these normalized folders or containing '..' path traversal are always blocked.",
            font=ctk.CTkFont(size=12),
            text_color="#64748b",
        ).pack(anchor="w", pady=(2, 12))

        card = ctk.CTkFrame(
            page, fg_color="#ffffff", border_width=1, border_color="#cbd5e1", corner_radius=10
        )
        card.pack(fill=tk.BOTH, expand=True)

        add_row = ctk.CTkFrame(card, fg_color="transparent")
        add_row.pack(fill=tk.X, padx=16, pady=(16, 10))

        self.folder_entry_var = tk.StringVar()
        ctk.CTkEntry(
            add_row,
            textvariable=self.folder_entry_var,
            placeholder_text=r"C:\Projects\MyApp",
            height=36,
            fg_color="#f8fafc",
            border_color="#cbd5e1",
            text_color="#0f172a",
        ).pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 8))

        ctk.CTkButton(
            add_row,
            text="Add Folder",
            width=110,
            height=36,
            fg_color="#2563eb",
            hover_color="#1d4ed8",
            text_color="#ffffff",
            command=self._add_folder_from_entry,
        ).pack(side=tk.LEFT, padx=(0, 6))
        ctk.CTkButton(
            add_row,
            text="Browse...",
            width=100,
            height=36,
            fg_color="#f1f5f9",
            border_width=1,
            border_color="#cbd5e1",
            text_color="#0f172a",
            hover_color="#e2e8f0",
            command=self._browse_folder,
        ).pack(side=tk.LEFT)

        self.folders_listbox = tk.Listbox(
            card,
            font=("Consolas", 11),
            bg="#f8fafc",
            fg="#0f172a",
            selectbackground="#dbeafe",
            selectforeground="#1d4ed8",
            bd=1,
            relief=tk.SOLID,
            highlightthickness=1,
            highlightbackground="#cbd5e1",
        )
        self.folders_listbox.pack(fill=tk.BOTH, expand=True, padx=16, pady=(0, 10))

        bottom = ctk.CTkFrame(card, fg_color="transparent")
        bottom.pack(fill=tk.X, padx=16, pady=(0, 16))

        self.allow_cwd_var = tk.BooleanVar(value=self.config.allow_process_cwd_scope)
        ctk.CTkCheckBox(
            bottom,
            text="Allow verified process working directory (CWD) when dialog text omits full path",
            variable=self.allow_cwd_var,
            text_color="#0f172a",
            command=self.save_config_from_ui,
        ).pack(side=tk.LEFT)

        ctk.CTkButton(
            bottom,
            text="Remove Selected",
            fg_color="#fef2f2",
            border_width=1,
            border_color="#fecaca",
            text_color="#dc2626",
            hover_color="#fee2e2",
            command=self._remove_selected_folder,
        ).pack(side=tk.RIGHT)

    def _build_rules_page(self) -> None:
        page = ctk.CTkFrame(self.content_area, fg_color="transparent")
        self.pages["rules"] = page

        ctk.CTkLabel(
            page,
            text="Allowed Apps, Buttons & Blocked Keywords",
            font=ctk.CTkFont(size=20, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w", pady=(0, 12))

        card = ctk.CTkFrame(
            page, fg_color="#ffffff", border_width=1, border_color="#cbd5e1", corner_radius=10
        )
        card.pack(fill=tk.BOTH, expand=True)

        inner = ctk.CTkFrame(card, fg_color="transparent")
        inner.pack(fill=tk.BOTH, expand=True, padx=16, pady=16)

        ctk.CTkLabel(
            inner, text="Allowed Processes (one .exe per line):", text_color="#334155"
        ).pack(anchor="w")
        self.processes_text = ctk.CTkTextbox(
            inner, height=95, font=ctk.CTkFont(family="Consolas", size=12), fg_color="#f8fafc", text_color="#0f172a", border_width=1, border_color="#cbd5e1"
        )
        self.processes_text.pack(fill=tk.X, pady=(4, 12))

        ctk.CTkLabel(
            inner, text="Allowed Button Texts (one per line):", text_color="#334155"
        ).pack(anchor="w")
        self.buttons_text = ctk.CTkTextbox(
            inner, height=85, font=ctk.CTkFont(family="Consolas", size=12), fg_color="#f8fafc", text_color="#0f172a", border_width=1, border_color="#cbd5e1"
        )
        self.buttons_text.pack(fill=tk.X, pady=(4, 12))

        ctk.CTkLabel(
            inner,
            text="Blocked Keywords (immediately blocks & pauses guard, one per line):",
            text_color="#334155",
        ).pack(anchor="w")
        self.keywords_text = ctk.CTkTextbox(
            inner, height=180, font=ctk.CTkFont(family="Consolas", size=12), fg_color="#f8fafc", text_color="#0f172a", border_width=1, border_color="#cbd5e1"
        )
        self.keywords_text.pack(fill=tk.BOTH, expand=True, pady=(4, 0))

    def _build_mouse_page(self) -> None:
        page = ctk.CTkFrame(self.content_area, fg_color="transparent")
        self.pages["mouse"] = page

        ctk.CTkLabel(
            page,
            text="2D Multi-Monitor Screen Region & Mouse Safety",
            font=ctk.CTkFont(size=20, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w", pady=(0, 12))

        card = ctk.CTkFrame(
            page, fg_color="#ffffff", border_width=1, border_color="#cbd5e1", corner_radius=10
        )
        card.pack(fill=tk.BOTH, expand=True)

        inner = ctk.CTkFrame(card, fg_color="transparent")
        inner.pack(fill=tk.BOTH, expand=True, padx=20, pady=16)

        ctk.CTkLabel(
            inner,
            text="Live 2D Monitor Topology & Allowed Region Map",
            font=ctk.CTkFont(size=13, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w", pady=(0, 6))

        self.minimap_canvas = tk.Canvas(
            inner, height=150, bg="#eaf0f8", highlightthickness=1, highlightbackground="#cbd5e1"
        )
        self.minimap_canvas.pack(fill=tk.X, pady=(0, 12))

        self.region_enabled_var = tk.BooleanVar(value=True)
        ctk.CTkCheckBox(
            inner,
            text="Enforce strict Allowed Screen Region (never click outside bounding box)",
            variable=self.region_enabled_var,
            text_color="#0f172a",
            command=self._refresh_2d_minimap,
        ).pack(anchor="w", pady=(0, 8))

        reg_row = ctk.CTkFrame(inner, fg_color="transparent")
        reg_row.pack(fill=tk.X, pady=(0, 12))
        self.reg_x_var = tk.StringVar()
        self.reg_y_var = tk.StringVar()
        self.reg_w_var = tk.StringVar()
        self.reg_h_var = tk.StringVar()

        for label, var in [
            ("X:", self.reg_x_var),
            ("Y:", self.reg_y_var),
            ("Width:", self.reg_w_var),
            ("Height:", self.reg_h_var),
        ]:
            ctk.CTkLabel(reg_row, text=label, text_color="#475569").pack(side=tk.LEFT, padx=(0, 4))
            ctk.CTkEntry(
                reg_row, textvariable=var, width=80, fg_color="#f8fafc", border_color="#cbd5e1", text_color="#0f172a"
            ).pack(side=tk.LEFT, padx=(0, 12))

        ctk.CTkButton(
            reg_row,
            text="Pick Screen Region Across Monitors...",
            height=32,
            fg_color="#2563eb",
            hover_color="#1d4ed8",
            text_color="#ffffff",
            command=self._launch_region_picker,
        ).pack(side=tk.LEFT)

        ctk.CTkFrame(inner, height=1, fg_color="#e2e8f0").pack(fill=tk.X, pady=10)

        ctk.CTkLabel(
            inner,
            text="Non-Intrusive Multi-Screen Mouse Protection",
            font=ctk.CTkFont(size=13, weight="bold"),
            text_color="#0f172a",
        ).pack(anchor="w", pady=(0, 6))

        self.click_strategy_var = tk.StringVar(value=self.config.click_strategy.value)
        ctk.CTkRadioButton(
            inner,
            text="UIA Zero-Mouse First (clicks button silently without touching your cursor; falls back only when idle)",
            value=ClickStrategy.UIA_NO_MOUSE_FIRST.value,
            variable=self.click_strategy_var,
            text_color="#0f172a",
        ).pack(anchor="w", pady=2)
        ctk.CTkRadioButton(
            inner,
            text="Human Mouse Glide When Idle (moves cursor smoothly when idle and restores cursor after click)",
            value=ClickStrategy.HUMAN_MOUSE_WHEN_IDLE.value,
            variable=self.click_strategy_var,
            text_color="#0f172a",
        ).pack(anchor="w", pady=2)

        self.respect_mouse_var = tk.BooleanVar(value=self.config.respect_active_mouse)
        ctk.CTkCheckBox(
            inner,
            text="Defer pointer clicks if user is actively moving mouse or working on another connected monitor",
            variable=self.respect_mouse_var,
            text_color="#0f172a",
        ).pack(anchor="w", pady=(6, 3))

        self.restore_cursor_var = tk.BooleanVar(value=self.config.restore_cursor_after_click)
        ctk.CTkCheckBox(
            inner,
            text="Restore original cursor position & prior window immediately after pointer click",
            variable=self.restore_cursor_var,
            text_color="#0f172a",
        ).pack(anchor="w", pady=3)

        ctk.CTkFrame(inner, height=1, fg_color="#e2e8f0").pack(fill=tk.X, pady=10)

        rl_row = ctk.CTkFrame(inner, fg_color="transparent")
        rl_row.pack(fill=tk.X)
        self.cooldown_var = tk.StringVar()
        self.max_cpm_var = tk.StringVar()
        self.same_dialog_var = tk.StringVar()
        self.idle_guard_var = tk.StringVar()

        for lbl, var in [
            ("Min Cooldown (s):", self.cooldown_var),
            ("Max Clicks/Min:", self.max_cpm_var),
            ("Same-Dialog Cooldown (s):", self.same_dialog_var),
            ("Mouse Idle Guard (ms):", self.idle_guard_var),
        ]:
            blk = ctk.CTkFrame(rl_row, fg_color="transparent")
            blk.pack(side=tk.LEFT, padx=(0, 18))
            ctk.CTkLabel(blk, text=lbl, text_color="#475569").pack(anchor="w")
            ctk.CTkEntry(
                blk, textvariable=var, width=100, fg_color="#f8fafc", border_color="#cbd5e1", text_color="#0f172a"
            ).pack(anchor="w", pady=(2, 0))

    def _refresh_2d_minimap(self) -> None:
        if not hasattr(self, "minimap_canvas") or not self.minimap_canvas.winfo_exists():
            return
        c = self.minimap_canvas
        cw = max(320, c.winfo_width())
        ch = max(120, c.winfo_height())
        c.delete("all")

        # Crisp light blueprint grid background
        for gx in range(0, cw, 24):
            c.create_line(gx, 0, gx, ch, fill="#d8e2ef")
        for gy in range(0, ch, 24):
            c.create_line(0, gy, cw, gy, fill="#d8e2ef")

        monitors = _enumerate_monitors(
            self.root.winfo_screenwidth(), self.root.winfo_screenheight()
        )
        min_x = min(m.left for m in monitors)
        min_y = min(m.top for m in monitors)
        max_x = max(m.right for m in monitors)
        max_y = max(m.bottom for m in monitors)
        span_w = max(1, max_x - min_x)
        span_h = max(1, max_y - min_y)

        pad = 14
        scale = min((cw - pad * 2) / span_w, (ch - pad * 2) / span_h)
        off_x = (cw - span_w * scale) / 2.0
        off_y = (ch - span_h * scale) / 2.0

        def map_pt(px: int, py: int) -> tuple[float, float]:
            return off_x + (px - min_x) * scale, off_y + (py - min_y) * scale

        for idx, m in enumerate(monitors, start=1):
            x1, y1 = map_pt(m.left, m.top)
            x2, y2 = map_pt(m.right, m.bottom)
            c.create_rectangle(x1, y1, x2, y2, fill="#ffffff", outline="#64748b", width=1.5)
            c.create_text(
                x1 + 6, y1 + 8, text=f"Screen {idx}", fill="#334155", font=("Consolas", 9, "bold"), anchor="nw"
            )

        try:
            rx = int(self.reg_x_var.get())
            ry = int(self.reg_y_var.get())
            rw = int(self.reg_w_var.get())
            rh = int(self.reg_h_var.get())
            if self.region_enabled_var.get():
                x1, y1 = map_pt(rx, ry)
                x2, y2 = map_pt(rx + rw, ry + rh)
                c.create_rectangle(
                    x1, y1, x2, y2, fill="#d1fae5", stipple="gray25", outline="#16a34a", width=2, dash=(4, 3)
                )
                c.create_text(
                    x1 + 5, y1 + 4, text="allowed_screen_region", fill="#166534", font=("Consolas", 8, "bold"), anchor="nw"
                )
        except ValueError:
            pass

        # Live mouse cursor position dot
        if IS_WINDOWS:
            pt = wintypes.POINT()
            if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
                mx, my = map_pt(int(pt.x), int(pt.y))
                c.create_oval(mx - 4, my - 4, mx + 4, my + 4, fill="#2563eb", outline="#ffffff")

        if self.root.winfo_exists():
            self.root.after(600, self._refresh_2d_minimap)

    def _load_config_into_ui(self) -> None:
        self.folders_listbox.delete(0, tk.END)
        for folder in self.config.allowed_folders:
            self.folders_listbox.insert(tk.END, folder)

        self.processes_text.delete("1.0", tk.END)
        self.processes_text.insert("1.0", "\n".join(self.config.allowed_processes))

        self.buttons_text.delete("1.0", tk.END)
        self.buttons_text.insert("1.0", "\n".join(self.config.allowed_button_texts))

        self.keywords_text.delete("1.0", tk.END)
        self.keywords_text.insert("1.0", "\n".join(self.config.blocked_keywords))

        self.region_enabled_var.set(self.config.allowed_screen_region.enabled)
        self.reg_x_var.set(str(self.config.allowed_screen_region.x))
        self.reg_y_var.set(str(self.config.allowed_screen_region.y))
        self.reg_w_var.set(str(self.config.allowed_screen_region.width))
        self.reg_h_var.set(str(self.config.allowed_screen_region.height))

        self.cooldown_var.set(str(self.config.rate_limit.min_cooldown_seconds))
        self.max_cpm_var.set(str(self.config.rate_limit.max_clicks_per_minute))
        self.same_dialog_var.set(str(self.config.rate_limit.same_dialog_cooldown_seconds))
        self.idle_guard_var.set(str(self.config.mouse_idle_guard_ms))

        self.safe_mode_var.set(self.config.safe_mode.value)
        self.dry_run_var.set(self.config.dry_run)
        self.allow_cwd_var.set(self.config.allow_process_cwd_scope)
        self.click_strategy_var.set(self.config.click_strategy.value)
        self.respect_mouse_var.set(self.config.respect_active_mouse)
        self.restore_cursor_var.set(self.config.restore_cursor_after_click)
        self.show_hud_var.set(self.config.show_floating_hud)
        self._on_toggle_hud_visibility(save=False)
        self._refresh_status_banner()

    def _collect_config_from_ui(self) -> GuardConfig:
        folders = list(self.folders_listbox.get(0, tk.END))
        processes = [
            line.strip()
            for line in self.processes_text.get("1.0", tk.END).splitlines()
            if line.strip()
        ]
        buttons = [
            line.strip()
            for line in self.buttons_text.get("1.0", tk.END).splitlines()
            if line.strip()
        ]
        keywords = [
            line.strip().lower()
            for line in self.keywords_text.get("1.0", tk.END).splitlines()
            if line.strip()
        ]

        region = ScreenRegion(
            enabled=self.region_enabled_var.get(),
            x=int(self.reg_x_var.get()),
            y=int(self.reg_y_var.get()),
            width=max(10, int(self.reg_w_var.get())),
            height=max(10, int(self.reg_h_var.get())),
        )

        rate_limit = RateLimitConfig(
            min_cooldown_seconds=max(0.5, float(self.cooldown_var.get())),
            max_clicks_per_minute=max(1, int(self.max_cpm_var.get())),
            same_dialog_cooldown_seconds=max(1.0, float(self.same_dialog_var.get())),
        )

        return GuardConfig(
            allowed_folders=folders,
            allowed_processes=processes,
            allowed_screen_region=region,
            allowed_button_texts=buttons,
            blocked_keywords=keywords,
            safe_mode=SafeMode(self.safe_mode_var.get()),
            dry_run=self.dry_run_var.get(),
            poll_interval_ms=self.config.poll_interval_ms,
            rate_limit=rate_limit,
            hotkey_toggle_pause=self.config.hotkey_toggle_pause,
            auto_pause_on_blocked_keyword=self.config.auto_pause_on_blocked_keyword,
            allow_process_cwd_scope=self.allow_cwd_var.get(),
            click_strategy=ClickStrategy(self.click_strategy_var.get()),
            respect_active_mouse=self.respect_mouse_var.get(),
            mouse_idle_guard_ms=max(200, min(10000, int(self.idle_guard_var.get()))),
            restore_cursor_after_click=self.restore_cursor_var.get(),
            human_like_click=True,
            click_move_duration_ms=self.config.click_move_duration_ms,
            show_floating_hud=self.show_hud_var.get(),
        )

    def save_config_from_ui(self) -> bool:
        try:
            updated = self._collect_config_from_ui()
            self.config_manager.save(updated)
            self.config = updated
            self._refresh_status_banner()
            return True
        except Exception as exc:
            messagebox.showerror("Invalid Configuration", str(exc), parent=self.root)
            return False

    def _on_mode_changed(self) -> None:
        self.save_config_from_ui()

    def _on_toggle_hud_visibility(self, save: bool = True) -> None:
        if self.show_hud_var.get():
            self.hud.deiconify()
            self.hud.lift()
        else:
            self.hud.withdraw()
        if save:
            self.save_config_from_ui()

    def show_settings_window(self) -> None:
        self.root.deiconify()
        self.root.state("normal")
        self.root.lift()
        self.root.focus_force()

    def _add_folder_from_entry(self) -> None:
        raw = self.folder_entry_var.get().strip()
        if not raw:
            return
        try:
            norm = normalize_allowed_folder(raw)
        except ValueError as exc:
            messagebox.showwarning("Invalid Folder Path", str(exc), parent=self.root)
            return
        existing = list(self.folders_listbox.get(0, tk.END))
        if norm not in existing:
            self.folders_listbox.insert(tk.END, norm)
        self.folder_entry_var.set("")
        self.save_config_from_ui()

    def _browse_folder(self) -> None:
        chosen = filedialog.askdirectory(title="Select Allowed Project Folder", parent=self.root)
        if not chosen:
            return
        self.folder_entry_var.set(chosen)
        self._add_folder_from_entry()

    def _remove_selected_folder(self) -> None:
        sel = self.folders_listbox.curselection()
        if sel:
            self.folders_listbox.delete(sel[0])
            self.save_config_from_ui()

    def _launch_region_picker(self) -> None:
        def on_selected(x: int, y: int, w: int, h: int) -> None:
            self.region_enabled_var.set(True)
            self.reg_x_var.set(str(x))
            self.reg_y_var.set(str(y))
            self.reg_w_var.set(str(w))
            self.reg_h_var.set(str(h))
            self.save_config_from_ui()

        ScreenRegionPicker(self.root, on_selected=on_selected)

    def toggle_guard(self) -> None:
        if not self.save_config_from_ui():
            return
        if self.emergency_stopped:
            self.emergency_stopped = False
            self.is_running = True
        else:
            self.is_running = not self.is_running
        self._last_seen_fingerprint = ""
        self._refresh_status_banner()

    def emergency_stop(self) -> None:
        self.is_running = False
        self.emergency_stopped = True
        self._refresh_status_banner()
        self._append_log(
            ActivityLogEntry(
                timestamp=dt.datetime.now().strftime("%H:%M:%S"),
                outcome=DecisionOutcome.BLOCKED,
                process_name="SYSTEM",
                window_title="Emergency Stop",
                button_text="-",
                reason="Emergency stop activated (Ctrl+Alt+P or ESC). All clicking halted.",
                dry_run=self.config.dry_run,
            )
        )

    def _on_global_hotkey(self) -> None:
        self._ui_queue.put(("hotkey_toggle",))

    def _refresh_status_banner(self) -> None:
        dry_suffix = "DRY-RUN" if self.config.dry_run else "LIVE"
        if self.emergency_stopped:
            self.status_var.set(f"STOPPED · {dry_suffix}")
            self.status_label.configure(text_color="#dc2626")
            self.btn_toggle.configure(text="Resume Guard")
            _draw_2d_shield_badge(self.sidebar_shield, size=28, accent="#dc2626")
        elif self.is_running:
            self.status_var.set(f"ACTIVE · {dry_suffix}")
            self.status_label.configure(text_color="#16a34a")
            self.btn_toggle.configure(text="Pause Guard")
            _draw_2d_shield_badge(self.sidebar_shield, size=28, accent="#16a34a")
        else:
            self.status_var.set(f"PAUSED · {dry_suffix}")
            self.status_label.configure(text_color="#d97706")
            self.btn_toggle.configure(text="Start Guard")
            _draw_2d_shield_badge(self.sidebar_shield, size=28, accent="#2563eb")
        if hasattr(self, "hud") and self.hud.winfo_exists():
            self.hud.update_state(self.is_running, self.emergency_stopped, self.config.dry_run)

    def _monitor_loop(self) -> None:
        while not self._stop_worker.is_set():
            interval_s = max(0.15, self.config.poll_interval_ms / 1000.0)
            if self.is_running and not self.emergency_stopped and not self.pending_prompt_open:
                ctx = self.detector.inspect_active_dialog(
                    allowed_processes=self.config.allowed_processes
                )
                if ctx is not None and ctx.fingerprint != self._last_seen_fingerprint:
                    self._last_seen_fingerprint = ctx.fingerprint
                    decision = self.policy_engine.evaluate(ctx, self.config)
                    self._ui_queue.put(("decision", ctx, decision))
            self._stop_worker.wait(interval_s)

    def _drain_ui_queue(self) -> None:
        try:
            while True:
                item = self._ui_queue.get_nowait()
                kind = item[0]
                if kind == "hotkey_toggle":
                    if self.is_running:
                        self.emergency_stop()
                    else:
                        self.toggle_guard()
                elif kind == "decision":
                    _, ctx, decision = item
                    self._handle_decision(ctx, decision)
        except queue.Empty:
            pass
        if not self._stop_worker.is_set():
            self.root.after(100, self._drain_ui_queue)

    def _handle_decision(self, ctx: DialogContext, decision) -> None:
        btn_label = decision.target_button.text if decision.target_button else "-"

        if decision.requires_auto_pause:
            self.is_running = False
            self._refresh_status_banner()

        if decision.target_button is not None and decision.outcome in (
            DecisionOutcome.ALLOWED,
            DecisionOutcome.DRY_RUN_MATCH,
        ):
            ring_color = "#38bdf8" if self.config.dry_run else "#22c55e"
            ClickHighlightOverlay(self.root, decision.target_button.rect, color=ring_color)

        if decision.outcome == DecisionOutcome.ALLOWED and decision.target_button is not None:
            ok, click_msg = self.executor.click_button(
                ctx,
                decision.target_button,
                self.config,
                is_emergency_stopped=lambda: self.emergency_stopped or not self.is_running,
            )
            if ok:
                self.policy_engine.rate_limiter.record_click(ctx.fingerprint)
                final_outcome = DecisionOutcome.ALLOWED
                final_reason = click_msg
            else:
                if click_msg.startswith("Deferred:"):
                    self._last_seen_fingerprint = ""
                final_outcome = DecisionOutcome.BLOCKED
                final_reason = click_msg
        elif decision.outcome == DecisionOutcome.ASK_USER and decision.target_button is not None:
            self._prompt_user_approval(ctx, decision)
            return
        else:
            final_outcome = decision.outcome
            final_reason = decision.reason

        self._append_log(
            ActivityLogEntry(
                timestamp=dt.datetime.now().strftime("%H:%M:%S"),
                outcome=final_outcome,
                process_name=ctx.process_name,
                window_title=ctx.dialog_title or ctx.window_title,
                button_text=btn_label,
                reason=final_reason,
                dry_run=self.config.dry_run,
                checks=decision.checks,
            )
        )

    def _prompt_user_approval(self, ctx: DialogContext, decision) -> None:
        self.pending_prompt_open = True
        btn = decision.target_button
        cx, cy = btn.rect.center
        summary = (
            f"Application: {ctx.process_name}\n"
            f"Matched Folder: {decision.matched_folder}\n"
            f"Button: '{btn.text}' at ({cx}, {cy})\n\n"
            f"Dialog Text:\n{ctx.prompt_text[:320]}\n\n"
            "Click YES to allow this single click, or NO to block."
        )
        approved = messagebox.askyesno(
            "SafeAllow — Approve Click?", summary, parent=self.root
        )
        self.pending_prompt_open = False

        if approved:
            ok, msg = self.executor.click_button(
                ctx,
                btn,
                self.config,
                is_emergency_stopped=lambda: self.emergency_stopped,
            )
            if ok:
                self.policy_engine.rate_limiter.record_click(ctx.fingerprint)
            outcome = DecisionOutcome.ALLOWED if ok else DecisionOutcome.BLOCKED
            reason = msg if ok else f"BLOCKED: {msg}"
        else:
            outcome = DecisionOutcome.BLOCKED
            reason = "BLOCKED: Operator declined approval in Ask-Before-Clicking prompt."

        self._append_log(
            ActivityLogEntry(
                timestamp=dt.datetime.now().strftime("%H:%M:%S"),
                outcome=outcome,
                process_name=ctx.process_name,
                window_title=ctx.dialog_title or ctx.window_title,
                button_text=btn.text,
                reason=reason,
                dry_run=self.config.dry_run,
                checks=decision.checks,
            )
        )

    def _on_select_log_row(self, _event: object) -> None:
        sel = self.log_tree.selection()
        if not sel:
            return
        entry = self._tree_id_to_entry.get(sel[0])
        if entry is None:
            return
        self._render_inspector(entry)

    def _render_inspector(self, entry: ActivityLogEntry) -> None:
        self._draw_pipeline_strip(entry.checks)
        self.inspector_box.configure(state="normal")
        self.inspector_box.delete("1.0", tk.END)
        lines = [f"[{entry.timestamp}] {entry.outcome.value} · {entry.process_name} · {entry.reason}"]
        for chk in entry.checks:
            mark = "PASS" if chk.passed else "FAIL"
            lines.append(f"  [{mark}] {chk.rule_name}: {chk.detail}")
        self.inspector_box.insert("1.0", "\n".join(lines))
        self.inspector_box.configure(state="disabled")

    def _append_log(self, entry: ActivityLogEntry) -> None:
        self.log_entries.insert(0, entry)
        iid = self.log_tree.insert(
            "",
            0,
            values=(
                entry.timestamp,
                entry.outcome.value,
                entry.process_name,
                entry.button_text,
                entry.reason,
            ),
            tags=(entry.outcome.value,),
        )
        self._tree_id_to_entry[iid] = entry
        self.log_tree.selection_set(iid)
        self._render_inspector(entry)

        allowed_cnt = sum(1 for e in self.log_entries if e.outcome == DecisionOutcome.ALLOWED)
        blocked_cnt = sum(1 for e in self.log_entries if e.outcome == DecisionOutcome.BLOCKED)
        self.stats_lbl.configure(
            text=f"{len(self.log_entries)} inspected  ·  {allowed_cnt} allowed  ·  {blocked_cnt} blocked"
        )
        if hasattr(self, "hud") and self.hud.winfo_exists():
            self.hud.set_last_event(f"{entry.outcome.value} · {entry.process_name} · {entry.reason}")

    def clear_log(self) -> None:
        self.log_entries.clear()
        self._tree_id_to_entry.clear()
        for item in self.log_tree.get_children():
            self.log_tree.delete(item)
        self.stats_lbl.configure(text="0 inspected  ·  0 allowed  ·  0 blocked")

    def export_log_csv(self) -> None:
        if not self.log_entries:
            messagebox.showinfo("Export Log", "Log is currently empty.", parent=self.root)
            return
        path = filedialog.asksaveasfilename(
            defaultextension=".csv",
            filetypes=[("CSV files", "*.csv")],
            initialfile="safeallow_log.csv",
            parent=self.root,
        )
        if not path:
            return
        with open(path, "w", newline="", encoding="utf-8") as fh:
            writer = csv.writer(fh)
            writer.writerow(["Timestamp", "Decision", "Process", "Window", "Button", "DryRun", "Reason"])
            for e in self.log_entries:
                writer.writerow(
                    [e.timestamp, e.outcome.value, e.process_name, e.window_title, e.button_text, e.dry_run, e.reason]
                )

    def open_simulator_dialog(self) -> None:
        if not self.save_config_from_ui():
            return

        win = ctk.CTkToplevel(self.root)
        win.title("Simulate Prompt Evaluation")
        win.geometry("540x430")
        win.transient(self.root)

        frm = ctk.CTkFrame(win, fg_color="transparent")
        frm.pack(fill=tk.BOTH, expand=True, padx=18, pady=18)

        proc_var = tk.StringVar(
            value=self.config.allowed_processes[0] if self.config.allowed_processes else "Code.exe"
        )
        default_folder = (
            self.config.allowed_folders[0]
            if self.config.allowed_folders
            else r"C:\Projects\MyApp"
        )
        btn_var = tk.StringVar(value="Allow")
        x_var = tk.StringVar(value=str(self.config.allowed_screen_region.x + 140))
        y_var = tk.StringVar(value=str(self.config.allowed_screen_region.y + 140))

        ctk.CTkLabel(frm, text="Process Name:").pack(anchor="w")
        ctk.CTkEntry(frm, textvariable=proc_var).pack(fill=tk.X, pady=(2, 10))

        ctk.CTkLabel(frm, text="Dialog Prompt Text:").pack(anchor="w")
        prompt_box = ctk.CTkTextbox(frm, height=110)
        prompt_box.insert(
            "1.0",
            f"Do you trust the authors of the files in {default_folder}\\src?",
        )
        prompt_box.pack(fill=tk.X, pady=(2, 10))

        row = ctk.CTkFrame(frm, fg_color="transparent")
        row.pack(fill=tk.X, pady=(0, 14))
        ctk.CTkLabel(row, text="Button:").pack(side=tk.LEFT)
        ctk.CTkEntry(row, textvariable=btn_var, width=110).pack(side=tk.LEFT, padx=(6, 14))
        ctk.CTkLabel(row, text="X:").pack(side=tk.LEFT)
        ctk.CTkEntry(row, textvariable=x_var, width=70).pack(side=tk.LEFT, padx=(4, 10))
        ctk.CTkLabel(row, text="Y:").pack(side=tk.LEFT)
        ctk.CTkEntry(row, textvariable=y_var, width=70).pack(side=tk.LEFT, padx=(4, 0))

        def run_sim() -> None:
            bx = int(x_var.get())
            by = int(y_var.get())
            btn_rect = Rect(bx - 40, by - 16, bx + 40, by + 16)
            dlg_rect = Rect(bx - 220, by - 140, bx + 220, by + 140)
            prompt = prompt_box.get("1.0", tk.END).strip()
            btn = DetectedButton(text=btn_var.get().strip(), rect=btn_rect)
            ctx = DialogContext(
                hwnd=999999,
                process_name=proc_var.get().strip(),
                process_path="",
                window_title="Simulated Dialog",
                dialog_title="Simulated Permission Prompt",
                prompt_text=prompt,
                dialog_bounds=dlg_rect,
                candidate_buttons=(btn,),
                fingerprint=compute_dialog_fingerprint(
                    proc_var.get().strip(), "Simulated", prompt, (btn,)
                ),
            )
            decision = self.policy_engine.evaluate(ctx, self.config)
            self._append_log(
                ActivityLogEntry(
                    timestamp=dt.datetime.now().strftime("%H:%M:%S"),
                    outcome=decision.outcome,
                    process_name=ctx.process_name,
                    window_title=ctx.dialog_title,
                    button_text=btn.text,
                    reason=f"[SIMULATED] {decision.reason}",
                    dry_run=self.config.dry_run,
                    checks=decision.checks,
                )
            )
            win.destroy()

        ctk.CTkButton(frm, text="Evaluate Rules & Log Result", command=run_sim).pack(anchor="e")

    def _start_tray_icon(self) -> None:
        if pystray is None or Image is None or ImageDraw is None:
            return
        try:
            img = Image.new("RGBA", (64, 64), (11, 17, 32, 255))
            draw = ImageDraw.Draw(img)
            draw.polygon([(32, 8), (54, 18), (50, 42), (32, 56), (14, 42), (10, 18)], fill=(2, 132, 199, 255))
            draw.line([(23, 33), (30, 40), (43, 24)], fill=(255, 255, 255, 255), width=5)

            menu = pystray.Menu(
                pystray.MenuItem("Open Settings", lambda: self.root.after(0, self.show_settings_window)),
                pystray.MenuItem("Start / Pause Guard", lambda: self.root.after(0, self.toggle_guard)),
                pystray.MenuItem("Emergency Stop", lambda: self.root.after(0, self.emergency_stop)),
                pystray.MenuItem("Exit", lambda: self.root.after(0, self.quit_app)),
            )
            self._tray_icon = pystray.Icon("SafeAllow", img, "SafeAllow — SmartAllowGuard", menu)
            threading.Thread(target=self._tray_icon.run, daemon=True).start()
        except Exception:
            self._tray_icon = None

    def _on_window_close_button(self) -> None:
        if self.config.show_floating_hud or self._tray_icon is not None:
            self.root.withdraw()
        else:
            self.quit_app()

    def quit_app(self) -> None:
        self._stop_worker.set()
        self.hotkey_listener.stop()
        if self._tray_icon is not None:
            try:
                self._tray_icon.stop()
            except Exception:
                pass
        if hasattr(self, "hud") and self.hud.winfo_exists():
            self.hud.destroy()
        self.root.destroy()


def run_app(config_path: str | Path = "config.json") -> None:
    ctk.set_appearance_mode("light")
    ctk.set_default_color_theme("blue")
    root = ctk.CTk()
    SmartAllowGuardApp(root, config_path=config_path)
    root.mainloop()
