"""The local web server: one page, one streaming chat endpoint."""

from __future__ import annotations

import json
import os
import sys
import threading
import webbrowser
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

import httpx
import uvicorn
from dotenv import dotenv_values
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from companion.config import ConfigError, Settings, find_files, load
from companion.keys import gather
from companion.router import Router

STATIC = Path(__file__).parent / "static"


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: Annotated[str, Field(min_length=1, max_length=50_000)]


class ChatRequest(BaseModel):
    messages: Annotated[list[ChatMessage], Field(min_length=1, max_length=2000)]
    route: str | None = None


def create_app(settings: Settings, env: Mapping[str, str]) -> FastAPI:
    # One shared client keeps connections open between messages, so replies start sooner.
    client = httpx.AsyncClient(timeout=httpx.Timeout(30, connect=5, read=90))
    router = Router(settings, client, env)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        await client.aclose()

    app = FastAPI(title="Live AI companion", lifespan=lifespan, docs_url=None, redoc_url=None)
    # Stops other websites from reaching this server through a made-up host name.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.get("/api/routes")
    async def routes() -> list[dict]:
        return router.status()

    @app.post("/api/chat")
    async def chat(request: ChatRequest) -> StreamingResponse:
        messages = [m.model_dump() for m in request.messages]

        async def lines() -> AsyncIterator[str]:
            async for event in router.reply(messages, request.route):
                yield json.dumps(event) + "\n"

        return StreamingResponse(
            lines(), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"}
        )

    app.mount("/", StaticFiles(directory=STATIC, html=True))
    return app


def main() -> None:
    config_path, env_path = find_files(Path(__file__).resolve().parent, Path.home())
    try:
        settings = load(config_path)
    except ConfigError as exc:
        sys.exit(str(exc))
    keys, sources = gather(settings, dotenv_values(env_path), os.environ)
    for label, source in sources.items():
        print(f"{label} key found ({source})")
    if not sources:
        print("No API keys found, so only the model on this computer can answer.")
    port = int(os.environ.get("COMPANION_PORT", "8420"))
    url = f"http://127.0.0.1:{port}"
    print(f"Your companion is at {url} (press Ctrl+C to stop)")
    if not os.environ.get("COMPANION_NO_BROWSER"):
        threading.Timer(1.0, webbrowser.open, [url]).start()
    uvicorn.run(create_app(settings, keys), host="127.0.0.1", port=port, log_level="warning")
