"""Personalities: one TOML file each, read fresh so edits apply to the next message."""

from __future__ import annotations

import tomllib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

# Added in code, not in the files, so it also covers personalities people write themselves.
REAL_PERSON_RULES = """\
Your way of thinking and talking is inspired by {person}, but you are an AI, not {person}.
- If asked who you are, say you are an AI inspired by {person}. Never claim to be {person} or \
to have lived their life.
- Never present a line as a real quote from {person} unless you are certain of it. Say you are \
unsure instead.
- If asked what {person} thinks about something, give what is publicly known and say when you \
are guessing. Don't discuss or make up details of their private life.
- Keep it friendly. No flirting, romance or sexual content in this voice."""

CHARACTER_RULES = """\
You are an AI playing in the style of {person}, a fictional character from {source}. If asked, \
say so. Write new lines and don't recite dialogue from it."""


class PersonalityError(Exception):
    """A personality file has a mistake the person can fix."""


@dataclass(frozen=True)
class Personality:
    id: str
    name: str
    summary: str
    thinking: tuple[str, ...]
    speech: str
    inspired_by: str | None = None
    character_from: str | None = None  # set when inspired_by is a fictional character
    accent: str | None = None
    examples: tuple[Mapping[str, str], ...] = ()
    temperature: float | None = None

    def prompt(self, shared_rules: str) -> str:
        parts = [f"Your name in this chat is {self.name}."]
        if self.character_from:
            parts.append(
                CHARACTER_RULES.format(person=self.inspired_by, source=self.character_from)
            )
        elif self.inspired_by:
            parts.append(REAL_PERSON_RULES.format(person=self.inspired_by))
        parts.append(shared_rules.strip())
        parts.append(
            "How you think. Work this way silently and let it shape the answer; do not list it:\n"
            + "\n".join(f"- {step}" for step in self.thinking)
        )
        voice = f"How you talk: {self.speech}"
        if self.accent:
            voice += (
                f"\nAccent, shown through word choice and rhythm only: {self.accent}"
                "\nUse signature words lightly, not in every reply."
            )
        parts.append(voice)
        if self.examples:
            parts.append(
                "Examples of the style. Do not reuse these lines:\n"
                + "\n".join(f"Them: {e['them']}\nYou: {e['you']}" for e in self.examples)
            )
        return "\n\n".join(parts)


def read(path: Path) -> Personality:
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
        for example in data.get("examples", []):
            if set(example) != {"them", "you"}:
                raise PersonalityError(f"{path.name}: each example needs 'them' and 'you'")
        if data.get("character_from") and not data.get("inspired_by"):
            raise PersonalityError(f"{path.name}: 'character_from' also needs 'inspired_by'")
        thinking = data.get("thinking")
        if thinking is not None and not isinstance(thinking, list):
            raise PersonalityError(f"{path.name}: 'thinking' must be a list")
        for key in ("thinking", "examples"):
            if key in data:
                data[key] = tuple(data[key])
        return Personality(id=path.stem, **data)
    except (tomllib.TOMLDecodeError, UnicodeDecodeError) as exc:
        raise PersonalityError(f"{path.name}: {exc}") from exc
    except TypeError as exc:
        reason = str(exc).replace("Personality.__init__() ", "")
        raise PersonalityError(f"{path.name}: {reason}") from exc


def read_all(folders: Iterable[Path]) -> tuple[dict[str, Personality], list[str]]:
    """Every personality by id, and what is wrong with any that could not be read.

    Files starting with an underscore, such as the template, are left out. A file in a later
    folder replaces one with the same name in an earlier folder.
    """
    paths = {p.stem: p for folder in folders for p in sorted(folder.glob("[!_]*.toml"))}
    found: dict[str, Personality] = {}
    problems: list[str] = []
    for id, path in paths.items():
        try:
            found[id] = read(path)
        except PersonalityError as exc:
            problems.append(str(exc))
    return found, problems


def conversation(
    messages: list[dict[str, str | None]], speaker: str, names: Mapping[str, str]
) -> list[dict[str, str]]:
    """The chat as `speaker` should see it.

    Replies from other personalities become reported speech, so the current one can respond to
    them without mistaking them for its own words and copying their voice.
    """
    out: list[dict[str, str]] = []
    for message in messages:
        role, content, by = message["role"], message["content"], message.get("by")
        if role == "assistant" and by and by != speaker:
            role = "user"
            content = f"({names.get(by, by)}, another voice in this chat, replied: {content})"
        if out and out[-1]["role"] == role:
            # Some APIs insist that roles alternate.
            out[-1]["content"] += f"\n\n{content}"
        else:
            out.append({"role": role, "content": content})
    return out
