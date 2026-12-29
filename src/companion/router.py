"""Chooses which route answers, and moves on quickly when one can't."""

from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator, Callable, Collection, Mapping
from contextlib import aclosing
from dataclasses import replace
from typing import Any

import httpx

from companion.config import Route, Settings
from companion.providers import Message, RouteError, stream_reply

Event = dict[str, Any]


class NoAnswer(Exception):
    """No route could answer. The message is shown to the person."""


def recent(messages: list[Message], limit: int) -> list[Message]:
    """The newest messages that fit in `limit` characters, starting with the person's own.

    The latest message is always kept, however long it is.
    """
    kept: list[Message] = []
    used = 0
    for message in reversed(messages):
        used += len(message["content"])
        if kept and used > limit:
            break
        kept.append(message)
    kept.reverse()
    while len(kept) > 1 and kept[0]["role"] != "user":
        kept.pop(0)
    return kept


class Router:
    def __init__(
        self,
        settings: Settings,
        client: httpx.AsyncClient,
        env: Mapping[str, str],
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._settings = settings
        self._client = client
        self._env = env
        self._clock = clock
        self._resting: dict[str, tuple[float, str]] = {}

    def _rest_reason(self, route: Route) -> str | None:
        until, reason = self._resting.get(route.id, (0.0, ""))
        return reason if until > self._clock() else None

    def status(self) -> list[Event]:
        return [
            {
                "id": r.id,
                "label": r.label,
                "model": r.model,
                "local": r.local,
                "configured": r.is_configured(self._env),
                "key_env": r.key_env,
                "resting": self._rest_reason(r),
            }
            for r in self._settings.routes
        ]

    def is_local(self, choice: str | None) -> bool:
        """Whether this choice keeps everything on this computer."""
        return any(r.id == choice and r.local for r in self._settings.routes)

    def _order(self, choice: str | None) -> list[Route]:
        """The chosen route first, then the others as backup.

        Choosing a local route means "keep this on my computer", so it never falls back to a
        cloud service.
        """
        routes = list(self._settings.routes)
        chosen = next((r for r in routes if r.id == choice), None)
        if chosen is None:
            return routes
        if chosen.local:
            return [chosen]
        return [chosen, *(r for r in routes if r is not chosen)]

    async def reply(
        self,
        messages: list[Message],
        choice: str | None = None,
        *,
        system: str | None = None,
        temperature: float | None = None,
        max_tokens: int | None = None,
        patience: float = 1,
        picture: str | None = None,
        skip: Collection[str] = (),
    ) -> AsyncIterator[Event]:
        """Yields events: `switch` (moving on), `start`, `token`, then `done` or `error`.

        `picture` is a data address to look at with the last message. Only routes that can see are
        asked then. `patience` stretches how long a route may take to start.
        Routes whose id is in `skip` are left out.
        """
        started = self._clock()
        prompt = [
            {"role": "system", "content": system or self._settings.system_prompt.strip()},
            *recent(messages, self._settings.history_chars),
        ]
        if picture:
            question = {"type": "text", "text": prompt[-1]["content"]}
            shown = {"type": "image_url", "image_url": {"url": picture}}
            prompt[-1] = {"role": "user", "content": [question, shown]}
        failures: list[str] = []
        for route in self._order(choice):
            if not route.is_configured(self._env):
                continue
            if picture:
                if not route.picture_model:
                    continue
                # Rests apart from the chat, which another model may still answer.
                route = replace(
                    route,
                    id=f"{route.id}:pictures",
                    model=route.picture_model,
                    extra=route.picture_extra,
                )
            if route.id in skip:
                continue
            # A route the person picked by hand is always tried, even if it failed recently.
            by_hand = route.id.removesuffix(":pictures") == choice
            if not by_hand and (reason := self._rest_reason(route)):
                failures.append(f"{route.label}: {reason}")
                continue

            speaking = False
            stream = stream_reply(
                self._client,
                route,
                route.api_key(self._env),
                prompt,
                temperature=self._settings.temperature if temperature is None else temperature,
                max_tokens=max_tokens or self._settings.max_tokens,
            )
            try:
                async with aclosing(stream):
                    try:
                        async with asyncio.timeout(route.first_token_timeout * patience):
                            first = await anext(stream)
                    except TimeoutError:
                        raise RouteError("too slow to start", 30) from None
                    except StopAsyncIteration:
                        raise RouteError("sent an empty reply", 30) from None
                    speaking = True
                    self._resting.pop(route.id, None)
                    wait_ms = round((self._clock() - started) * 1000)
                    yield {
                        "type": "start",
                        "route": route.id,
                        "label": route.label,
                        "wait_ms": wait_ms,
                    }
                    yield {"type": "token", "text": first}
                    async for text in stream:
                        yield {"type": "token", "text": text}
                yield {"type": "done"}
                return
            except RouteError as exc:
                self._resting[route.id] = (self._clock() + exc.cooldown, exc.reason)
                if speaking:
                    # Another model would not continue the same sentence, so stop honestly.
                    yield {
                        "type": "error",
                        "message": f"{route.label} stopped part-way ({exc.reason}). "
                        "Send your message again to use another route.",
                    }
                    return
                failures.append(f"{route.label}: {exc.reason}")
                yield {
                    "type": "switch",
                    "route": route.id,
                    "label": route.label,
                    "reason": exc.reason,
                }

        if failures:
            message = "Nothing could answer. " + ". ".join(failures) + "."
        elif picture:
            message = "None of your services can look at pictures."
        else:
            message = (
                "No API keys found. Save one in Sentinel or add it to the .env file, "
                "then restart the companion."
            )
        yield {"type": "error", "message": message}

    async def answer(
        self,
        messages: list[Message],
        choice: str | None = None,
        *,
        good: Callable[[str], bool] | None = None,
        **how: Any,
    ) -> str:
        """The whole reply at once. Raises NoAnswer with the reason when there is none.

        With `good`, a route that stops part-way or whose reply is not good is left for the next.
        """
        skip: set[str] = set()
        while True:
            said, route, problem = [], None, ""
            async for event in self.reply(messages, choice, skip=skip, **how):
                if event["type"] == "error":
                    problem = event["message"]
                elif event["type"] == "start":
                    route = event["route"]
                elif event["type"] == "token":
                    said.append(event["text"])
            text = "".join(said).strip()
            if not problem and (good is None or good(text)):
                return text
            if good is None or route is None:
                raise NoAnswer("Nothing gave a usable answer." if skip else problem)
            skip.add(route)
