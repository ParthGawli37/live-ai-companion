"""Saving what the user adds in the app."""

from __future__ import annotations

import base64
import binascii
import re
from pathlib import Path, PurePosixPath

from fastapi import HTTPException

MAX_PICTURE = 4_000_000  # bytes; the page makes pictures much smaller than this

FOLDERS = ("personalities", "pictures")  # what is kept of the app's own folder
KINDS = {".toml", ".txt", ".json", ".jpg", ".jpeg", ".png", ".webp", ".svg"}
# What the page keeps in the browser, by the names static/sync.js gives it.
SAVED = re.compile(
    r"(chats|bonds|rewards)/.{1,200}|groups|calls|status|route|theme|text-size|doodles"
    r"|enter-sends|texts-first|statuses|status-pictures|my-name|my-picture"
)
SOUND = re.compile(r"[0-9a-f-]{36}")  # the id of a voice message or a shared file
SOUNDS = {"audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav"}


def allowed_file(name: str) -> bool:
    path = PurePosixPath(name)
    parts = path.parts
    return (
        2 <= len(parts) <= 3
        and str(path) == name
        and parts[0] in FOLDERS
        and path.suffix.lower() in KINDS
        and not any(p.startswith((".", "_new-")) or re.search(r"[\\:\x00-\x1f]", p) for p in parts)
    )


def write(path: Path, content: bytes) -> None:
    """Replaces a file in one step, so a crash never leaves half of one."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fresh = path.with_name(f"_new-{path.name}")
    fresh.write_bytes(content)
    fresh.replace(path)


def decode_picture(text: str) -> bytes:
    try:
        image = base64.b64decode(text, validate=True)
    except (binascii.Error, ValueError):
        image = b""
    if not image.startswith(b"\xff\xd8\xff") or len(image) > MAX_PICTURE:
        raise HTTPException(422, "That picture could not be used. Try another one.")
    return image
