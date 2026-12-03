# SmartAllowGuard

**SmartAllowGuard** is a context-aware, non-intrusive Windows desktop permission guard. It sits lightly on screen as an **always-on-top Floating HUD** (plus system tray icon) and only clicks or prompts for approval when every deterministic safety guardrail passes:

1. **Process Allowlist**: Owning `.exe` must be in `allowed_processes` (e.g., `devenv.exe`, `Code.exe`, `Cursor.exe`, `WindowsTerminal.exe`).
2. **Strict Folder Scope & Anti-Traversal**: Referenced file paths in the dialog (or verified active process working directory when enabled) must resolve strictly inside `allowed_folders`. Relative paths, `..` traversal segments, paths outside `allowed_folders`, and ambiguous dialogs are **blocked by default**.
3. **Blocked Keywords & Escalation Guard**: Terms such as `delete`, `format`, `uninstall`, `firewall`, `administrator`, `registry`, `credential`, `password`, `payment`, `outside`, `system32`, or `powershell -enc` immediately block and pause automation.
4. **Screen Region & Non-Intrusive Multi-Screen Mouse Protection**:
   - Target button coordinates must lie strictly inside both the detected dialog bounds and `allowed_screen_region`.
   - **Zero-Mouse Interference First**: Uses Windows UI Automation `InvokePattern` first so your physical mouse cursor is **never** moved or hijacked while you work on another screen or app.
   - **Active Mouse & Multi-Monitor Guard**: If pointer fallback is ever needed, it waits until your mouse is idle (`mouse_idle_guard_ms`), aborts immediately if you move the mouse, and restores your original cursor position and prior window immediately after clicking.
5. **Rate Limiting & Emergency Kill Switch**: Enforces `min_cooldown_seconds`, `max_clicks_per_minute`, duplicate-dialog cooldown, `Dry-Run` mode, `Ask Before Clicking` mode, and global `Ctrl+Alt+P` / `ESC` emergency stop.

---

## Install & Run on a Real Windows Desktop PC

### Option 1: Install to Desktop & Start Menu (`install.bat`)
1. Install **Python 3.11+** from [python.org](https://www.python.org/downloads/) (check **Add Python to PATH**).
2. Extract the project folder (or clone from GitHub) and double-click **`install.bat`**.
3. It installs SmartAllowGuard into `%LOCALAPPDATA%\SmartAllowGuard`, sets up `.venv`, creates a **SmartAllowGuard** shortcut on your Desktop & Start Menu, and launches the floating HUD immediately.
4. Click **Settings** right on the floating HUD at any time to configure folders, apps, screen region, and mouse safety rules.

### Option 2: Run Portable Directly (`run.bat`)
- Double-click **`run.bat`** in the project folder.

### Option 3: Build a Standalone `.exe` (`build_exe.bat`)
1. Double-click **`build_exe.bat`**.
2. It runs all unit tests, then compiles **`dist\SmartAllowGuard.exe`** via `SmartAllowGuard.spec`.
3. (Optional) Open `installer\SmartAllowGuard.iss` in [Inno Setup](https://jrsoftware.org/isinfo.php) to generate a single `SmartAllowGuard-Setup.exe` Windows installer wizard.

---

## Repository Structure

```text
SmartAllowGuard/
├── smartallowguard/
│   ├── __init__.py
│   ├── __main__.py          # Entry point with Per-Monitor V2 DPI awareness
│   ├── models.py            # Typed config, click strategy, region & log models
│   ├── config_manager.py    # JSON config load/save + strict path normalization
│   ├── policy_engine.py     # 5-stage deterministic safety engine & rate limiter
│   ├── window_detector.py   # Win32 + UIA popup/dialog & process CWD inspector
│   ├── click_executor.py    # UIA zero-mouse invoke + idle-guarded SendInput clicker
│   └── gui.py               # CustomTkinter settings console, floating HUD & tray icon
├── tests/
│   ├── __init__.py
│   └── test_policy_engine.py
├── installer/
│   └── SmartAllowGuard.iss  # Optional Inno Setup Windows installer script
├── SmartAllowGuard.spec     # PyInstaller single-file .exe spec
├── pyproject.toml
├── config.example.json
├── requirements.txt
├── install.bat              # Install to PC + create Desktop shortcut & launch
├── uninstall.bat            # Cleanly remove installed shortcuts & files
├── run.bat                  # Portable direct launcher
├── build_exe.bat            # Run tests & build dist\SmartAllowGuard.exe
└── README.md
```
