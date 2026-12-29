"""Moves TalkVerse from this computer to the online copy.

The page sends the chats, settings and voice messages, which only the browser has. The API keys,
contacts and pictures are added here, so a key goes straight from this computer to the online copy
and never through the page.
"""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Annotated
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from companion.files import write

MARK = '<meta name="application-name" content="TalkVerse">'
FOLDERS = ("personalities", "pictures")
IMAGES = {".jpg", ".jpeg", ".png", ".webp", ".svg"}
MOST = 4_200_000  # bytes in one file; the host takes no more


class Destination(BaseModel):
    address: Annotated[str, Field(min_length=1, max_length=300)]
    password: Annotated[str, Field(min_length=1, max_length=500)]


class Items(BaseModel):
    since: Annotated[int, Field(ge=0, lt=2**62)] = 0
    items: Annotated[list[dict], Field(max_length=2000)]


class Open(BaseModel):
    online: bool


def tidy(address: str) -> str:
    """https and the host, whatever part of the address was pasted."""
    address = address.strip()
    parts = urlsplit(address if "://" in address else f"https://{address}")
    try:
        local = parts.hostname in ("127.0.0.1", "localhost")
    except ValueError:
        local = False
    if not parts.hostname or parts.username or (parts.scheme != "https" and not local):
        raise HTTPException(422, "Paste the address of your TalkVerse, as in my-app.vercel.app.")
    return f"{parts.scheme}://{parts.netloc}"


class Mover:
    """`note` is the file that says where the online copy is, once `talk` should open that one."""

    def __init__(self, note: Path, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._note = note
        self._transport = transport
        self._keys: Mapping[str, str] = {}
        self._folder: Path | None = None
        self._online: httpx.AsyncClient | None = None

    def has(self, keys: Mapping[str, str], folder: Path) -> None:
        self._keys, self._folder = keys, folder

    def address(self) -> str | None:
        try:
            address = self._note.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError):
            return None
        return address if address.startswith(("https://", "http://127.0.0.1:")) else None

    async def ask(self, method: str, path: str, **what: object) -> httpx.Response:
        if self._online is None:
            raise HTTPException(409, "Connect to the online TalkVerse first.")
        try:
            answer = await self._online.request(method, path, **what)
        except httpx.HTTPError:
            raise HTTPException(502, "The online TalkVerse did not answer. Try again.") from None
        if answer.is_success:
            return answer
        try:
            reason = answer.json()["detail"]
        except (ValueError, KeyError, TypeError):
            reason = None
        if not isinstance(reason, str):
            reason = f"The online TalkVerse refused it ({answer.status_code})."
        raise HTTPException(502, reason)

    async def connect(self, to: Destination) -> dict:
        """Signs in and sends the keys. Returns the names of what is still to be sent: `first` has
        the contacts, then `pictures`, and `last` the lists that belong to those pictures."""
        address = tidy(to.address)
        await self.close()
        self._online = httpx.AsyncClient(
            base_url=address, timeout=60, transport=self._transport, follow_redirects=False
        )
        # The password only goes to a page that says it is this app.
        try:
            page = await self._online.get("/login")
        except httpx.HTTPError:
            raise HTTPException(502, "Nothing answered at that address. Check it.") from None
        if page.status_code == 503 and "TalkVerse is almost ready" in page.text:
            raise HTTPException(
                502, "It is not set up yet. Open the address to see what is missing."
            )
        if page.status_code != 200 or MARK not in page.text:
            raise HTTPException(502, "That address is not your TalkVerse. Copy it from Vercel.")
        await self.ask("POST", "/api/login", json={"password": to.password})
        keys = {name: key for name, key in self._keys.items() if key}
        if keys:
            await self.ask("PUT", "/api/moved/keys", json={"keys": keys})
        there = (await self.ask("GET", "/api/moved")).json()
        # What is online already may be newer.
        # The lists of saved pictures always go, because the online copy adds what it does not have.
        known = {n for n in there["files"] if not n.endswith("/library.json")}
        files = {n: p for n, p in self._files().items() if n not in known}
        fits = [name for name, path in files.items() if path.stat().st_size <= MOST]
        pictures = [name for name in fits if files[name].suffix.lower() in IMAGES]
        others = [name for name in fits if name not in set(pictures)]
        return {
            "address": address,
            "keys": len(keys),
            "first": [name for name in others if name.startswith("personalities/")],
            "pictures": pictures,
            "last": [name for name in others if name.startswith("pictures/")],
            "too_big": len(files) - len(fits),
            "sounds": there.get("sounds", []),
            "shared": there.get("shared", []),
        }

    async def send_file(self, name: str) -> None:
        path = self._files().get(name)
        if path is None:
            raise HTTPException(404)
        content = await run_in_threadpool(path.read_bytes)
        await self.ask("PUT", "/api/moved/file", params={"name": name}, content=content)

    def _files(self) -> dict[str, Path]:
        if self._folder is None:
            return {}
        return {
            path.relative_to(self._folder).as_posix(): path
            for top in FOLDERS
            for path in sorted((self._folder / top).rglob("*"))
            if path.is_file()
            and path.suffix.lower() in {".toml", ".txt", ".json", *IMAGES}
            and not path.name.startswith((".", "_new-"))
        }

    async def close(self) -> None:
        if self._online is not None:
            await self._online.aclose()
        self._online = None

    def open_online(self, online: bool) -> None:
        if not online:
            self._note.unlink(missing_ok=True)
        elif self._online is not None:
            write(self._note, str(self._online.base_url).rstrip("/").encode())
        else:
            raise HTTPException(409, "Connect to the online TalkVerse first.")


def move_routes(mover: Mover) -> APIRouter:
    """Everything here changes something with JSON, PUT or DELETE, which browsers do not let other
    websites send."""
    api = APIRouter(prefix="/api")

    @api.post("/saved")
    def saved(_: dict) -> dict:
        # The page asks this first. On a computer the browser alone keeps the chats.
        return {"local": True}

    @api.get("/online")
    def online() -> dict:
        return {"address": mover.address()}

    @api.post("/online/connect")
    async def connect(to: Destination) -> dict:
        return await mover.connect(to)

    @api.post("/online/saved")
    async def send_saved(new: Items) -> dict:
        # The answer says what another device wrote there first, for the page to combine.
        return (await mover.ask("POST", "/api/saved", json=new.model_dump())).json()

    @api.put("/online/own", status_code=204)
    async def send_own(name: str) -> None:
        await mover.send_file(name)

    @api.put("/online/sounds/{id}", status_code=204)
    async def send_sound(id: str, request: Request) -> None:
        kind = {"Content-Type": request.headers.get("content-type", "")}
        await mover.ask("PUT", f"/api/sounds/{id}", content=await request.body(), headers=kind)

    @api.put("/online/files/{id}", status_code=204)
    async def send_file(id: str, request: Request) -> None:
        await mover.ask("PUT", f"/api/files/{id}", content=await request.body())

    @api.put("/online", status_code=204)
    def choose(chosen: Open) -> None:
        mover.open_online(chosen.online)

    return api
