"""One-time setup: makes `companion` a command that works in any new terminal.

The command is a small script outside Python, so it can fetch a new version before the app
starts. It follows the `live` branch, which always holds the version meant for everyday use.
"""

from __future__ import annotations

import os
import sys
from collections.abc import Mapping
from pathlib import Path

REPO = "https://github.com/ParthGawli37/live-ai-companion"
BRANCH = "refs/heads/live"

# The newest commit is looked up first and then started by its exact id. uv can start an exact
# version it already has without internet, which it cannot do for a branch. The id is saved only
# once that version has been fetched and runs, so a bad download never replaces a working one.
WINDOWS = f"""\
@echo off
setlocal
set GIT_TERMINAL_PROMPT=0
set "HERE=%LOCALAPPDATA%\\live-ai-companion"
set "NEW="
set "NOW="
if not exist "%HERE%" mkdir "%HERE%"
if exist "%HERE%\\version.txt" set /p NOW=<"%HERE%\\version.txt"
if /i "%~1"=="--no-update" goto run
for /f "tokens=1" %%i in ('git ls-remote {REPO} {BRANCH} 2^>nul') do set "NEW=%%i"
if not defined NEW echo Could not check for updates.
if not defined NEW goto run
if "%NEW%"=="%NOW%" goto run
echo Getting the newest version...
call uvx -q --from git+{REPO}@%NEW% companion --version >nul
if errorlevel 1 goto failed
>"%HERE%\\version.txt" echo %NEW%
set "NOW=%NEW%"
goto run
:failed
echo The update did not work, so nothing was changed.
:run
if not defined NOW echo Nothing is installed yet. Connect to the internet and try again.
if not defined NOW exit /b 1
uvx -q --from git+{REPO}@%NOW% companion %*
"""

UNIX = f"""\
#!/bin/sh
export GIT_TERMINAL_PROMPT=0
here="$HOME/.local/share/live-ai-companion"
mkdir -p "$here"
now=$(cat "$here/version.txt" 2>/dev/null)
if [ "$1" != "--no-update" ]; then
  new=$(git ls-remote {REPO} {BRANCH} 2>/dev/null | cut -f1)
  if [ -z "$new" ]; then
    echo "Could not check for updates."
  elif [ "$new" != "$now" ]; then
    echo "Getting the newest version..."
    if uvx -q --from "git+{REPO}@$new" companion --version >/dev/null; then
      echo "$new" > "$here/version.txt"
      now=$new
    else
      echo "The update did not work, so nothing was changed."
    fi
  fi
fi
if [ -z "$now" ]; then
  echo "Nothing is installed yet. Connect to the internet and try again."
  exit 1
fi
exec uvx -q --from "git+{REPO}@$now" companion "$@"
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
