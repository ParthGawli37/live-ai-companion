"""One-time setup: makes `talk` a command that works in any new terminal.

The command is a small script outside Python, so it can fetch a new version before the app
starts. It follows the `fix/voice-rights-consent` branch so this installation receives the current voice-control changes and subsequent updates.
"""

from __future__ import annotations

import os
import shutil
import sys
import sysconfig
from collections.abc import Mapping
from pathlib import Path

from companion import COMMAND

REPO = "https://github.com/ParthGawli37/live-ai-companion"
BRANCH = "refs/heads/fix/voice-rights-consent"
# `companion` was the first command and keeps working. `kin` came from an earlier name.
COMMANDS = (COMMAND, "companion")
RETIRED = ("kin",)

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


def location(command: str, env: Mapping[str, str], platform: str) -> Path:
    """Where a command goes: a folder that is already on the person's PATH."""
    if platform == "win32":
        return Path(env["LOCALAPPDATA"]) / "Microsoft" / "WindowsApps" / f"{command}.cmd"
    return Path(env["HOME"]) / ".local" / "bin" / command


def is_ours(path: Path) -> bool:
    return path.is_file() and REPO.encode() in path.read_bytes()


def save(command: str, env: Mapping[str, str], platform: str) -> Path | None:
    """Writes the command, unless another program already uses that word."""
    path = location(command, env, platform)
    # uv puts this app's own environment, with a `talk` in it, at the front of PATH.
    own = Path(sysconfig.get_path("scripts"))
    folders = [f for f in env.get("PATH", "").split(os.pathsep) if f and Path(f) != own]
    other = shutil.which(command, path=os.pathsep.join(folders))
    if any(p.exists() and not is_ours(p) for p in (path, Path(other or path))):
        return None
    text, newline = (WINDOWS, "\r\n") if platform == "win32" else (UNIX, "\n")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8", newline=newline)
    path.chmod(0o755)
    return path


def install(env: Mapping[str, str] = os.environ, platform: str = sys.platform) -> list[Path]:
    """Writes every command that is free to use, the short one first."""
    saved = [path for command in COMMANDS if (path := save(command, env, platform))]
    remove_retired(env, platform)
    return saved


def remove_retired(env: Mapping[str, str], platform: str) -> None:
    """Deletes this app's old commands, once there is another one to start it with."""
    if any(is_ours(location(command, env, platform)) for command in COMMANDS):
        for path in (location(command, env, platform) for command in RETIRED):
            if is_ours(path):
                path.unlink()


def update_commands(
    env: Mapping[str, str] = os.environ, platform: str = sys.platform
) -> list[Path]:
    """Gives an earlier setup the commands added since, and removes the retired ones.

    Other existing scripts are left alone, because one of them may be running right now. Returns
    what was added.
    """
    try:
        known = [location(command, env, platform) for command in COMMANDS + RETIRED]
        if not any(is_ours(path) for path in known):
            return []
        missing = [c for c in COMMANDS if not location(c, env, platform).exists()]
        added = [path for command in missing if (path := save(command, env, platform))]
        remove_retired(env, platform)
        return added
    except (OSError, KeyError):
        return []
