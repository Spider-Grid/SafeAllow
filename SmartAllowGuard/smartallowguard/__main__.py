from __future__ import annotations

import ctypes
import sys
from pathlib import Path

from .gui import run_app


def _enable_windows_dpi_awareness() -> None:
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # Per-monitor DPI aware
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


def main() -> None:
    _enable_windows_dpi_awareness()
    # When packaged as a single .exe via PyInstaller, store config.json beside the .exe.
    if getattr(sys, "frozen", False):
        base_dir = Path(sys.executable).resolve().parent
    else:
        base_dir = Path.cwd()
    run_app(config_path=base_dir / "config.json")


if __name__ == "__main__":
    main()
