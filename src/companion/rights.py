"""Local voice-rights helpers. No external identity lookup is performed."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any

RIGHTS = {
    "own": "your own voice",
    "permission": "the speaker gave permission",
    "licence": "you have a licence",
}


def is_thin(voice: Mapping[str, Any]) -> bool:
    """Whether Fish Audio's page says too little to describe the voice."""
    return len((voice.get("description") or "").split()) < 4


def known_name(texts: Iterable[str], known: Iterable[str]) -> str | None:
    """Find a locally known person or character mentioned in voice metadata."""
    text = " ".join(re.findall(r"\w+", " ".join(texts).lower()))
    for name in known:
        plain = " ".join(re.findall(r"\w+", name.lower()))
        if plain and re.search(rf"\b{re.escape(plain)}\b", text):
            return name
    return None
