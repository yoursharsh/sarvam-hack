"""Run all offline HisabVoice quality checks (zero paid Sarvam API calls).

Usage:
    python scripts/check_all.py
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"


def _npm_exe() -> str:
    found = shutil.which("npm.cmd") or shutil.which("npm")
    if not found:
        raise RuntimeError("npm executable not found on PATH.")
    return found


def run_step(label: str, cmd: list[str], cwd: Path) -> None:
    print(f"\n==> {label}")
    res = subprocess.run(cmd, cwd=cwd)
    if res.returncode != 0:
        raise SystemExit(res.returncode)


def main() -> None:
    npm = _npm_exe()
    run_step(
        "Backend unit, accounting, reliability, intelligence & security tests",
        [sys.executable, "-m", "unittest", "discover", "-s", "backend/tests", "-v"],
        ROOT,
    )
    run_step("Frontend strict TypeScript check", [npm, "run", "typecheck"], FRONTEND)
    run_step("Frontend i18n, formatting, API & accessibility tests", [npm, "test"], FRONTEND)
    run_step("Frontend production build", [npm, "run", "build"], FRONTEND)
    print("\nAll HisabVoice offline verification checks passed.")


if __name__ == "__main__":
    main()
