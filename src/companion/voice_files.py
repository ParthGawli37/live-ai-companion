"""The sound of voice messages, each made once and kept as a file.

The page asks for a message by its id. If the page goes away while Fish Audio is still speaking, the
file is finished anyway and is there when the page asks again.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")


class VoiceFiles:
    def __init__(self, folder: Path) -> None:
        self._folder = folder
        self._making: dict[str, asyncio.Task[bytes]] = {}

    def path(self, id: str) -> Path:
        if not ID.fullmatch(id):
            raise HTTPException(422, "Not the id of a voice message")
        return self._folder / f"{id}.mp3"

    async def get(self, id: str, make: Callable[[], Awaitable[bytes]]) -> bytes:
        """The saved sound, or the one that `make` gives, which is then saved."""
        path = self.path(id)
        if path.is_file():
            return path.read_bytes()
        task = self._making.get(id)
        if not task:
            task = self._making[id] = asyncio.create_task(self._make(path, make))
            task.add_done_callback(lambda done: self._ended(id, done))
        return await asyncio.shield(task)

    async def _make(self, path: Path, make: Callable[[], Awaitable[bytes]]) -> bytes:
        sound = await make()
        self._folder.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        part.write_bytes(sound)
        part.replace(path)
        return sound

    def _ended(self, id: str, task: asyncio.Task[bytes]) -> None:
        del self._making[id]
        if not task.cancelled():
            task.exception()  # whoever asked was told, if they are still there


def voice_file_routes(files: VoiceFiles) -> APIRouter:
    api = APIRouter(prefix="/api/voice-files")

    @api.get("/{id}")
    def sound(id: str) -> FileResponse:
        path = files.path(id)
        if not path.is_file():
            raise HTTPException(404)
        return FileResponse(path, media_type="audio/mpeg")

    @api.delete("/{id}", status_code=204)
    def delete(id: str) -> None:
        files.path(id).unlink(missing_ok=True)

    return api
