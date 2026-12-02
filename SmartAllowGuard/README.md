# SmartAllowGuard

**SmartAllowGuard** is a context-aware, fail-closed Windows desktop permission guard. It monitors active confirmation prompts (such as Visual Studio, VS Code, or Windows Terminal dialogs) and **only** clicks or prompts for approval when every deterministic safety guardrail passes:

1. **Process Allowlist**: Owning `.exe` must be in `allowed_processes` (e.g., `devenv.exe`, `Code.exe`, `WindowsTerminal.exe`).
2. **Strict Folder Scope & Anti-Traversal**: Referenced file paths in the dialog must resolve strictly inside `allowed_folders`. Relative paths, `..` traversal segments, paths outside `allowed_folders`, and ambiguous dialogs without a clear workspace path are **blocked by default**.
3. **Blocked Keywords & Escalation Guard**: Any prompt containing terms such as `delete`, `format`, `uninstall`, `firewall`, `administrator`, `registry`, `credential`, `password`, `payment`, `outside`, `system32`, or `powershell -enc` immediately blocks and pauses automation.
4. **Screen Region & Dialog Bounds**: Target button coordinates must lie strictly inside both the detected dialog bounds and `allowed_screen_region`.
5. **Rate Limiting & Emergency Kill Switch**: Enforces `min_cooldown_seconds`, `max_clicks_per_minute`, duplicate-dialog cooldown, `Dry-Run` simulation mode, `Ask Before Clicking` mode, and a global `Ctrl+Alt+P` / `ESC` emergency stop.

---

## Repository Structure

```text
SmartAllowGuard/
├── smartallowguard/
│   ├── __init__.py          # Package version & metadata
│   ├── __main__.py          # Entry point with Windows DPI awareness
│   ├── models.py            # Typed config, dialog, rule check, and log models
│   ├── config_manager.py    # JSON config load/save + strict path normalization
│   ├── policy_engine.py     # 5-stage deterministic safety engine & rate limiter
│   ├── window_detector.py   # Win32 + Windows UI Automation dialog inspector
│   ├── click_executor.py    # TOCTOU-safe Win32 clicker + Ctrl+Alt+P hotkey
│   └── gui.py               # Tkinter desktop UI, region picker, simulator & live log
├── tests/
│   └── test_policy_engine.py
├── config.example.json
├── requirements.txt
├── run.bat                  # One-click setup & launch on Windows
├── build_exe.bat            # One-click test + standalone SmartAllowGuard.exe builder
└── README.md
```

---

## Quick Start (Windows 10 / 11)

### Option A: One-Click Run (No Manual Install)
1. Install **Python 3.11+** from [python.org](https://www.python.org/downloads/) (check **Add Python to PATH**).
2. Double-click `run.bat` (or run `run.bat` in PowerShell/CMD).
   - Automatically creates `.venv`, installs `requirements.txt`, copies `config.example.json` to `config.json`, and launches the SmartAllowGuard GUI.

### Option B: Manual Run
```powershell
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
copy config.example.json config.json
python -m smartallowguard
```

### Run Unit Tests
```powershell
python -m unittest discover -s tests -v
```

---

## Building a Standalone `.exe`

1. Double-click `build_exe.bat` or run:
   ```powershell
   build_exe.bat
   ```
2. The script runs all safety unit tests first, then runs PyInstaller (`--onefile --windowed --name SmartAllowGuard`).
3. Your standalone executable is generated at:
   ```text
   dist\SmartAllowGuard.exe
   ```
4. Place `config.json` (copied from `dist\config.example.json`) in the same folder as `SmartAllowGuard.exe`.

---

## Safety Defaults & Recommendations

- **Dry-Run starts ON (`"dry_run": true`)**: Test detection and inspect the Live Decision Log before unchecking Dry-Run.
- **Safe Mode starts as `"ask_before_clicking"`**: Every matching rule prompts you with exact process, folder, and button coordinates before clicking. Switch to `"auto_allow_matching"` only inside trusted project folders.
- **Emergency Stop**: Press `Ctrl+Alt+P` anywhere in Windows (or `ESC` when SmartAllowGuard is focused) to halt automation immediately.
- **UAC Prompts**: Windows Secure Desktop UAC prompts run at SYSTEM integrity and cannot be clicked by standard user-level automation—this is an intentional OS security boundary.
