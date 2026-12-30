"""TalkVerse on a server, for one person: a login, and everything kept in a database.

The rest of the app works with files and keys as it does on a computer. Here a folder that may
vanish at any time is filled from the database, and what the app changes in it is saved back
before the answer goes out. The page keeps its chats and settings in the browser as always, and
static/sync.js trades them with `/api/saved` so that every device has the same.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import tempfile
import threading
import time
from collections.abc import Callable, Mapping, MutableMapping
from dataclasses import replace
from http.cookies import CookieError, SimpleCookie
from pathlib import Path, PurePosixPath
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit

import psycopg
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, Field, StringConstraints
from starlette.concurrency import run_in_threadpool
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from companion import clock
from companion.config import find_places, load
from companion.files import write
from companion.keys import CALL_KEYS, PICTURE_KEYS
from companion.library import merged
from companion.server import STATIC, create_app
from companion.vault import Vault

log = logging.getLogger(__name__)

PASSWORD = "TALKVERSE_PASSWORD"
DATABASE = ("DATABASE_URL", "POSTGRES_URL")
SHORTEST = 12  # letters in the password, because anyone can reach the login page
STAYS = 180 * 86_400  # seconds a device stays signed in
RENEW = 30 * 86_400
TRIES = 8  # wrong passwords in 15 minutes from one address
TRIES_TOGETHER = 60
COOKIE = "__Host-talkverse"

# Needed to sign in, and to show the app's name and picture before that. Nothing here is private.
OPEN = {"/login", "/api/login", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"}
FOLDERS = ("personalities", "pictures")  # what is kept of the app's own folder
# There can be hundreds of saved pictures. A server that just started does not wait for them: each
# is an empty file until something needs it.
LATER = "file:pictures/%.jpg"
KINDS = {".toml", ".txt", ".json", ".jpg", ".jpeg", ".png", ".webp", ".svg"}
MAX_FILE = 4_200_000
SAVED = re.compile(
    r"(chats|bonds|rewards)/.{1,200}|groups|calls|status|route|theme|text-size|doodles"
    r"|enter-sends|texts-first|statuses|status-pictures|my-name|my-picture"
)
SOUND = re.compile(r"[0-9a-f-]{36}")
SOUNDS = {"audio/webm", "audio/mp4", "audio/ogg", "audio/mpeg", "audio/wav"}
HEADERS = [
    (b"x-frame-options", b"DENY"),
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"same-origin"),
]


class Lock:
    """What the password opens: the login cookies and the saved keys."""

    def __init__(self, password: str) -> None:
        # Slow on purpose, so that guessing from a stolen database takes long.
        secret = hashlib.scrypt(
            password.encode(), salt=b"talkverse online", n=2**15, r=8, p=1, maxmem=2**26, dklen=96
        )
        self._password, self._cookies, box = secret[:32], secret[32:64], secret[64:]
        self._box = AESGCM(box)

    def fits(self, password: str) -> bool:
        return hmac.compare_digest(Lock(password)._password, self._password)

    def _sign(self, until: int) -> str:
        return hmac.new(self._cookies, str(until).encode(), hashlib.sha256).hexdigest()

    def pass_for(self, now: float) -> str:
        until = int(now) + STAYS
        return f"{until}.{self._sign(until)}"

    def until(self, token: str, now: float) -> int | None:
        """When a login ends, or None if it is not one of ours or already over."""
        until, _, signature = token.partition(".")
        if not re.fullmatch(r"[0-9]{1,12}", until) or int(until) < now:
            return None
        good = hmac.compare_digest(self._sign(int(until)).encode(), signature.encode())
        return int(until) if good else None

    def close(self, name: str, value: str) -> bytes:
        nonce = os.urandom(12)
        return nonce + self._box.encrypt(nonce, value.encode(), name.encode())

    def open(self, name: str, value: bytes) -> str | None:
        """None when it was closed with another password."""
        try:
            return self._box.decrypt(value[:12], value[12:], name.encode()).decode()
        except (InvalidTag, ValueError):
            return None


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


class Shelf:
    """Keeps the folder and the keys of this server the same as the database."""

    def __init__(
        self, vault: Vault, lock: Lock, folder: Path, keys: MutableMapping[str, str]
    ) -> None:
        self._vault = vault
        self._lock = lock
        self._folder = folder
        self._keys = keys
        self._busy = threading.Lock()
        self._rev = {"file:": 0, "key:": 0}
        self._seen: dict[str, tuple[int, int]] = {}
        self._checked = 0.0

    def _files(self) -> dict[str, tuple[int, int]]:
        found = {}
        for top in FOLDERS:
            for path in (self._folder / top).rglob("*"):
                name = path.relative_to(self._folder).as_posix()
                if allowed_file(name) and path.is_file():
                    about = path.stat()
                    found[name] = (about.st_mtime_ns, about.st_size)
        return found

    def _stamp(self, name: str, rev: int) -> None:
        # Links to pictures hold the time of the file, so it is the same on every server.
        path = self._folder / name
        os.utime(path, ns=(rev * 10**9, rev * 10**9))
        self._seen[name] = (rev * 10**9, path.stat().st_size)

    def save(self) -> None:
        """Sends what the app changed in the folder to the database."""
        with self._busy:
            self._save()

    def _save(self) -> None:
        present = self._files()
        # An empty file stands for a picture that is still only in the database.
        changed = [
            name for name, about in present.items() if about[1] and self._seen.get(name) != about
        ]
        gone = [name for name in self._seen if name not in present]
        if not changed and not gone:
            return
        # A few at a time, because one message to the database should not hold every picture.
        for start in range(0, len(changed), 8):
            values = {n: (self._folder / n).read_bytes() for n in changed[start : start + 8]}
            for name, rev in self._vault.put({f"file:{n}": v for n, v in values.items()}).items():
                self._stamp(name.removeprefix("file:"), rev)
        self._vault.put({f"file:{name}": None for name in gone})
        for name in gone:
            del self._seen[name]

    def load(self, fresh: bool) -> None:
        """Gets what changed in the database. Unless it must be `fresh`, a moment ago will do."""
        with self._busy:
            if not fresh and time.monotonic() - self._checked < 3 and self._rev["file:"]:
                return
            self._save()
            for kind, take in (("file:", self._take_file), ("key:", self._take_key)):
                more = True
                while more:
                    news = self._vault.news(kind, self._rev[kind], LATER)
                    for row in news.rows:
                        value = b"" if row.held else row.value
                        take(row.name.removeprefix(kind), value, row.rev)
                    self._rev[kind], more = news.rev, news.more
            self._checked = time.monotonic()

    def _take_file(self, name: str, value: bytes | None, rev: int) -> None:
        if not allowed_file(name) or self._seen.get(name, (0, 0))[0] == rev * 10**9:
            return
        if value is None:
            (self._folder / name).unlink(missing_ok=True)
            self._seen.pop(name, None)
            return
        write(self._folder / name, value)
        self._stamp(name, rev)

    def fetch(self, path: Path) -> None:
        """Gets a picture that is not in the folder yet."""
        name = path.relative_to(self._folder).as_posix()
        if path.stat().st_size:
            return
        value = self._vault.get(f"file:{name}")
        if not value:
            raise FileNotFoundError(name)
        with self._busy:
            if name in self._seen and path.is_file() and not path.stat().st_size:
                write(path, value)
                self._stamp(name, self._seen[name][0] // 10**9)

    def _take_key(self, name: str, value: bytes | None, _: int) -> None:
        key = self._lock.open(name, value) if value else None
        if key:
            self._keys[name] = key
        else:
            self._keys.pop(name, None)

    def keep_own(self, name: str, value: str | None) -> bool:
        """Keeps a key typed in here. One that a computer sends later does not replace it."""
        if not self.keep_key(name, value):
            return False
        self._vault.put({f"own:{name}": b"1" if value else None})
        return True

    def keep_key(self, name: str, value: str | None) -> bool:
        try:
            self._vault.put({f"key:{name}": self._lock.close(name, value) if value else None})
        except psycopg.Error:
            return False
        return True


def why(problem: psycopg.Error) -> str:
    """What to tell the person when the database fails. The whole reason goes to the server's log."""
    text = " ".join(str(problem).split())
    log.error("The database failed: %s: %s", type(problem).__name__, text)
    # A free database that used up its month refuses everything until the next one.
    if re.search(r"quota|limit|exceeded", text, re.I):
        said = re.split(r"(?:ERROR|FATAL):\s*", text)[-1].split(" - host:")[0][:200]
        return f"The online database has reached a limit of its free plan. It says: {said}"
    if re.search(r"password authentication|does not exist", text, re.I):
        return "The online database refused the connection. Check its address in Vercel."
    return "The database did not answer. Try again in a moment."


def refused(problem: psycopg.Error) -> JSONResponse:
    return JSONResponse({"detail": why(problem)}, 503, headers={"Cache-Control": "no-store"})


# ---- The door ----


def cookies_of(headers: Mapping[bytes, bytes]) -> SimpleCookie:
    try:
        return SimpleCookie(headers.get(b"cookie", b"").decode("latin-1"))
    except CookieError:
        return SimpleCookie()


def same_site(headers: Mapping[bytes, bytes]) -> bool:
    """Whether a change was asked for by the app's own page, or by a program and not a browser."""
    origin = headers.get(b"origin")
    if origin is not None:
        return urlsplit(origin.decode("latin-1")).netloc.encode() == headers.get(b"host")
    return headers.get(b"sec-fetch-site", b"none") in (b"none", b"same-origin")


def cookie_header(token: str, age: int) -> str:
    return f"{COOKIE}={token}; Path=/; Max-Age={age}; HttpOnly; Secure; SameSite=Lax"


class Door:
    """Lets only the signed-in person through, to pages and files as well as to the API."""

    def __init__(self, app: ASGIApp, lock: Lock | None, shelf: Shelf | None, missing: str) -> None:
        self._app = app
        self._lock = lock
        self._shelf = shelf
        self._missing = missing

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            return await self._app(scope, receive, send)
        if scope["type"] != "http":
            return
        path, headers = scope["path"], dict(scope["headers"])
        extra = list(HEADERS)

        async def answer(message: Message) -> None:
            if message["type"] == "http.response.start":
                message = {**message, "headers": [*message["headers"], *extra]}
            await send(message)

        api = path.startswith("/api/")
        lock = self._lock
        if lock is None:
            page = HTMLResponse(NOT_READY.replace("{missing}", self._missing), 503)
            page.headers["Cache-Control"] = "no-store"
            return await page(scope, receive, answer)
        if scope["method"] not in ("GET", "HEAD") and not same_site(headers):
            return await JSONResponse({"detail": "Not from here"}, 403)(scope, receive, answer)
        if path in OPEN:
            return await self._app(scope, receive, answer)

        cookies = cookies_of(headers)
        token = cookies[COOKIE].value if COOKIE in cookies else ""
        until = lock.until(token, time.time())
        if until is None:
            no = (
                JSONResponse({"detail": "Sign in first"}, 401)
                if api
                else RedirectResponse("/login", 303)
            )
            no.headers["Cache-Control"] = "no-store"
            return await no(scope, receive, answer)
        if until - time.time() < STAYS - RENEW and path != "/api/logout":
            fresh = cookie_header(lock.pass_for(time.time()), STAYS)
            extra.append((b"set-cookie", fresh.encode()))
        if "zone" in cookies and re.fullmatch(r"-?[0-9]{1,3}", cookies["zone"].value):
            clock.ahead.set(int(cookies["zone"].value))
        straight = path.startswith(("/api/saved", "/api/sounds/", "/api/files/", "/api/moved")) or (
            scope["method"] == "GET" and path.startswith("/api/library/")
        )
        if not api or straight:
            return await self._app(scope, receive, answer)

        shelf = self._shelf
        changes = scope["method"] != "GET"
        try:
            await run_in_threadpool(shelf.load, changes)
        except psycopg.Error as problem:
            return await refused(problem)(scope, receive, answer)

        async def saved_first(message: Message) -> None:
            # The server may be stopped as soon as the answer is complete, so saving comes first.
            if message["type"] == "http.response.body" and not message.get("more_body"):
                await run_in_threadpool(shelf.save)
            await answer(message)

        await self._app(scope, receive, saved_first)


NOT_READY = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>TalkVerse is almost ready</title>
<body style="font:18px/1.6 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.2rem">
<h1>TalkVerse is almost ready</h1><p>{missing}</p>
<p>Then open <strong>Deployments</strong> in Vercel, press the three dots next to the newest one
and choose <strong>Redeploy</strong>.</p>"""


# ---- What only the online copy can do ----


class Login(BaseModel):
    password: Annotated[str, Field(max_length=500)]


class Item(BaseModel):
    name: Annotated[str, Field(max_length=210)]
    value: str | None = None
    base: Annotated[int, Field(ge=0)] = 0


class Trade(BaseModel):
    since: Annotated[int, Field(ge=0, lt=2**62)] = 0
    items: Annotated[list[Item], Field(max_length=2000)] = []
    id: Annotated[str, Field(max_length=50)] | None = None  # the database it traded with last


class NewKeys(BaseModel):
    keys: dict[str, Annotated[str, StringConstraints(pattern=r"^[\x21-\x7e]{8,500}$")]]


def online_routes(
    vault: Vault, pictures: Vault, lock: Lock, shelf: Shelf, key_names: frozenset[str]
) -> APIRouter:
    """`pictures` is a line to the database of its own, so that showing one never waits for a chat
    or an upload that is being saved."""
    api = APIRouter()

    @api.get("/login")
    def login_page() -> FileResponse:
        return FileResponse(STATIC / "login.html", headers={"Cache-Control": "no-cache"})

    @api.post("/api/login")
    def login(asked: Login, request: Request) -> Response:
        # Vercel sets this header itself, so a visitor cannot pretend to be somewhere else.
        sent = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
        who = (sent or (request.client.host if request.client else ""))[:100]
        if not vault.try_login(who, TRIES, TRIES_TOGETHER):
            raise HTTPException(429, "Too many tries. Wait 15 minutes, then try again.")
        if not lock.fits(asked.password.strip()):
            raise HTTPException(403, "That password is not right.")
        vault.forgive(who)
        answer = JSONResponse({"app": "TalkVerse"})
        answer.headers["Set-Cookie"] = cookie_header(lock.pass_for(time.time()), STAYS)
        return answer

    @api.post("/api/logout")
    def logout() -> Response:
        answer = JSONResponse({})
        answer.headers["Set-Cookie"] = cookie_header("", 0)
        return answer

    @api.post("/api/saved")
    def saved(trade: Trade) -> Response:
        if not all(SAVED.fullmatch(item.name) for item in trade.items):
            raise HTTPException(422, "Unknown name")
        # The numbers of another database mean nothing here, so that device starts over with this one.
        if trade.id is not None and trade.id != vault.id():
            return JSONResponse({"other": vault.id()}, headers={"Cache-Control": "no-store"})
        changes = {
            f"saved:{i.name}": (None if i.value is None else i.value.encode(), i.base)
            for i in trade.items
        }
        written, news = vault.trade("saved:", trade.since, changes)
        body = {
            "written": {name.removeprefix("saved:"): rev for name, rev in written.items()},
            "items": [
                {
                    "name": row.name.removeprefix("saved:"),
                    "value": None if row.value is None else row.value.decode(),
                    "rev": row.rev,
                }
                for row in news.rows
            ],
            "rev": news.rev,
            "more": news.more,
        }
        text = json.dumps(body, ensure_ascii=False)
        return Response(text, media_type="application/json", headers={"Cache-Control": "no-store"})

    def sound_name(id: str) -> str:
        if not SOUND.fullmatch(id):
            raise HTTPException(404)
        return f"sound:{id}"

    @api.put("/api/sounds/{id}", status_code=204)
    async def keep_sound(id: str, request: Request) -> None:
        name = sound_name(id)
        kind = request.headers.get("content-type", "").split(";")[0].strip()
        sound = await request.body()
        if kind not in SOUNDS or not sound or len(sound) > MAX_FILE:
            raise HTTPException(422, "Not a sound this app makes")
        await run_in_threadpool(vault.put, {name: kind.encode() + b"\n" + sound})

    @api.get("/api/sounds/{id}")
    def sound(id: str) -> Response:
        found = vault.get(sound_name(id))
        if not found:
            raise HTTPException(404)
        kind, _, data = found.partition(b"\n")
        return Response(data, media_type=kind.decode(), headers={"Cache-Control": "no-store"})

    @api.delete("/api/sounds/{id}", status_code=204)
    def drop_sound(id: str) -> None:
        vault.put({sound_name(id): None})

    # A saved picture comes straight from the database, without asking what else is new: its address
    # changes when the picture does.

    @api.get("/api/library/{person}/{picture}/{kind}")
    def saved_picture(person: str, picture: str, kind: Literal["whole", "face"]) -> Response:
        name = f"pictures/{person}/{picture}{'-face' if kind == 'face' else ''}.jpg"
        found = pictures.get(f"file:{name}") if allowed_file(name) else None
        if not found:
            raise HTTPException(404)
        headers = {"Cache-Control": "private, max-age=31536000, immutable"}
        return Response(found, media_type="image/jpeg", headers=headers)

    # Pictures and documents from chats. They only ever go out as a download, so a web page someone
    # shared can never run here.

    def file_name(id: str) -> str:
        if not SOUND.fullmatch(id):
            raise HTTPException(404)
        return f"shared:{id}"

    @api.put("/api/files/{id}", status_code=204)
    async def keep_file(id: str, request: Request) -> None:
        name = file_name(id)
        content = await request.body()
        if not content or len(content) > MAX_FILE:
            raise HTTPException(413)
        await run_in_threadpool(vault.put, {name: content})

    @api.get("/api/files/{id}")
    def one_file(id: str) -> Response:
        found = pictures.get(file_name(id))
        if not found:
            raise HTTPException(404)
        headers = {"Cache-Control": "no-store", "Content-Disposition": "attachment"}
        return Response(found, media_type="application/octet-stream", headers=headers)

    @api.delete("/api/files/{id}", status_code=204)
    def drop_file(id: str) -> None:
        vault.put({file_name(id): None})

    # ---- Moving in from a computer ----

    @api.get("/api/moved")
    def moved() -> dict:
        kinds = {"files": "file:", "sounds": "sound:", "shared": "shared:"}
        return {
            kind: [name.removeprefix(start) for name in vault.names(start)]
            for kind, start in kinds.items()
        }

    @api.put("/api/moved/keys", status_code=204)
    def take_keys(new: NewKeys) -> None:
        if not set(new.keys) <= key_names:
            raise HTTPException(422, "Unknown key")
        own = {name.removeprefix("own:") for name in vault.names("own:")}
        sent = {name: value for name, value in new.keys.items() if name not in own}
        if not all(shelf.keep_key(name, value) for name, value in sent.items()):
            raise HTTPException(503, "The keys could not be saved. Try again.")

    @api.put("/api/moved/file", status_code=204)
    async def take_file(name: str, request: Request) -> None:
        if not allowed_file(name):
            raise HTTPException(422, "Not a file this app makes")
        content = await request.body()
        if len(content) > MAX_FILE:
            raise HTTPException(413)
        if name.startswith("pictures/") and name.endswith("/library.json"):
            # Pictures saved on the phone stay, and those of the computer come with them.
            if here := await run_in_threadpool(vault.get, f"file:{name}"):
                content = merged(here, content)
        # The next request for a page gets it from the database, so many can come in quickly.
        await run_in_threadpool(vault.put, {f"file:{name}": content})

    return api


def make_app(
    environ: Mapping[str, str] = os.environ,
    folder: Path | None = None,
    make_vault: Callable[[str], Any] = Vault,
) -> FastAPI:
    package = Path(__file__).resolve().parent
    home = folder or Path(tempfile.gettempdir()) / "talkverse"
    places = find_places(package, home)
    settings = load(places.config)
    # There is no Ollama on the server.
    settings = replace(settings, routes=tuple(r for r in settings.routes if not r.local))

    password = environ.get(PASSWORD, "").strip()
    url = next((environ[name] for name in DATABASE if environ.get(name)), "")
    missing = ""
    if len(password) < SHORTEST:
        missing = (
            f"In Vercel, open <strong>Settings, Environment Variables</strong> and add "
            f"<strong>{PASSWORD}</strong> with a password of at least {SHORTEST} letters."
        )
    elif not url:
        missing = (
            "In Vercel, open <strong>Storage</strong>, create a free <strong>Neon</strong> "
            "database and connect it to this project."
        )
    if missing:
        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        app.add_middleware(Door, lock=None, shelf=None, missing=missing)
        return app

    keys: dict[str, str] = {}
    vault, lock = make_vault(url), Lock(password)
    shelf = Shelf(vault, lock, places.personalities[-1].parent, keys)
    names = {r.key_env for r in settings.routes if r.key_env}
    names |= {name for _, name, _ in (*CALL_KEYS, *PICTURE_KEYS)}
    app = create_app(
        settings,
        keys,
        places.personalities,
        "app",
        picture_source="app",
        keep_key=shelf.keep_own,
        fetch_picture=shelf.fetch,
        extra=[online_routes(vault, make_vault(url), lock, shelf, frozenset(names))],
        hosts=(),
    )
    app.add_exception_handler(psycopg.Error, lambda _, problem: refused(problem))
    app.add_middleware(Door, lock=lock, shelf=shelf, missing="")
    return app
