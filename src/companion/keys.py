"""Finds API keys. Values are never printed or written anywhere."""

from __future__ import annotations

from collections.abc import Callable, Mapping

from companion.config import Settings

SENTINEL_SERVICE = "sentinel"
APP_SERVICE = "talkverse"  # keys saved in the app's own Settings
FISH = "FISH_API_KEY"

# Used by calls whatever the routes are: label, variable name, name in Sentinel.
CALL_KEYS = (("Groq", "GROQ_API_KEY", "groq"), ("Fish Audio", FISH, None))


def from_sentinel(name: str) -> str | None:
    """A key saved with `sentinel keys set`, from Windows Credential Manager."""
    return _read(SENTINEL_SERVICE, name)


def from_app(name: str) -> str | None:
    """A key saved in the app's Settings, kept in the same protected place."""
    return _read(APP_SERVICE, name)


def _read(service: str, name: str) -> str | None:
    import keyring

    try:
        return keyring.get_password(service, name)
    except Exception:  # Windows' own errors are not keyring errors
        return None


def keep(name: str, value: str | None) -> bool:
    """Saves a key from the app's Settings, or removes it. False if this computer cannot."""
    import keyring
    from keyring.errors import PasswordDeleteError

    try:
        if value:
            keyring.set_password(APP_SERVICE, name, value)
        else:
            keyring.delete_password(APP_SERVICE, name)
    except PasswordDeleteError:
        return True  # there was nothing to remove
    except Exception:  # Windows' own errors are not keyring errors
        return False
    return from_app(name) == value


def gather(
    settings: Settings,
    dotenv: Mapping[str, str | None],
    environ: Mapping[str, str],
    sentinel: Callable[[str], str | None] = from_sentinel,
) -> tuple[dict[str, str], dict[str, str]]:
    """Returns the keys by variable name, and where each one came from.

    The companion's own .env wins. After that the order matches Sentinel's: its saved keys, then
    Windows environment variables. A Fish Audio key saved in Settings comes right after .env.
    """
    keys: dict[str, str] = {}
    sources: dict[str, str] = {}
    wanted = [(r.label, r.key_env, r.sentinel_key) for r in settings.routes if r.key_env]
    for label, key_env, saved_as in (*wanted, *CALL_KEYS):
        if key_env in keys:
            continue
        places = (
            (".env", lambda name=key_env: dotenv.get(name)),
            ("app", lambda name=key_env: from_app(name) if name == FISH else None),
            ("Sentinel", lambda name=saved_as: sentinel(name) if name else None),
            ("environment variable", lambda name=key_env: environ.get(name)),
        )
        for source, find in places:
            if value := (find() or "").strip():
                keys[key_env] = value
                sources[label] = source
                break
    return keys, sources
