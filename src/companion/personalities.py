"""Personalities: one TOML file each, read fresh so edits apply to the next message."""

from __future__ import annotations

import json
import tomllib
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from random import Random

from companion.mind import Mind, read_mind

DELETED = "_deleted.txt"  # ids of people deleted in the app, one per line
POSTS = ("often", "sometimes", "rarely", "never")
PICTURE_TYPES = {".jpg", ".jpeg", ".png", ".webp", ".svg"}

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

# After a real request, instead of the usual reminder. The app may send it for a while afterwards.
HELP = """\
Do the thing they asked for in this very reply, as a clever friend would in a chat, in plain \
words. To choose or discuss something: two to four sentences and no list. Say which one you \
would take, the reason that weighs most for this person, and what would change your mind. To \
plan or make something: at most seven steps, one short line each, on lines of their own that \
start with "- ", with days or times, amounts and names. To solve a problem: the likely cause and \
the first thing to try. Keep to every number and limit they gave from the first version on, with \
few, round numbers, and call prices guesses. If something missing would change the answer, such \
as where they start from, say what you assume and ask about it in one short question at the end. \
No headings, formulas or tables, no jokes, side topics, gadget ideas, pep talk or empty phrases."""
HELP_REMINDER = f"""\
(They asked for real help lately. If their newest message is only small talk or thanks, answer it \
in a few words as usual. Otherwise: {HELP} Start with one sentence in your own voice: what \
matters most here as you see it. You still talk like yourself, and your way of thinking shows in \
what you notice and advise.)"""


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
    texting: str | None = None
    voice: str | None = None  # words to find a Fish Audio voice by, for calls
    voice_id: str | None = None  # one exact Fish Audio voice
    age: int | None = None
    romance: bool = False  # a light romance can grow; only for original adult characters
    guarded: bool = False  # much slower to win over, and quicker to cool off
    moods: tuple[str, ...] = ()  # one of these colours each day
    examples: tuple[Mapping[str, str], ...] = ()
    temperature: float | None = None
    posts: str = "sometimes"  # how often they post a status, one of POSTS
    posts_about: tuple[str, ...] = ()
    mind: Mind = Mind()  # their own agent; empty is the template everyone starts from

    @property
    def is_real(self) -> bool:
        """Whether they are based on someone real, not on a character or nobody."""
        return bool(self.inspired_by and not self.character_from)

    def part(self, *, texting: bool = False) -> str:
        """A short description, for where several people share one prompt."""
        lines = [f"## {self.name}"]
        if self.character_from:
            lines.append(f"In the style of {self.inspired_by}, from {self.character_from}.")
        elif self.inspired_by:
            lines.append(f"Inspired by {self.inspired_by}.")
        lines.append("Thinks: " + " ".join(self.thinking))
        lines.append(f"Talks: {self.speech}")
        if self.character_from:
            lines.append(
                "Accent and pronunciation: " + (
                    self.accent if self.accent else
                    "Use the established accent of this exact portrayal when clearly identifiable; "
                    "otherwise use neutral, clear pronunciation without inventing a regional accent."
                )
            )
            lines.append(
                "Performance: preserve the character's distinctive pace, rhythm, diction, pauses, "
                "intonation, confidence and verbal habits."
            )
        elif self.accent:
            lines.append(f"Accent and pronunciation: {self.accent}")
        if texting and self.texting:
            lines.append(f"Texts: {self.texting}")
        return "\n".join(lines)

    def prompt(self, shared_rules: str, *, texting: bool = False) -> str:
        parts = [f"Your name in this chat is {self.name}."]
        if self.character_from:
            parts.append(
                CHARACTER_RULES.format(person=self.inspired_by, source=self.character_from)
            )
            parts.append(
                "Accent and pronunciation are part of the character performance. Use the established "
                "accent of this exact portrayal when it is clearly identifiable, even if the profile's "
                "accent field is empty. Do not infer an accent merely from an actor's nationality or "
                "the story's location. If the portrayal does not establish one, use clear, neutral "
                "pronunciation rather than inventing a regional accent."
            )
        elif self.inspired_by:
            parts.append(REAL_PERSON_RULES.format(person=self.inspired_by))
        parts.append(shared_rules.strip())
        parts.append(
            "How you think. Work this way silently and let it shape the answer; do not list it:\n"
            + "\n".join(f"- {step}" for step in self.thinking)
        )
        if mind := self.mind.prompt():
            parts.append(mind)
        voice = f"How you talk: {self.speech}"
        if self.accent:
            voice += f"\nAccent and pronunciation: {self.accent}"
        if self.character_from:
            voice += (
                "\nTreat accent as a pronunciation trait, not merely a label. In spoken replies, "
                "consistently reflect the established variety through vowel and consonant quality, "
                "word stress, intonation, linking, rhythm and pacing. Do not switch between accents "
                "from one turn to the next. In written replies, do not spell words phonetically or "
                "distort grammar: express the same linguistic identity through authentic vocabulary, "
                "idioms, contractions, sentence construction and conversational rhythm. Use these "
                "features naturally rather than forcing them into every sentence. Keep the character's "
                "distinctive diction and verbal habits; do not flatten them into generic assistant "
                "language or rely on repeated catchphrases. Never caricature or exaggerate the accent."
            )
        elif self.accent:
            voice += (
                "\nKeep this accent consistent in spoken replies. In text, reflect regional language "
                "naturally through vocabulary, idioms and sentence rhythm. Never spell words phonetically, "
                "distort grammar, or turn the accent into a caricature."
            )
        voice += (
            "\nKeep the character's established speaking manner consistent in both text and speech: "
            "diction, pace, sentence length, pauses, confidence, humour, intonation and level of formality. "
            "Preserve their distinctive verbal habits instead of flattening them into generic assistant language."
        )
        if texting and self.texting:
            voice += f"\nHow you text: {self.texting}"
        parts.append(voice)
        if self.moods:
            today = Random(f"{self.id} {date.today()}").choice(self.moods)
            parts.append(f"Your mood today, to show but not to announce: {today}")
        if self.examples:
            parts.append(
                "Examples of the style. Do not reuse these lines:\n"
                + "\n".join(f"Them: {e['them']}\nYou:\n{e['you']}" for e in self.examples)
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
        if data.get("romance") and (data.get("inspired_by") or not (data.get("age") or 0) >= 18):
            raise PersonalityError(
                f"{path.name}: 'romance' needs an original character with an 'age' of 18 or more"
            )
        if data.get("posts", POSTS[0]) not in POSTS:
            raise PersonalityError(f"{path.name}: 'posts' must be one of {', '.join(POSTS)}")
        if not isinstance(data.get("posts_about", []), list):
            raise PersonalityError(f"{path.name}: 'posts_about' must be a list")
        for key in ("thinking", "examples", "posts_about", "moods"):
            if key in data:
                data[key] = tuple(data[key])
        if "mind" in data:
            try:
                data["mind"] = read_mind(data["mind"])
            except ValueError as exc:
                raise PersonalityError(f"{path.name}: {exc}") from exc
        return Personality(id=path.stem, **data)
    except (tomllib.TOMLDecodeError, UnicodeDecodeError) as exc:
        raise PersonalityError(f"{path.name}: {exc}") from exc
    except TypeError as exc:
        reason = str(exc).replace("Personality.__init__() ", "")
        raise PersonalityError(f"{path.name}: {reason}") from exc


def deleted(folders: Iterable[Path]) -> set[str]:
    found: set[str] = set()
    for folder in folders:
        try:
            lines = (folder / DELETED).read_text(encoding="utf-8").splitlines()
        except (OSError, UnicodeDecodeError):
            continue
        found.update(line.strip() for line in lines if line.strip() and line[0] != "#")
    return found


def read_all(
    folders: Iterable[Path], *, include_deleted: bool = False
) -> tuple[dict[str, Personality], list[str]]:
    """Every personality by id, and what is wrong with any that could not be read.

    Files starting with an underscore, such as the template, are left out. A file in a later
    folder replaces one with the same name in an earlier folder.
    """
    folders = tuple(folders)
    gone = set() if include_deleted else deleted(folders)
    paths = {p.stem: p for folder in folders for p in sorted(folder.glob("[!_]*.toml"))}
    found: dict[str, Personality] = {}
    problems: list[str] = []
    for id, path in paths.items():
        if id in gone:
            continue
        try:
            found[id] = read(path)
        except PersonalityError as exc:
            problems.append(str(exc))
    return found, problems


@dataclass(frozen=True)
class Picture:
    path: Path
    credit: Mapping[str, str] | None = None  # title, author, license and links


def pictures(folders: Iterable[Path]) -> dict[str, Picture]:
    """The profile pictures by personality id: musk.jpg is the picture for musk.toml.

    A picture in a later folder replaces an earlier one. Credits come from `_pictures.toml` in
    the picture's own folder, so a replaced picture never keeps the old credit. One found in the app
    has its credit in a file of its own (see cast.py).
    """
    found: dict[str, Picture] = {}
    for folder in folders:
        try:
            credits = tomllib.loads((folder / "_pictures.toml").read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError):
            credits = {}
        for path in sorted(folder.glob("[!_]*")):
            if path.suffix.lower() in PICTURE_TYPES:
                credit = credits.get(path.stem) or read_credit(folder, path.stem)
                found[path.stem] = Picture(path, credit)
    return found


def credit_file(folder: Path, id: str) -> Path:
    return folder / f"_credit-{id}.json"


def read_credit(folder: Path, id: str) -> dict[str, str] | None:
    try:
        credit = json.loads(credit_file(folder, id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return credit if isinstance(credit, dict) else None


def card_pictures(folders: Iterable[Path]) -> dict[str, Picture]:
    """More photos of the same people, for their cards: cards/musk-1.jpg, cards/musk-2.jpg..."""
    return pictures(folder / "cards" for folder in folders)


def conversation(messages: Iterable[Mapping[str, str]]) -> list[dict[str, str]]:
    """The chat in the strict user, assistant, user order that some APIs insist on."""
    out: list[dict[str, str]] = []
    for message in messages:
        role, content = message["role"], message["content"]
        if out and out[-1]["role"] == role:
            out[-1]["content"] += f"\n{content}"
        else:
            if not out and role == "assistant":
                out.append({"role": "user", "content": "(You texted first.)"})
            out.append({"role": role, "content": content})
    return out
