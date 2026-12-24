"""Finds API keys. Values are never printed or written anywhere."""

from __future__ import annotations

from collections.abc import Callable, Mapping

from companion.config import Settings

SENTINEL_SERVICE = "sentinel"


def from_sentinel(name: str) -> str | None:
    """A key saved with `sentinel keys set`, from Windows Credential Manager."""
    import keyring
    from keyring.errors import KeyringError

    try:
        return keyring.get_password(SENTINEL_SERVICE, name)
    except KeyringError:
        return None


def gather(
    settings: Settings,
    dotenv: Mapping[str, str | None],
    environ: Mapping[str, str],
    sentinel: Callable[[str], str | None] = from_sentinel,
) -> tuple[dict[str, str], dict[str, str]]:
    """Returns the keys by variable name, and where each route's key came from.

    The companion's own .env wins. After that the order matches Sentinel's: its saved keys, then
    Windows environment variables.
    """
    keys: dict[str, str] = {}
    sources: dict[str, str] = {}
    for route in settings.routes:
        if not route.key_env:
            continue
        places = (
            (".env", lambda name=route.key_env: dotenv.get(name)),
            ("Sentinel", lambda name=route.sentinel_key: sentinel(name) if name else None),
            ("environment variable", lambda name=route.key_env: environ.get(name)),
        )
        for source, find in places:
            if value := (find() or "").strip():
                keys[route.key_env] = value
                sources[route.label] = source
                break
    return keys, sources
