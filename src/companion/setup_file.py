"""The keys for a setup file, which brings everything from one device to another (static/backup.js).

The page locks them with the person's password before they go into the file. The online copy does
not have these routes: its keys never leave the server.
"""

from __future__ import annotations

from collections.abc import Callable, MutableMapping
from typing import Annotated

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StringConstraints

from companion import keys as key_store
from companion.config import Settings

PAIR = {
    key_store.CLOUDFLARE_ACCOUNT,
    key_store.CLOUDFLARE_TOKEN,
}  # one is of no use without the other


class SetupKeys(BaseModel):
    keys: dict[str, Annotated[str, StringConstraints(pattern=r"^[\x21-\x7e]{8,500}$")]]


def setup_routes(
    settings: Settings,
    env: MutableMapping[str, str],
    keep_key: Callable[[str, str | None], bool] | None,
    took: Callable[[set[str]], None],
) -> APIRouter:
    """`took` hears which keys are new here."""
    api = APIRouter(prefix="/api/setup-keys")
    keep = keep_key or key_store.keep
    labels = {r.key_env: r.label for r in settings.routes if r.key_env}
    labels |= {name: label for label, name, _ in (*key_store.CALL_KEYS, *key_store.PICTURE_KEYS)}

    # Not a GET, and with a body, so that nothing can ask for it by accident.
    @api.post("/read")
    def read(_: dict) -> JSONResponse:
        keys = {name: env[name] for name in labels if env.get(name)}
        return JSONResponse({"keys": keys}, headers={"Cache-Control": "no-store"})

    @api.put("")
    def bring(new: SetupKeys) -> dict:
        """A key that is here already stays."""
        here = {name for name in labels if env.get(name)}
        if not here >= PAIR and new.keys.keys() >= PAIR:
            here -= PAIR
        added, kept, failed = set(), [], []
        for name, value in new.keys.items():
            if name not in labels:
                continue
            if name in here:
                if env[name] != value:
                    kept.append(labels[name])
            elif keep(name, value):
                env[name] = value
                added.add(name)
            else:
                failed.append(labels[name])
        took(added)
        if failed and not added:
            raise HTTPException(503, "The keys could not be stored here.")
        return {
            "added": sorted(labels[n] for n in added if n != key_store.CLOUDFLARE_ACCOUNT),
            "kept": sorted(kept),
            "failed": sorted(failed),
        }

    return api
