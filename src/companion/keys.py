"""Finds API keys. Values are never printed or written anywhere."""

from __future__ import annotations

from collections.abc import Callable, Mapping

from companion.config import Settings

SENTINEL_SERVICE = "sentinel"

# Used by calls whatever the routes are: label, variable name, name in Sentinel.
CALL_KEYS = (("Groq", "GROQ_API_KEY", "groq"), ("Fish Audio", "FISH_API_KEY", None))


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
    """Returns the keys by variable name, and where each one came from.

    The companion's own .env wins. After that the order matches Sentinel's: its saved keys, then
    Windows environment variables.
    """
    keys: dict[str, str] = {}
    sources: dict[str, str] = {}
    wanted = [(r.label, r.key_env, r.sentinel_key) for r in settings.routes if r.key_env]
    for label, key_env, saved_as in (*wanted, *CALL_KEYS):
        if key_env in keys:
            continue
        places = (
            (".env", lambda name=key_env: dotenv.get(name)),
            ("Sentinel", lambda name=saved_as: sentinel(name) if name else None),
            ("environment variable", lambda name=key_env: environ.get(name)),
        )
        for source, find in places:
            if value := (find() or "").strip():
                keys[key_env] = value
                sources[label] = source
                break
    return keys, sources
