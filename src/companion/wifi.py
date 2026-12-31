"""Sharing between TalkVerse on a computer and TalkVerse Phone when both are on the same Wi-Fi.

The phone waits and the computer comes to it, because a computer's firewall usually keeps others
out. The phone has two shelves, one for each direction. What one page puts on a shelf, the other
page takes off it.

The pages lock everything they send (static/wifi-lock.js), so nothing here can read it. They also
give both sides the same secret, made from a code the person types once. Only a request signed with
it gets in from the Wi-Fi, and the secret itself is never sent.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import json
import re
import secrets
import shutil
import socket
import time
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Annotated, Literal

import httpx
import uvicorn
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

PORT = 18421
MOST = 4_000_000  # bytes in one piece; the page cuts into 3 MB
PIECES = 2000
ALONE = 300  # seconds without a word from the phone's own page, after which the door closes
AWAY = 503

Shelf = Literal["phone", "computer"]  # who it is for
Id = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Secret = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]


def at_home(address: str) -> bool:
    """Whether it is an address inside a home network, so nothing is ever sent further away."""
    try:
        ip = ipaddress.IPv4Address(address)
    except ValueError:
        return False
    return ip.is_private and not (ip.is_loopback or ip.is_link_local or ip.is_unspecified)


class Shelves:
    """At most one parcel for each side, in pieces, as files."""

    def __init__(self, folder: Path) -> None:
        self._folder = folder
        self._ready: dict[str, dict] = {}
        self._filling: dict[str, str] = {}
        self.taken: dict[str, str] = {}  # the last one each side took
        self.clear()

    def clear(self) -> None:
        shutil.rmtree(self._folder, ignore_errors=True)
        self._ready.clear()
        self._filling.clear()

    def _place(self, shelf: str, id: str, number: int) -> Path:
        return self._folder / shelf / f"{id}-{number}"

    def put(self, shelf: str, id: str, number: int, content: bytes) -> None:
        if self._filling.get(shelf) != id:  # a new parcel takes the place of the last one
            self.drop(shelf)
            self._filling[shelf] = id
        path = self._place(shelf, id, number)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)

    def finish(self, shelf: str, id: str, pieces: int) -> None:
        if self._filling.get(shelf) != id or not all(
            self._place(shelf, id, n).is_file() for n in range(pieces)
        ):
            raise HTTPException(409, "Not everything arrived. Send it again.")
        self._ready[shelf] = {"id": id, "pieces": pieces}

    def get(self, shelf: str, id: str, number: int) -> bytes:
        path = self._place(shelf, id, number)
        if self._ready.get(shelf, {}).get("id") != id or not path.is_file():
            raise HTTPException(404)
        return path.read_bytes()

    def drop(self, shelf: str) -> None:
        self._ready.pop(shelf, None)
        self._filling.pop(shelf, None)
        shutil.rmtree(self._folder / shelf, ignore_errors=True)

    def take(self, shelf: str, id: str) -> None:
        if self._ready.get(shelf, {}).get("id") == id:
            self.drop(shelf)
            self.taken[shelf] = id

    def state(self) -> dict:
        return {"waiting": dict(self._ready), "taken": dict(self.taken)}


class Pieces(BaseModel):
    pieces: Annotated[int, Field(ge=1, le=PIECES)]


async def _body(request: Request) -> bytes:
    content = bytearray()
    async for part in request.stream():
        content += part
        if len(content) > MOST:
            raise HTTPException(413)
    return bytes(content)


def shelf_routes(api: APIRouter, shelves: Shelves) -> None:
    @api.get("/shelves")
    def state() -> dict:
        return shelves.state()

    @api.put("/shelves/{shelf}/{id}/{number}", status_code=204)
    async def put(
        shelf: Shelf,
        id: Id,
        number: Annotated[int, Field(ge=0, lt=PIECES)],
        request: Request,
    ) -> None:
        await run_in_threadpool(shelves.put, shelf, id, number, await _body(request))

    @api.post("/shelves/{shelf}/{id}", status_code=204)
    def finish(shelf: Shelf, id: Id, pieces: Pieces) -> None:
        shelves.finish(shelf, id, pieces.pieces)

    @api.get("/shelves/{shelf}/{id}/{number}")
    def get(shelf: Shelf, id: Id, number: Annotated[int, Field(ge=0, lt=PIECES)]) -> Response:
        return Response(
            shelves.get(shelf, id, number),
            media_type="application/octet-stream",
            headers={"Cache-Control": "no-store"},
        )

    @api.delete("/shelves/{shelf}/{id}", status_code=204)
    def take(shelf: Shelf, id: Id) -> None:
        shelves.take(shelf, id)


# ---- Who may come in ----


def _sign(secret: str, *words: str) -> str:
    return hmac.new(bytes.fromhex(secret), "\n".join(words).encode(), hashlib.sha256).hexdigest()


class Guard:
    """Only lets signed requests through. `visit` is new each time the door opens, so that a request
    somebody recorded is of no use another day."""

    def __init__(self, app, secret: str, visit: str, seen: Callable[[], None]) -> None:
        self._app, self._secret, self._visit, self._seen = app, secret, visit, seen

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            if scope["type"] == "lifespan":
                await self._app(scope, receive, send)
            return
        request = Request(scope, receive)
        path = request.url.path
        if path == "/hello" and request.method == "GET":
            ask = request.query_params.get("ask", "")
            if not re.fullmatch(r"[0-9a-f]{32}", ask):
                return await Response(status_code=404)(scope, receive, send)
            answer = {"visit": self._visit, "proof": _sign(self._secret, "hello", ask, self._visit)}
            return await _json(answer)(scope, receive, send)
        digest = request.headers.get("x-content", "")
        right = _sign(self._secret, self._visit, request.method, path, digest)
        if not hmac.compare_digest(right, request.headers.get("x-sign", "")):
            return await Response(status_code=401)(scope, receive, send)
        try:
            content = await _body(request)
        except HTTPException as exc:
            return await Response(status_code=exc.status_code)(scope, receive, send)
        if hashlib.sha256(content).hexdigest() != digest:
            return await Response(status_code=401)(scope, receive, send)
        self._seen()

        async def again() -> dict:
            return {"type": "http.request", "body": content, "more_body": False}

        await self._app(scope, again, send)


def _json(what: dict) -> Response:
    return Response(json.dumps(what), media_type="application/json")


# ---- On the phone ----


class Open(BaseModel):
    secret: Secret


class Host:
    """The phone's door to the Wi-Fi. It is only open while the page for sharing is."""

    def __init__(self, folder: Path, addresses: Callable[[], Iterable[str]], port: int = PORT):
        self.shelves = Shelves(folder)
        self._addresses = addresses
        self._port = port
        self._server: uvicorn.Server | None = None
        self._running: asyncio.Task | None = None
        self._secret = ""
        self._address = ""
        self._visited = 0.0
        self._looked = 0.0

    def address(self) -> str | None:
        return next((a for a in self._addresses() if at_home(a)), None)

    def looked(self) -> None:
        self._looked = time.monotonic()

    def visited(self) -> bool:
        """Whether the computer was here a moment ago."""
        return bool(self._visited) and time.monotonic() - self._visited < 8

    async def open(self, secret: str) -> str:
        address = await run_in_threadpool(self.address)
        if not address:
            await self.close()
            raise HTTPException(AWAY, "This phone is not on Wi-Fi. Connect it, then try again.")
        self.looked()
        running = self._running and not self._running.done()
        if running and (secret, address) == (self._secret, self._address):
            return address
        await self.close()
        line = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        line.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            line.bind((address, self._port))
        except OSError:
            line.close()
            raise HTTPException(
                AWAY, "Sharing could not start. Close TalkVerse and open it again."
            ) from None
        app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
        api = APIRouter()
        shelf_routes(api, self.shelves)
        app.include_router(api)
        door = Guard(app, secret, secrets.token_hex(16), self._seen)
        self._secret, self._address = secret, address
        self._server = uvicorn.Server(
            uvicorn.Config(
                door, log_level="warning", access_log=False, http="h11", ws="none", lifespan="off"
            )
        )
        self._running = asyncio.create_task(self._run(self._server, line))
        return address

    async def _run(self, server: uvicorn.Server, line: socket.socket) -> None:
        watch = asyncio.create_task(self._watch(server))
        try:
            await server._serve(sockets=[line])  # serve() would take over Ctrl+C
        finally:
            watch.cancel()
            line.close()

    async def _watch(self, server: uvicorn.Server) -> None:
        while time.monotonic() - self._looked < ALONE:
            await asyncio.sleep(5)
        server.should_exit = True

    def _seen(self) -> None:
        self._visited = time.monotonic()

    async def close(self) -> None:
        server, running = self._server, self._running
        self._server = self._running = None
        self._visited = 0.0
        if server and running:
            server.should_exit = True
            _, late = await asyncio.wait([running], timeout=3)
            if late:
                server.force_exit = True
                await asyncio.wait([running], timeout=2)


def host_routes(host: Host) -> APIRouter:
    api = APIRouter(prefix="/api/wifi")

    @api.get("")
    async def about() -> dict:
        return {"role": "phone", "address": await run_in_threadpool(host.address)}

    @api.post("/open")
    async def open_(wish: Open) -> dict:
        return {"address": await host.open(wish.secret)}

    @api.post("/close", status_code=204)
    async def close() -> None:
        await host.close()

    @api.get("/near")
    async def near() -> dict:
        host.looked()
        return {"connected": host.visited()}

    shelf_routes(api, host.shelves)
    return api


# ---- On the computer ----


def own_addresses() -> list[str]:
    found = []
    line = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        line.connect(("192.0.2.1", 9))  # sends nothing, only shows which address would be used
        found.append(line.getsockname()[0])
    except OSError:
        pass
    finally:
        line.close()
    try:
        found += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    return [a for a in dict.fromkeys(found) if at_home(a)]


class Find(BaseModel):
    secret: Secret
    # The last two numbers of its address, which are in the code.
    end: Annotated[str, Field(pattern=r"^[0-9]{1,3}\.[0-9]{1,3}$")] | None = None
    address: Annotated[str, Field(max_length=15)] = ""  # where it was the last time
    wide: bool = True  # ask everything close by too, which takes several seconds


class Visitor:
    """The computer's way to the phone."""

    def __init__(
        self,
        addresses: Callable[[], list[str]] = own_addresses,
        port: int = PORT,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._addresses, self._port = addresses, port
        # Straight to the phone: a proxy could not reach it, and must not see it.
        self._client = httpx.AsyncClient(
            transport=transport, trust_env=False, timeout=httpx.Timeout(60, connect=4)
        )
        self._there: tuple[str, str, str] | None = None  # address, secret, visit

    async def _hello(self, address: str, secret: str) -> str | None:
        """The visit when this is the phone that knows the secret."""
        ask = secrets.token_hex(16)
        try:
            answer = await self._client.get(
                f"http://{address}:{self._port}/hello", params={"ask": ask}, timeout=4
            )
            said = answer.json()
            visit, proof = str(said["visit"]), str(said["proof"])
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            return None
        return visit if hmac.compare_digest(proof, _sign(secret, "hello", ask, visit)) else None

    async def find(self, wish: Find) -> str:
        self._there = None
        near = await run_in_threadpool(self._addresses)
        last = [wish.address] if at_home(wish.address) else []
        first = list(last)
        if wish.end:
            first += [f"{'.'.join(a.split('.')[:2])}.{wish.end}" for a in near]
        first = [a for a in first if at_home(a)]
        # The phone may have another address today, so everything close by is asked.
        homes = list(dict.fromkeys(a.rsplit(".", 1)[0] for a in (*near, *last)))
        rest = [f"{home}.{n}" for home in homes for n in range(1, 255) if wish.wide]
        for some in (first, [a for a in rest if a not in first and a not in near]):
            if found := await self._first(some, wish.secret):
                return found
        raise HTTPException(
            404,
            "Your phone was not found. Check that both are on the same Wi-Fi and that the page "
            "Share over Wi-Fi is open on the phone.",
        )

    async def _first(self, addresses: list[str], secret: str) -> str | None:
        turns = asyncio.Semaphore(64)

        async def one(address: str) -> tuple[str, str | None]:
            async with turns:
                return address, await self._hello(address, secret)

        tasks = [asyncio.create_task(one(a)) for a in dict.fromkeys(addresses)]
        try:
            for done in asyncio.as_completed(tasks):
                address, visit = await done
                if visit:
                    self._there = (address, secret, visit)
                    return address
        finally:
            for task in tasks:
                task.cancel()
        return None

    async def ask(self, method: str, path: str, content: bytes, type: str) -> httpx.Response:
        for last in (False, True):
            if not self._there:
                raise HTTPException(AWAY, "Not connected to your phone.")
            address, secret, visit = self._there
            digest = hashlib.sha256(content).hexdigest()
            try:
                answer = await self._client.request(
                    method,
                    f"http://{address}:{self._port}{path}",
                    content=content,
                    headers={
                        "Content-Type": type,
                        "X-Content": digest,
                        "X-Sign": _sign(secret, visit, method, path, digest),
                    },
                )
            except httpx.HTTPError:
                raise HTTPException(AWAY, "Your phone does not answer.") from None
            if answer.status_code != 401 or last:
                break
            # The page on the phone was closed and opened again.
            fresh = await self._hello(address, secret)
            self._there = (address, secret, fresh) if fresh else None
        if answer.status_code == 401:
            raise HTTPException(AWAY, "Your phone does not know this computer any more.")
        return answer


def visitor_routes(visitor: Visitor) -> APIRouter:
    api = APIRouter(prefix="/api/wifi")

    @api.get("")
    def about() -> dict:
        return {"role": "computer"}

    @api.post("/find")
    async def find(wish: Find) -> dict:
        return {"address": await visitor.find(wish)}

    @api.api_route("/shelves{rest:path}", methods=["GET", "PUT", "POST", "DELETE"])
    async def pass_on(rest: str, request: Request) -> Response:
        if not re.fullmatch(r"(/[a-z0-9]+)*", rest):
            raise HTTPException(404)
        kind = request.headers.get("content-type", "application/octet-stream")
        answer = await visitor.ask(request.method, f"/shelves{rest}", await _body(request), kind)
        return Response(
            answer.content,
            answer.status_code,
            media_type=answer.headers.get("content-type"),
            headers={"Cache-Control": "no-store"},
        )

    return api
