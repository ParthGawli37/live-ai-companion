"""TalkVerse inside the Android app that needs no other computer (android/phone).

The app starts this server in its own process and shows its page. Only that page gets in: other apps
on the phone can reach 127.0.0.1 too, so every request needs a password that is new at each start.
"""

from __future__ import annotations

import asyncio
import hmac
import logging
import re
import secrets
import socket
import threading
from collections.abc import Callable, MutableMapping
from dataclasses import replace
from http.cookies import CookieError, SimpleCookie
from pathlib import Path

import uvicorn
from fastapi import APIRouter, FastAPI
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from companion import clock
from companion.config import find_places, load
from companion.github import GitHub, github_routes
from companion.github_phone import TOKEN, PhoneCopy, token_routes
from companion.server import create_app
from companion.wifi import Host, host_routes, own_addresses

# The page's storage belongs to this address, port included. Changing it would lose every chat.
PORT = 18420
COOKIE = "talkverse-app"
WIFI = ("wlan", "swlan", "ap", "softap", "eth", "rndis")  # how Android names them, best first

log = logging.getLogger(__name__)


class Door:
    def __init__(self, app: ASGIApp, password: str) -> None:
        self._app = app
        self._password = password.encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan":
            return await self._app(scope, receive, send)
        if scope["type"] != "http":
            return
        cookies = SimpleCookie()
        try:
            cookies.load(dict(scope["headers"]).get(b"cookie", b"").decode("latin-1"))
        except CookieError:
            pass
        given = cookies[COOKIE].value if COOKIE in cookies else ""
        if not hmac.compare_digest(given.encode(), self._password):
            return await JSONResponse({"detail": "Only for the app"}, 403)(scope, receive, send)
        if "zone" in cookies and re.fullmatch(r"-?[0-9]{1,3}", cookies["zone"].value):
            clock.ahead.set(int(cookies["zone"].value))
        await self._app(scope, receive, send)


def phone_routes() -> APIRouter:
    api = APIRouter(prefix="/api")

    @api.post("/saved")
    def saved(_: dict) -> dict:
        # The page asks this first. Here the app alone keeps the chats.
        return {"local": True}

    return api


def wifi_addresses() -> list[str]:
    """This phone's addresses on Wi-Fi, also when the Wi-Fi is its own hotspot. Not the ones of
    mobile data."""
    # There is a way to Java only inside the app. Of what Java gives, Python can only walk through
    # an array.
    from java.net import NetworkInterface
    from java.util import Collections

    found = []
    for way in Collections.list(NetworkInterface.getNetworkInterfaces()).toArray():
        name = str(way.getName())
        if name.startswith(WIFI) and way.isUp():
            for address in Collections.list(way.getInetAddresses()).toArray():
                found.append((name, str(address.getHostAddress())))
    best = lambda one: next(i for i, kind in enumerate(WIFI) if one[0].startswith(kind))  # noqa: E731
    return [address for _, address in sorted(found, key=best)]


def home_addresses() -> list[str]:
    try:
        return wifi_addresses()
    except Exception:  # whatever Java says, the usual way still finds it on ordinary Wi-Fi
        log.exception("Could not ask Android for its Wi-Fi address")
        return own_addresses()


def make_app(
    folder: Path,
    password: str,
    keys: MutableMapping[str, str],
    keep_key: Callable[[str, str | None], bool],
    addresses: Callable[[], list[str]] = home_addresses,
) -> FastAPI:
    """`folder` is the app's private one. `keep_key` saves a key in the phone's protected place."""
    places = find_places(Path(__file__).resolve().parent, folder)
    settings = load(places.config)
    # There is no Ollama on a phone.
    settings = replace(settings, routes=tuple(r for r in settings.routes if not r.local))
    github = GitHub(
        places.personalities,
        keys,
        copy=lambda place: PhoneCopy(place, lambda: keys.get(TOKEN, "")),
    )
    host = Host(folder / "wifi-shelves", addresses)
    app = create_app(
        settings,
        keys,
        places.personalities,
        "app",
        picture_source="app",
        keep_key=keep_key,
        extra=[
            phone_routes(),
            token_routes(keys, keep_key),
            github_routes(github),
            host_routes(host),
        ],
        hosts=("127.0.0.1",),
        setup_file=True,
    )
    app.add_middleware(Door, password=password)
    return app


def start(folder: str, keys: object, wait: float = 180) -> str:
    """Called by the app (Server.java), with its Keys.java. Returns the password for the page once
    the server answers. Raises OSError when something else on the phone has the port."""
    line = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    line.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    line.bind(("127.0.0.1", PORT))
    password = secrets.token_urlsafe(32)
    saved = {str(name): str(keys.get(name)) for name in keys.names() if keys.get(name)}
    app = make_app(Path(folder), password, saved, lambda name, value: bool(keys.keep(name, value)))
    server = uvicorn.Server(
        uvicorn.Config(app, log_level="warning", access_log=False, loop="asyncio", http="h11")
    )
    ended = threading.Event()

    def run() -> None:
        try:
            asyncio.run(server.serve(sockets=[line]))
        except BaseException:
            log.exception("The server stopped")
        finally:
            ended.set()

    threading.Thread(target=run, name="talkverse", daemon=True).start()
    for _ in range(int(wait / 0.02)):
        if server.started:
            return password
        if ended.wait(0.02):
            break
    # The person can try again, which needs the port.
    server.should_exit = True
    line.close()
    raise RuntimeError("TalkVerse did not start")
