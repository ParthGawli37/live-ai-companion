"""One-time setup: makes `companion` a command that works in any new terminal.

The command is a small script outside Python, so it can fetch a new version before the app
starts. It follows the `live` branch, which always holds the version meant for everyday use.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Mapping
from pathlib import Path

SOURCE = "git+https://github.com/ParthGawli37/live-ai-companion@live"
UPDATE = f"uvx -q --refresh-package live-ai-companion --from {SOURCE} companion --version"
RUN = f"uvx -q --from {SOURCE} companion"
OFFLINE = "Could not check for updates. Starting the version already on this computer."

WINDOWS = f"""\
@echo off
setlocal
set GIT_TERMINAL_PROMPT=0
if /i "%~1"=="--no-update" goto run
echo Checking for updates...
call {UPDATE} >nul 2>nul
if errorlevel 1 echo {OFFLINE}
:run
{RUN} %*
"""

UNIX = f"""\
#!/bin/sh
export GIT_TERMINAL_PROMPT=0
if [ "$1" != "--no-update" ]; then
  echo "Checking for updates..."
  {UPDATE} >/dev/null 2>&1 || echo "{OFFLINE}"
fi
exec {RUN} "$@"
"""


def install(env: Mapping[str, str] = os.environ, platform: str = sys.platform) -> Path:
    """Writes the command into a folder that is already on the person's PATH."""
    if platform == "win32":
        folder = Path(env["LOCALAPPDATA"]) / "Microsoft" / "WindowsApps"
        path, text, newline = folder / "companion.cmd", WINDOWS, "\r\n"
    else:
        folder = Path(env["HOME"]) / ".local" / "bin"
        path, text, newline = folder / "companion", UNIX, "\n"
    folder.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline=newline)
    path.chmod(0o755)
    return path
