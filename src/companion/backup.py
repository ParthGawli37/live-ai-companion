"""The contacts and saved pictures of the app's own folder, for a backup file and back.

The page makes the file, because only the browser has the chats (static/backup.js). API keys are
never in it.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from pathlib import Path, PurePosixPath

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from companion.files import write
from companion.library import merged

FOLDERS = ("personalities", "pictures")
IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".svg"}
KINDS = {".toml", ".txt", ".json", *IMAGES}
MOST = 4_200_000  # bytes in one file, as in online.py

log = logging.getLogger(__name__)


def allowed(name: str) -> bool:
    path = PurePosixPath(name)
    return (
        2 <= len(path.parts) <= 3
        and str(path) == name
        and path.parts[0] in FOLDERS
        and path.suffix.lower() in KINDS
        and not any(
            p.startswith((".", "_new-")) or re.search(r"[\\:\x00-\x1f]", p) for p in path.parts
        )
    )


def backup_routes(folder: Path | None, fetch: Callable[[Path], None] = lambda _: None) -> APIRouter:
    """`folder` is the app's own. `fetch` gets a picture that is not in it yet (see online.py)."""
    api = APIRouter(prefix="/api/backup")

    def names() -> list[str]:
        if folder is None:
            return []
        found = [
            path.relative_to(folder).as_posix()
            for top in FOLDERS
            for path in sorted((folder / top).rglob("*"))
            if path.is_file()
        ]
        # The lists of pictures go last, so that they never name one that is not there yet.
        return sorted(filter(allowed, found), key=lambda name: name.endswith("/library.json"))

    @api.get("")
    def every() -> list[str]:
        return names()

    @api.get("/file")
    def one(name: str) -> Response:
        if name not in names():
            raise HTTPException(404)
        path = folder / name
        if path.suffix.lower() in IMAGES:
            try:
                fetch(path)
            except Exception:  # whatever keeps it away, the rest of the backup goes on
                log.warning("A picture is missing in the backup: %s", name)
                raise HTTPException(404) from None
        return Response(
            path.read_bytes(),
            media_type="application/octet-stream",
            headers={"Cache-Control": "no-store", "Content-Disposition": "attachment"},
        )

    @api.put("/file")
    async def bring(name: str, request: Request) -> dict:
        """What is here already stays, but two lists of someone's pictures become one."""
        if folder is None or not allowed(name):
            raise HTTPException(422, "Not a file this app makes")
        content = await request.body()
        if not content or len(content) > MOST:
            raise HTTPException(413)
        return {"added": await run_in_threadpool(_bring, folder / name, name, content)}

    return api


def _bring(path: Path, name: str, content: bytes) -> bool:
    if path.is_file():
        if not (name.startswith("pictures/") and name.endswith("/library.json")):
            return False
        content = merged(path.read_bytes(), content)
    write(path, content)
    return True
