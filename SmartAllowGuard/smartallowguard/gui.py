from __future__ import annotations

import csv
import datetime as dt
import queue
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, ttk
from typing import Optional

from . import __app_name__, __version__
from .click_executor import GlobalHotkeyListener, SafeClickExecutor
from .config_manager import ConfigManager, normalize_allowed_folder
from .models import (
    ActivityLogEntry,
    DecisionOutcome,
    DetectedButton,
    DialogContext,
    GuardConfig,
    Rect,
    SafeMode,
    ScreenRegion,
)
from .policy_engine import DeterministicPolicyEngine, compute_dialog_fingerprint
from .window_detector import WindowsDialogDetector


class ScreenRegionPicker(tk.Toplevel):
    """Fullscreen translucent overlay to visually drag-select allowed_screen_region."""

    def __init__(
        self,
        master: tk.Misc,
        on_selected: callable,
    ) -> None:
        super().__init__(master)
        self.on_selected = on_selected
        self.start_x = 0
        self.start_y = 0
        self.rect_id: Optional[int] = None

        self.attributes("-fullscreen", True)
        self.attributes("-topmost", True)
        self.attributes("-alpha", 0.28)
        self.configure(bg="#0f172a", cursor="crosshair")

        self.canvas = tk.Canvas(self, bg="#0f172a", highlightthickness=0)
        self.canvas.pack(fill=tk.BOTH, expand=True)

        sw = self.winfo_screenwidth()
        self.canvas.create_text(
            sw // 2,
            48,
            text="Drag to select allowed_screen_region  |  Press ESC to cancel",
            fill="#ffffff",
            font=("Segoe UI", 14, "bold"),
        )

        self.canvas.bind("<ButtonPress-1>", self._on_press)
        self.canvas.bind("<B1-Motion>", self._on_drag)
        self.canvas.bind("<ButtonRelease-1>", self._on_release)
        self.bind("<Escape>", lambda _e: self.destroy())

    def _on_press(self, event: tk.Event) -> None:
        self.start_x = event.x_root
        self.start_y = event.y_root
        if self.rect_id is not None:
            self.canvas.delete(self.rect_id)
        self.rect_id = self.canvas.create_rectangle(
            event.x, event.y, event.x, event.y, outline="#38bdf8", width=3, fill="#0284c7"
        )

    def _on_drag(self, event: tk.Event) -> None:
        if self.rect_id is not None:
            self.canvas.coords(
                self.rect_id,
                self.start_x,
                self.start_y,
                event.x_root,
                event.y_root,
            )

    def _on_release(self, event: tk.Event) -> None:
        x1 = min(self.start_x, event.x_root)
        y1 = min(self.start_y, event.y_root)
        x2 = max(self.start_x, event.x_root)
        y2 = max(self.start_y, event.y_root)
        width = max(50, x2 - x1)
        height = max(50, y2 - y1)
        self.destroy()
        self.on_selected(x1, y1, width, height)


class SmartAllowGuardApp:
    def __init__(self, root: tk.Tk, config_path: str | Path = "config.json") -> None:
        self.root = root
        self.root.title(f"{__app_name__} v{__version__} — Context-Aware Permission Guard")
        self.root.geometry("1160x760")
        self.root.minsize(980, 660)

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

        self.hotkey_listener = GlobalHotkeyListener(on_trigger=self._on_global_hotkey)
        self.hotkey_listener.start()

        self._build_ui()
        self._load_config_into_ui()

        self.root.bind("<Escape>", lambda _e: self.emergency_stop())
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

        self._worker_thread = threading.Thread(target=self._monitor_loop, daemon=True)
        self._worker_thread.start()
        self.root.after(100, self._drain_ui_queue)

    def _build_ui(self) -> None:
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass

        main = ttk.Frame(self.root, padding=14)
        main.pack(fill=tk.BOTH, expand=True)

        # Top Control Strip
        top_bar = ttk.Frame(main)
        top_bar.pack(fill=tk.X, pady=(0, 12))

        title_frame = ttk.Frame(top_bar)
        title_frame.pack(side=tk.LEFT)
        ttk.Label(
            title_frame,
            text="SmartAllowGuard",
            font=("Segoe UI", 16, "bold"),
        ).pack(anchor=tk.W)
        self.status_var = tk.StringVar(value="PAUSED · Dry-Run Enabled")
        self.status_label = ttk.Label(
            title_frame,
            textvariable=self.status_var,
            font=("Segoe UI", 10, "bold"),
            foreground="#b45309",
        )
        self.status_label.pack(anchor=tk.W)

        controls = ttk.Frame(top_bar)
        controls.pack(side=tk.RIGHT)

        self.btn_toggle = ttk.Button(
            controls, text="Start Guard", command=self.toggle_guard, width=14
        )
        self.btn_toggle.pack(side=tk.LEFT, padx=4)

        self.btn_stop = tk.Button(
            controls,
            text="EMERGENCY STOP (Ctrl+Alt+P)",
            command=self.emergency_stop,
            bg="#dc2626",
            fg="#ffffff",
            activebackground="#b91c1c",
            activeforeground="#ffffff",
            font=("Segoe UI", 9, "bold"),
            padx=12,
            pady=5,
            relief=tk.FLAT,
            cursor="hand2",
        )
        self.btn_stop.pack(side=tk.LEFT, padx=4)

        ttk.Button(
            controls, text="Simulate Prompt", command=self.open_simulator_dialog
        ).pack(side=tk.LEFT, padx=4)

        ttk.Button(
            controls, text="Save Config", command=self.save_config_from_ui
        ).pack(side=tk.LEFT, padx=4)

        # Quick Mode Bar
        mode_bar = ttk.LabelFrame(main, text="Execution Mode & Safety Guardrails", padding=10)
        mode_bar.pack(fill=tk.X, pady=(0, 10))

        self.safe_mode_var = tk.StringVar(value=self.config.safe_mode.value)
        ttk.Label(mode_bar, text="Safe Mode:").pack(side=tk.LEFT, padx=(0, 6))
        ttk.Radiobutton(
            mode_bar,
            text="Ask Before Clicking",
            value=SafeMode.ASK_BEFORE_CLICKING.value,
            variable=self.safe_mode_var,
            command=self._on_mode_changed,
        ).pack(side=tk.LEFT, padx=(0, 12))
        ttk.Radiobutton(
            mode_bar,
            text="Auto-Allow Matching Rules",
            value=SafeMode.AUTO_ALLOW_MATCHING.value,
            variable=self.safe_mode_var,
            command=self._on_mode_changed,
        ).pack(side=tk.LEFT, padx=(0, 20))

        self.dry_run_var = tk.BooleanVar(value=self.config.dry_run)
        ttk.Checkbutton(
            mode_bar,
            text="Dry-Run / Simulate (never send real mouse clicks)",
            variable=self.dry_run_var,
            command=self._on_mode_changed,
        ).pack(side=tk.LEFT)

        # Split Panes: Policy Notebook (Left) + Live Decision Log (Right)
        paned = ttk.PanedWindow(main, orient=tk.HORIZONTAL)
        paned.pack(fill=tk.BOTH, expand=True)

        left_pane = ttk.Frame(paned, padding=(0, 0, 8, 0))
        right_pane = ttk.Frame(paned, padding=(8, 0, 0, 0))
        paned.add(left_pane, weight=2)
        paned.add(right_pane, weight=3)

        self.notebook = ttk.Notebook(left_pane)
        self.notebook.pack(fill=tk.BOTH, expand=True)

        self._build_folders_tab()
        self._build_apps_keywords_tab()
        self._build_region_limits_tab()

        # Right Pane: Live Decision Log
        log_header = ttk.Frame(right_pane)
        log_header.pack(fill=tk.X, pady=(0, 6))
        ttk.Label(
            log_header, text="Live Decision Log", font=("Segoe UI", 11, "bold")
        ).pack(side=tk.LEFT)
        ttk.Button(log_header, text="Export CSV", command=self.export_log_csv).pack(
            side=tk.RIGHT, padx=(4, 0)
        )
        ttk.Button(log_header, text="Clear", command=self.clear_log).pack(side=tk.RIGHT)

        columns = ("time", "outcome", "process", "button", "reason")
        self.log_tree = ttk.Treeview(
            right_pane, columns=columns, show="headings", selectmode="browse"
        )
        self.log_tree.heading("time", text="Time")
        self.log_tree.heading("outcome", text="Decision")
        self.log_tree.heading("process", text="App")
        self.log_tree.heading("button", text="Button")
        self.log_tree.heading("reason", text="Reason")

        self.log_tree.column("time", width=76, stretch=False)
        self.log_tree.column("outcome", width=108, stretch=False)
        self.log_tree.column("process", width=115, stretch=False)
        self.log_tree.column("button", width=90, stretch=False)
        self.log_tree.column("reason", width=340, stretch=True)

        self.log_tree.tag_configure("ALLOWED", foreground="#15803d")
        self.log_tree.tag_configure("DRY_RUN_MATCH", foreground="#0369a1")
        self.log_tree.tag_configure("ASK_USER", foreground="#b45309")
        self.log_tree.tag_configure("BLOCKED", foreground="#b91c1c")

        scroll_y = ttk.Scrollbar(right_pane, orient=tk.VERTICAL, command=self.log_tree.yview)
        self.log_tree.configure(yscrollcommand=scroll_y.set)
        self.log_tree.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)
        scroll_y.pack(side=tk.RIGHT, fill=tk.Y)

    def _build_folders_tab(self) -> None:
        tab = ttk.Frame(self.notebook, padding=10)
        self.notebook.add(tab, text="Allowed Folders")

        ttk.Label(
            tab,
            text="Only dialogs referencing paths strictly inside these folders can pass:",
            wraplength=360,
        ).pack(anchor=tk.W, pady=(0, 6))

        self.folders_listbox = tk.Listbox(tab, height=10, selectmode=tk.SINGLE)
        self.folders_listbox.pack(fill=tk.BOTH, expand=True, pady=(0, 8))

        add_row = ttk.Frame(tab)
        add_row.pack(fill=tk.X, pady=(0, 6))
        self.folder_entry_var = tk.StringVar()
        ttk.Entry(add_row, textvariable=self.folder_entry_var).pack(
            side=tk.LEFT, fill=tk.X, expand=True, padx=(0, 6)
        )
        ttk.Button(add_row, text="Add", command=self._add_folder_from_entry).pack(
            side=tk.LEFT
        )

        btn_row = ttk.Frame(tab)
        btn_row.pack(fill=tk.X)
        ttk.Button(btn_row, text="Browse Folder...", command=self._browse_folder).pack(
            side=tk.LEFT, padx=(0, 6)
        )
        ttk.Button(btn_row, text="Remove Selected", command=self._remove_selected_folder).pack(
            side=tk.LEFT
        )

    def _build_apps_keywords_tab(self) -> None:
        tab = ttk.Frame(self.notebook, padding=10)
        self.notebook.add(tab, text="Apps & Rules")

        ttk.Label(tab, text="Allowed Processes (one .exe per line):").pack(anchor=tk.W)
        self.processes_text = tk.Text(tab, height=4, font=("Consolas", 9))
        self.processes_text.pack(fill=tk.X, pady=(2, 8))

        ttk.Label(tab, text="Allowed Button Labels (one per line):").pack(anchor=tk.W)
        self.buttons_text = tk.Text(tab, height=4, font=("Consolas", 9))
        self.buttons_text.pack(fill=tk.X, pady=(2, 8))

        ttk.Label(
            tab, text="Blocked Keywords (triggers immediate BLOCK + pause, one per line):"
        ).pack(anchor=tk.W)
        self.keywords_text = tk.Text(tab, height=7, font=("Consolas", 9))
        self.keywords_text.pack(fill=tk.BOTH, expand=True, pady=(2, 0))

    def _build_region_limits_tab(self) -> None:
        tab = ttk.Frame(self.notebook, padding=10)
        self.notebook.add(tab, text="Region & Limits")

        self.region_enabled_var = tk.BooleanVar(value=True)
        ttk.Checkbutton(
            tab,
            text="Restrict clicks strictly inside Allowed Screen Region",
            variable=self.region_enabled_var,
        ).pack(anchor=tk.W, pady=(0, 8))

        grid = ttk.Frame(tab)
        grid.pack(fill=tk.X, pady=(0, 8))

        self.reg_x_var = tk.StringVar()
        self.reg_y_var = tk.StringVar()
        self.reg_w_var = tk.StringVar()
        self.reg_h_var = tk.StringVar()

        for idx, (label, var) in enumerate(
            [
                ("X:", self.reg_x_var),
                ("Y:", self.reg_y_var),
                ("Width:", self.reg_w_var),
                ("Height:", self.reg_h_var),
            ]
        ):
            r, c = divmod(idx, 2)
            ttk.Label(grid, text=label).grid(row=r, column=c * 2, sticky=tk.W, padx=(0, 4), pady=3)
            ttk.Entry(grid, textvariable=var, width=10).grid(
                row=r, column=c * 2 + 1, sticky=tk.W, padx=(0, 14), pady=3
            )

        ttk.Button(
            tab, text="Pick Screen Region Visually...", command=self._launch_region_picker
        ).pack(anchor=tk.W, pady=(0, 14))

        ttk.Separator(tab, orient=tk.HORIZONTAL).pack(fill=tk.X, pady=8)
        ttk.Label(tab, text="Rate-Limiting & Anti-Loop Protection", font=("Segoe UI", 9, "bold")).pack(
            anchor=tk.W, pady=(0, 6)
        )

        rl_grid = ttk.Frame(tab)
        rl_grid.pack(fill=tk.X)

        self.cooldown_var = tk.StringVar()
        self.max_cpm_var = tk.StringVar()
        self.same_dialog_var = tk.StringVar()
        self.poll_ms_var = tk.StringVar()

        fields = [
            ("Min click cooldown (sec):", self.cooldown_var),
            ("Max clicks per minute:", self.max_cpm_var),
            ("Duplicate dialog cooldown (sec):", self.same_dialog_var),
            ("Poll interval (ms):", self.poll_ms_var),
        ]
        for row_idx, (lbl, var) in enumerate(fields):
            ttk.Label(rl_grid, text=lbl).grid(row=row_idx, column=0, sticky=tk.W, pady=3)
            ttk.Entry(rl_grid, textvariable=var, width=10).grid(
                row=row_idx, column=1, sticky=tk.W, padx=(8, 0), pady=3
            )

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
        self.poll_ms_var.set(str(self.config.poll_interval_ms))

        self.safe_mode_var.set(self.config.safe_mode.value)
        self.dry_run_var.set(self.config.dry_run)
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

        from .models import RateLimitConfig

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
            poll_interval_ms=max(150, min(10000, int(self.poll_ms_var.get()))),
            rate_limit=rate_limit,
            hotkey_toggle_pause=self.config.hotkey_toggle_pause,
            auto_pause_on_blocked_keyword=self.config.auto_pause_on_blocked_keyword,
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
                reason="Emergency stop activated (hotkey or ESC). All clicking halted.",
                dry_run=self.config.dry_run,
            )
        )

    def _on_global_hotkey(self) -> None:
        self._ui_queue.put(("hotkey_toggle",))

    def _refresh_status_banner(self) -> None:
        dry_suffix = "Dry-Run (Simulate)" if self.config.dry_run else "Live Clicks Enabled"
        if self.emergency_stopped:
            self.status_var.set(f"EMERGENCY STOPPED · {dry_suffix}")
            self.status_label.configure(foreground="#dc2626")
            self.btn_toggle.configure(text="Resume Guard")
        elif self.is_running:
            self.status_var.set(f"MONITORING ACTIVE · {dry_suffix}")
            self.status_label.configure(foreground="#15803d")
            self.btn_toggle.configure(text="Pause Guard")
        else:
            self.status_var.set(f"PAUSED · {dry_suffix}")
            self.status_label.configure(foreground="#b45309")
            self.btn_toggle.configure(text="Start Guard")

    def _monitor_loop(self) -> None:
        while not self._stop_worker.is_set():
            interval_s = max(0.15, self.config.poll_interval_ms / 1000.0)
            if self.is_running and not self.emergency_stopped and not self.pending_prompt_open:
                ctx = self.detector.inspect_active_dialog()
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

        if decision.outcome == DecisionOutcome.ALLOWED and decision.target_button is not None:
            ok, click_msg = self.executor.click_button(
                ctx,
                decision.target_button,
                self.config,
                is_emergency_stopped=lambda: self.emergency_stopped or not self.is_running,
            )
            if ok:
                self.policy_engine.rate_limiter.record_click(ctx.fingerprint)
            final_outcome = DecisionOutcome.ALLOWED if ok else DecisionOutcome.BLOCKED
            final_reason = click_msg if not ok else decision.reason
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
            "SmartAllowGuard — Approve Click?", summary, parent=self.root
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

    def _append_log(self, entry: ActivityLogEntry) -> None:
        self.log_entries.insert(0, entry)
        self.log_tree.insert(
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

    def clear_log(self) -> None:
        self.log_entries.clear()
        for item in self.log_tree.get_children():
            self.log_tree.delete(item)

    def export_log_csv(self) -> None:
        if not self.log_entries:
            messagebox.showinfo("Export Log", "Log is currently empty.", parent=self.root)
            return
        path = filedialog.asksaveasfilename(
            defaultextension=".csv",
            filetypes=[("CSV files", "*.csv")],
            initialfile="smartallowguard_log.csv",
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

        win = tk.Toplevel(self.root)
        win.title("Simulate Prompt Evaluation")
        win.geometry("520x420")
        win.transient(self.root)

        frm = ttk.Frame(win, padding=14)
        frm.pack(fill=tk.BOTH, expand=True)

        proc_var = tk.StringVar(
            value=self.config.allowed_processes[0] if self.config.allowed_processes else "Code.exe"
        )
        default_folder = (
            self.config.allowed_folders[0]
            if self.config.allowed_folders
            else r"C:\Projects\MyApp"
        )
        btn_var = tk.StringVar(value="Allow")
        x_var = tk.StringVar(value=str(self.config.allowed_screen_region.x + 120))
        y_var = tk.StringVar(value=str(self.config.allowed_screen_region.y + 120))

        ttk.Label(frm, text="Process Name:").pack(anchor=tk.W)
        ttk.Entry(frm, textvariable=proc_var).pack(fill=tk.X, pady=(0, 8))

        ttk.Label(frm, text="Dialog Prompt Text:").pack(anchor=tk.W)
        prompt_box = tk.Text(frm, height=5, font=("Segoe UI", 9))
        prompt_box.insert(
            "1.0",
            f"Do you trust the authors of the files in {default_folder}\\src?",
        )
        prompt_box.pack(fill=tk.X, pady=(0, 8))

        row = ttk.Frame(frm)
        row.pack(fill=tk.X, pady=(0, 10))
        ttk.Label(row, text="Button Text:").pack(side=tk.LEFT)
        ttk.Entry(row, textvariable=btn_var, width=14).pack(side=tk.LEFT, padx=(4, 12))
        ttk.Label(row, text="X:").pack(side=tk.LEFT)
        ttk.Entry(row, textvariable=x_var, width=7).pack(side=tk.LEFT, padx=(2, 8))
        ttk.Label(row, text="Y:").pack(side=tk.LEFT)
        ttk.Entry(row, textvariable=y_var, width=7).pack(side=tk.LEFT, padx=(2, 0))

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

        ttk.Button(frm, text="Evaluate Rules & Log Result", command=run_sim).pack(anchor=tk.E)

    def _on_close(self) -> None:
        self._stop_worker.set()
        self.hotkey_listener.stop()
        self.root.destroy()


def run_app(config_path: str | Path = "config.json") -> None:
    root = tk.Tk()
    SmartAllowGuardApp(root, config_path=config_path)
    root.mainloop()
