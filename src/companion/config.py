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

    def api_key(self, env: Mapping[str, str]) -> str | None:
        return (env.get(self.key_env) or "").strip() or None if self.key_env else None

    def is_configured(self, env: Mapping[str, str]) -> bool:
        return self.key_env is None or self.api_key(env) is not None


@dataclass(frozen=True)
class Settings:
    routes: tuple[Route, ...]
    system_prompt: str
    temperature: float = 0.8
    max_tokens: int = 1024
    history_chars: int = 12000


def load(path: Path) -> Settings:
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise ConfigError(f"{path} not found. Run the companion from the project folder.") from None
    except tomllib.TOMLDecodeError as exc:
        raise ConfigError(f"{path} is not valid TOML: {exc}") from exc
    try:
        routes = tuple(Route(**r) for r in data.get("routes", []))
        settings = Settings(routes=routes, **data.get("chat", {}))
    except TypeError as exc:
        raise ConfigError(f"{path} has a missing or misspelled setting: {exc}") from exc
    if not routes:
        raise ConfigError(f"{path} needs at least one [[routes]] block.")
    if len({r.id for r in routes}) != len(routes):
        raise ConfigError(f"{path} has two routes with the same id.")
    return settings
