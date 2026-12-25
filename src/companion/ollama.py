"""Starts Ollama along with the companion, if it is installed and not already running."""

from __future__ import annotations

import shutil
import socket
import subprocess
from urllib.parse import urlsplit

from companion.config import Settings

DEFAULT_PORT = 11434


def listening(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(0.5)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def start(settings: Settings) -> subprocess.Popen | None:
    """Returns the process if this call started one, so the caller can stop it again."""
    uses_ollama = any(
        r.local and urlsplit(r.base_url).port == DEFAULT_PORT for r in settings.routes
    )
    program = shutil.which("ollama")
    if not uses_ollama or not program or listening(DEFAULT_PORT):
        return None
    try:
        return subprocess.Popen(
            [program, "serve"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except OSError:
        return None
