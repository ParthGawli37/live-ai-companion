"""Saving what the user adds in the app."""

from __future__ import annotations

import base64
import binascii
from pathlib import Path

from fastapi import HTTPException

MAX_PICTURE = 4_000_000  # bytes; the page makes pictures much smaller than this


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
