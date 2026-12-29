"""Loads config.toml into typed settings."""

from __future__ import annotations

import tomllib
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


class ConfigError(Exception):
    """config.toml is missing or has a mistake the person can fix."""


@dataclass(frozen=True)
class Route:
    """One model that can answer: a free API or the model on this computer."""

    id: str
    label: str
    base_url: str
    model: str
    key_env: str | None = None
    sentinel_key: str | None = None  # the name Sentinel saved this key under
    local: bool = False
    first_token_timeout: float = 10.0
    extra: dict[str, Any] = field(default_factory=dict)
    # The model there that can look at pictures, or several to try in turn.
    picture_model: str | list[str] | None = None
    picture_timeout: float | None = None  # how long it may take to start, when it needs longer
    picture_extra: dict[str, Any] = field(default_factory=dict)

    key_page: str = ""  # where to get a key

    def lookers(self) -> list[str]:
        one = self.picture_model
        return [one] if isinstance(one, str) else list(one or [])

    def api_key(self, env: Mapping[str, str]) -> str | None:
        return (env.get(self.key_env) or "").strip() or None if self.key_env else None

    def is_configured(self, env: Mapping[str, str]) -> bool:
        return self.key_env is None or self.api_key(env) is not None


@dataclass(frozen=True)
class Voice:
    """Settings for live calls."""

    fish_model: str = "s3-pro-free"
    listen_models: tuple[str, ...] = ("whisper-large-v3-turbo", "whisper-large-v3")
    language: str = "en"  # empty: work it out from the speech
    pause_ms: int = 700


@dataclass(frozen=True)
class Files:
    """Settings for the pictures and documents in chats."""

    cloudflare_model: str = "@cf/black-forest-labs/flux-2-klein-4b"
    nvidia_model: str = "black-forest-labs/flux-3-image-klein"
    most_mb: int = 4  # the largest file that can be shared; Vercel takes 4.5 in one request


@dataclass(frozen=True)
class Settings:
    routes: tuple[Route, ...]
    system_prompt: str
    texting: str = ""
    personality: str = "companion"
    temperature: float = 0.8
    max_tokens: int = 1024
    history_chars: int = 12000
    voice: Voice = Voice()
    files: Files = Files()


@dataclass(frozen=True)
class Places:
    config: Path
    env: Path
    personalities: tuple[Path, ...]


def find_places(package: Path, home: Path) -> Places:
    """Where settings, keys and personalities are read from.

    In a copy of the project they sit in its top folder. When started straight from GitHub there
    is no such folder, so an optional `.companion` folder in the person's home is used on top of
    what ships with the app. The current folder is never searched, because it may belong to
    another project. People added or deleted in the app are always kept in that home folder.
    """
    project = package.parents[1]
    own = home / ".companion"
    mine = own / "personalities"
    if (project / "pyproject.toml").is_file() and package.parent.name == "src":
        return Places(project / "config.toml", project / ".env", (project / "personalities", mine))
    config = own / "config.toml"
    return Places(
        config if config.is_file() else package / "default_config.toml",
        own / ".env",
        (package / "personalities", mine),
    )


def load(path: Path) -> Settings:
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigError(f"{path} not found.") from None
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"{path} is not valid TOML: {exc}") from exc
    try:
        routes = tuple(Route(**r) for r in data.get("routes", []))
        settings = Settings(
            routes=routes,
            voice=Voice(**data.get("voice", {})),
            files=Files(**data.get("files", {})),
            **data.get("chat", {}),
        )
    except TypeError as exc:
        raise ConfigError(f"{path} has a missing or misspelled setting: {exc}") from exc
    if not routes:
        raise ConfigError(f"{path} needs at least one [[routes]] block.")
    if len({r.id for r in routes}) != len(routes):
        raise ConfigError(f"{path} has two routes with the same id.")
    return settings
