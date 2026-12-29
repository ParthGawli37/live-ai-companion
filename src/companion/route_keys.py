"""The keys of the services that write replies, in Settings under Replies: which there are, whether
they work, and putting in another one. A whole key is never sent to the page."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, MutableMapping
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from companion import keys as key_store
from companion.config import Route, Settings
from companion.router import Router


class NewKey(BaseModel):
    key: Annotated[str, Field(max_length=500)]


def key_routes(
    settings: Settings,
    router: Router,
    env: MutableMapping[str, str],
    sources: Mapping[str, str],
    keep_key: Callable[[str, str | None], bool] | None,
) -> APIRouter:
    """`sources` says where the key of each service was found, by its label."""
    api = APIRouter(prefix="/api/route-keys")
    routes = {r.id: r for r in settings.routes if r.key_env}
    keep = keep_key or key_store.keep

    def about(route: Route) -> dict:
        key = route.api_key(env) or ""
        return {
            "id": route.id,
            "label": route.label,
            "page": route.key_page,
            "saved": bool(key),
            "ends": key[-4:] if len(key) >= 20 else "",  # to tell two keys apart
            "fixed": sources.get(route.label) == ".env",
        }

    def find(id: str) -> Route:
        if id not in routes:
            raise HTTPException(404)
        return routes[id]

    @api.get("")
    def every() -> list[dict]:
        return [about(route) for route in routes.values()]

    @api.post("/{id}/check")
    async def check(id: str, _: dict) -> dict:
        route = find(id)
        if not route.api_key(env):
            raise HTTPException(409, "There is no key yet.")
        problem = await router.check(id)
        return {"problem": problem.reason if problem else ""}

    @api.put("/{id}")
    async def save(id: str, new: NewKey) -> dict:
        route, key = find(id), new.key.strip()
        if about(route)["fixed"]:
            raise HTTPException(409, "This key is in the .env file, which comes first.")
        if not re.fullmatch(r"[\x21-\x7e]{8,500}", key):
            raise HTTPException(422, "That does not look like an API key.")
        problem = await router.check(id, key)
        if problem and problem.bad_key:
            raise HTTPException(422, f"{route.label} refused this key.")
        if not keep(route.key_env, key):
            raise HTTPException(503, "The key could not be stored. Try again.")
        env[route.key_env] = key
        return {**about(route), "problem": problem.reason if problem else ""}

    return api
