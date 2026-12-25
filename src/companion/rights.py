"""Whether a voice that is not a designed one may be used, and what has to be said about it first.

Someone's own voice, one they were given permission for and a licensed one are all fine. A copy of
a well-known person is not, and neither is a film, show or anime character, because that is the
voice of the actor. Fish Audio does not say which is which, so its name, description and tags are
compared with the people the app knows and with Wikipedia.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any
from urllib.parse import quote

import httpx

RIGHTS = {
    "own": "your own voice",
    "permission": "the speaker gave permission",
    "licence": "you have a licence",
}
WIKIPEDIA = "https://en.wikipedia.org/api/rest_v1/page/summary/"

# Tags and words people put on copies.
TELLTALE = re.compile(
    r"\b(celebrit(?:y|ies)|actor|actress|anime|manga|cartoon|movies?|films?|disney|pixar|marvel|"
    r"superhero|vtuber|youtuber|streamer|politician|president|singer|rapper|fictional|"
    r"impersonat\w+|deepfake)\b",
    re.I,
)
# How Wikipedia describes people and made-up characters.
SOMEONE = re.compile(
    r"\bborn\b|\b\d{3,4}\s*[–-]\s*\d{2,4}\b|\bfictional\b|\bsuperhero|\bprotagonist|\bvocaloid|"
    r"\bsinging voice|\b(actor|actress|singer|rapper|musician|politician|president|businessman|"
    r"businesswoman|comedian|presenter|broadcaster|journalist|youtuber|streamer|footballer|"
    r"cricketer|wrestler|athlete|model|author|narrator)\b",
    re.I,
)
WORK = re.compile(
    r"\b(television|tv|film|anime|manga|animated|novels?|video game|franchise)\b", re.I
)
FILLER = re.compile(r"\b(voices?|clones?|cloned|ai|tts|official|version|v\d+|hq|new|style)\b", re.I)


class Unchecked(Exception):
    """Wikipedia could not be asked just now."""


def _texts(voice: Mapping[str, Any]) -> list[str]:
    parts = [voice.get("title"), voice.get("description"), *(voice.get("tags") or [])]
    return [p for p in parts if p]


def is_thin(voice: Mapping[str, Any]) -> bool:
    """Whether Fish Audio's page says too little to tell whose voice it is."""
    return len((voice.get("description") or "").split()) < 4


def known_name(texts: Iterable[str], known: Iterable[str]) -> str | None:
    """The first of the `known` people, characters and shows that is mentioned."""
    text = " ".join(re.findall(r"\w+", " ".join(texts).lower()))
    for name in known:
        plain = " ".join(re.findall(r"\w+", name.lower()))
        if plain and re.search(rf"\b{re.escape(plain)}\b", text):
            return name
    return None


def possible_names(voice: Mapping[str, Any], source: str = "") -> list[str]:
    """What could be a name: the title and its parts, tags, and words with capitals in a row."""
    title = voice.get("title") or ""
    parts = [title, *re.split(r"[-–—|,;:/()\[\]]+", title), *(voice.get("tags") or [])]
    for text in (title, voice.get("description") or "", source):
        parts += re.findall(r"\b[^\W\d_a-z][\w'.]+(?:\s+[^\W\d_a-z][\w'.]*){1,2}", text)
    cleaned = (" ".join(FILLER.sub(" ", re.sub(r"[^\w\s.']", " ", p)).split()) for p in parts)
    found = {c.lower(): c for c in reversed([c.strip(" .'") for c in cleaned]) if len(c) > 2}
    return list(reversed(found.values()))[:8]


async def points_to(
    voice: Mapping[str, Any], known: Iterable[str], source: str, client: httpx.AsyncClient
) -> str | None:
    """Who or what a voice is a copy of, as far as its details show. None if nobody known."""
    texts = [*_texts(voice), source]
    if name := known_name(texts, known):
        return name
    if word := TELLTALE.search(" ".join(_texts(voice))):
        return f'a real person or a character ("{word[0]}")'
    for name in possible_names(voice, source):
        if await _is_someone(name, client):
            return name
    return None


async def _is_someone(name: str, client: httpx.AsyncClient) -> bool:
    title = name if any(c.isupper() for c in name) else name.title()
    try:
        response = await client.get(
            WIKIPEDIA + quote(title.replace(" ", "_"), safe=""),
            headers={"User-Agent": "TalkVerse/0.1 (desktop app)"},
            follow_redirects=True,
        )
    except httpx.HTTPError:
        raise Unchecked from None
    if response.status_code == 404:
        return False
    if response.status_code != 200:
        raise Unchecked
    page = response.json()
    if page.get("type") == "disambiguation":
        return False
    text = page.get("description") or (page.get("extract") or "")[:200]
    return bool(SOMEONE.search(text) or (" " in name and WORK.search(text)))
