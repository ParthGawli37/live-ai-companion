"""Streams a reply from any OpenAI-compatible chat API."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import httpx

from companion.config import Route

Message = dict[str, str]


class RouteError(Exception):
    """A route could not answer. `cooldown` is how long to leave it alone, in seconds."""

    def __init__(self, reason: str, cooldown: float) -> None:
        super().__init__(reason)
        self.reason = reason
        self.cooldown = cooldown


def _retry_after(response: httpx.Response) -> float:
    try:
        return min(max(float(response.headers["retry-after"]), 1.0), 3600.0)
    except (KeyError, ValueError):
        return 60.0


def _http_error(response: httpx.Response, route: Route) -> RouteError:
    status = response.status_code
    if status == 429:
        return RouteError("free limit reached", _retry_after(response))
    if status in (401, 403):
        return RouteError("key was refused", 600)
    if status == 404:
        if route.local:
            return RouteError(f"model not installed, run: ollama pull {route.model}", 10)
        return RouteError(f"model {route.model} not found", 600)
    if status >= 500:
        return RouteError("service is having trouble", 30)
    return RouteError(f"request was rejected ({status})", 60)


async def stream_reply(
    client: httpx.AsyncClient,
    route: Route,
    api_key: str | None,
    messages: list[Message],
    *,
    temperature: float,
    max_tokens: int,
) -> AsyncIterator[str]:
    """Yields the reply piece by piece. Raises RouteError if the route fails at any point."""
    body: dict[str, Any] = {
        "model": route.model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
        **route.extra,
    }
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    url = route.base_url.rstrip("/") + "/chat/completions"
    try:
        async with client.stream("POST", url, json=body, headers=headers) as response:
            if response.status_code != 200:
                raise _http_error(response, route)
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                payload = line[5:].strip()
                if payload == "[DONE]":
                    return
                chunk = json.loads(payload)
                if chunk.get("error"):
                    raise RouteError("service is having trouble", 30)
                for choice in chunk.get("choices") or []:
                    if text := (choice.get("delta") or {}).get("content"):
                        yield text
    except httpx.ConnectError as exc:
        reason = "Ollama is not running" if route.local else "could not connect"
        raise RouteError(reason, 5 if route.local else 30) from exc
    except httpx.TimeoutException as exc:
        raise RouteError("stopped responding", 30) from exc
    except httpx.HTTPError as exc:
        raise RouteError("connection dropped", 30) from exc
    except (json.JSONDecodeError, AttributeError) as exc:
        raise RouteError("sent a reply that could not be read", 60) from exc
