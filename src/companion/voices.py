"""Who sounds like what: the voice wanted for each personality, and matching voices to them."""

from __future__ import annotations

import re
import tomllib
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, fields, replace
from pathlib import Path
from typing import Any

from companion.personalities import Personality

REGISTRY = "_voices.toml"

GENDERS = {"male": {"male", "man", "masculine"}, "female": {"female", "woman", "feminine"}}
AGES = {
    "young": {"young", "youthful", "teen", "teenage"},
    "adult": {"adult", "middle"},
    "mature": {"mature", "old", "older", "elderly", "aged", "senior"},
}
CHILDREN = {"child", "children", "childlike", "kid", "kids", "toddler", "baby", "boy"}
ACCENTS = {
    *("african", "american", "arabic", "australian", "british", "canadian", "chinese", "english"),
    *("european", "french", "german", "hindi", "indian", "irish", "italian", "japanese"),
    *("korean", "nigerian", "russian", "scottish", "slavic", "southern", "spanish", "welsh"),
}
# "English" is mostly the language of a voice, so it says nothing against another accent.
NO_CLASH = {"english", "hindi", "southern"}
# Common regional varieties that need more than one word to identify accurately.
ACCENT_PHRASES = (
    "general american", "new york", "new york city", "southern american",
    "received pronunciation", "modern rp", "standard british", "british english",
    "indian english", "australian english", "scottish english", "irish english",
    "south african english", "canadian english", "cockney", "estuary english",
    "mid atlantic", "mid-atlantic",
)
COPIES = {"celebrity", "clone", "cloned", "impersonation", "impersonator", "impression"}


@dataclass(frozen=True)
class Profile:
    """The voice someone should have. See personalities/_voices.toml for what each part means."""

    about: str = ""
    gender: str | None = None
    age: str | None = None
    language: str | None = None
    accent: str = ""
    pitch: str | None = None
    words: tuple[str, ...] = ()
    style: str = ""
    speed: float = 1.0
    avoid: tuple[str, ...] = ()
    voice_id: str | None = None

    def searches(self) -> list[str]:
        """What to look for. The full description may match little, so each word is tried too."""
        parts = [*self.words[:2], *([self.age] if self.age in ("young", "mature") else [])]
        parts += [*self.accent.split(), *self.style.split()[:3], *([self.gender] if self.gender else [])]
        full = " ".join(p for p in (*self.words[:1], *self.accent.split(), *self.style.split()[:2], self.gender) if p)
        return list(dict.fromkeys(s for s in (full, *parts) if s)) or ["conversational"]


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


def _accent_terms(text: str) -> list[str]:
    """Recognise useful accent labels in profile text, including regional varieties."""
    lowered = re.sub(r"[_-]+", " ", text.lower())
    phrases = [phrase for phrase in ACCENT_PHRASES if phrase.replace("-", " ") in lowered]
    tokens = [word for word in _words(lowered) if word in ACCENTS]
    return list(dict.fromkeys([*phrases, *tokens]))


def read_profiles(folders: Iterable[Path]) -> dict[str, Profile]:
    """The registry by personality id. An entry in a later folder replaces an earlier one."""
    known = {f.name for f in fields(Profile)}
    found: dict[str, Profile] = {}
    for folder in folders:
        try:
            entries = tomllib.loads((folder / REGISTRY).read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError):
            continue
        for id, entry in entries.items():
            if isinstance(entry, dict):
                kept = {k: tuple(v) if isinstance(v, list) else v for k, v in entry.items()}
                found[id] = Profile(**{k: v for k, v in kept.items() if k in known})
    return found


def profile_of(person: Personality, registry: Mapping[str, Profile]) -> Profile:
    """The voice someone should have. `voice` in their file is for people not in the registry."""
    profile = registry.get(person.id) or (
        _described(person.voice) if (person.voice or "").strip() else Profile()
    )
    # Character-file details always contribute, even when a manual voice registry exists.
    # Accent and speech are separate from a short voice-search description.
    # Accent may be explicitly saved, embedded in the voice description, or described
    # naturally in the character's speech/summary. Do not require users to repeat it
    # in a separate field for every existing or newly researched character.
    accent = " ".join(_accent_terms(
        " ".join((profile.accent, person.accent or "", person.speech, person.summary))
    ))
    style = " ".join(filter(None, (profile.style, person.speech)))
    accent_words = set(_words(accent))
    manner = tuple(dict.fromkeys(
        [*profile.words, *[
            w for w in _words(person.speech)
            if len(w) > 3 and w not in ACCENTS and w not in accent_words
        ]]
    ))[:12]
    return replace(
        profile,
        accent=accent,
        style=style,
        words=manner,
        voice_id=person.voice_id or profile.voice_id,
    )


def _described(voice: str) -> Profile:
    """A voice in a few words, such as "young british male"."""
    words = _words(voice)
    gender = next((g for g in ("male", "female") if g in words), None)
    age = next((a for a in AGES if AGES[a] & set(words)), None)
    accent = [w for w in words if w in ACCENTS]
    taken = {gender, *accent, *AGES.get(age, ())}
    return Profile(
        about=voice.strip(),
        gender=gender,
        age=age,
        accent=" ".join(accent),
        words=tuple(w for w in words if w not in taken),
    )


def _text(voice: Mapping[str, Any]) -> str:
    parts = [voice.get("title"), voice.get("description"), *(voice.get("tags") or [])]
    return " ".join(p for p in parts if p).lower()


def names(voice: Mapping[str, Any], person: Personality, avoid: Iterable[str] = ()) -> str | None:
    """Who a voice may imitate: the one the personality is based on, or an actor of theirs."""
    text = " ".join(_words(_text(voice)))
    if set(text.split()) & {w for w in _words(person.inspired_by or "") if len(w) > 2}:
        return person.inspired_by
    return next((n for n in avoid if re.search(rf"\b{re.escape(n.lower())}\b", text)), None)


def score(voice: Mapping[str, Any], wanted: Profile) -> float | None:
    """How well a voice fits, or None if it must not be used."""
    said = set(_words(_text(voice)))
    if said & CHILDREN:
        return None
    total = 0.0
    if wanted.gender:
        other = "female" if wanted.gender == "male" else "male"
        if not said & GENDERS[wanted.gender] or said & GENDERS[other]:
            return None
    accent_text = " ".join(_words(_text(voice)))
    accents = set(wanted.accent.lower().split())
    phrase_hits = [
        phrase for phrase in ACCENT_PHRASES
        if phrase in wanted.accent.lower() and phrase in accent_text
    ]
    token_hits = accents & said
    if phrase_hits:
        total += 5.0
    if token_hits:
        total += 4 * len(token_hits) / max(len(accents), 1)
    if accents and not phrase_hits and not token_hits and (said & ACCENTS) - NO_CLASH:
        total -= 3
    for age, terms in AGES.items():
        if wanted.age and terms & said:
            total += 2 if age == wanted.age else -2 if "adult" not in (age, wanted.age) else -1
    if wanted.pitch in ("low", "high"):
        deep, light = {"low", "deep"} & said, {"high", "light"} & said
        right, wrong = (deep, light) if wanted.pitch == "low" else (light, deep)
        total += bool(right) - bool(wrong)
    for place, word in enumerate(wanted.words):
        if any(w.startswith(word.lower()) for w in said):
            total += 1.5 if place == 0 else 1
    # Speaking-style descriptors are useful ranking signals, but never hard filters:
    # provider tags are inconsistent and style is often described in free text.
    style_terms = set(_words(wanted.style)) - {
        "with", "that", "they", "their", "very", "more", "less", "and", "the", "from",
        "voice", "speaking", "speech", "style", "character",
    }
    if style_terms:
        total += 2.0 * len(style_terms & said) / min(len(style_terms), 6)
    return total


def match(
    people: Sequence[tuple[Personality, Profile]],
    voices: Iterable[Mapping[str, Any]],
    taken: Collection[str] = (),
    nobody: Iterable[str] = (),
) -> dict[str, Mapping[str, Any]]:
    """A different voice for each person, the best fits first. `nobody` are names to stay off."""
    nobody = tuple(nobody)
    pairs = []
    for voice in {v["_id"]: v for v in voices}.values():
        # The search asks for designed voices only. This is for an answer with something else.
        if voice["_id"] in taken or voice.get("source", "voice_design") != "voice_design":
            continue
        if voice.get("dmca_taken_down") or set(_words(_text(voice))) & COPIES:
            continue
        for person, wanted in people:
            fit = score(voice, wanted)
            if fit is not None and not names(voice, person, nobody):
                # Among equal fits, one many people use is more likely to sound good.
                pairs.append((-fit, -(voice.get("task_count") or 0), person.id, voice))
    pairs.sort(key=lambda pair: pair[:3])
    given: dict[str, Mapping[str, Any]] = {}
    used: set[str] = set()
    for _, _, id, voice in pairs:
        if id not in given and voice["_id"] not in used:
            given[id] = voice
            used.add(voice["_id"])
    return given
