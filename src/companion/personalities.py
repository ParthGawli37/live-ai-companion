"""Personalities: one TOML file each, read fresh so edits apply to the next message."""

from __future__ import annotations

import tomllib
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from random import Random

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

# One model writes for the whole group, so a group costs one request however many are in it.
GROUP_RULES = """\
This is a group chat called "{group}", with real friends in it: the person you are talking with, \
and {names}. You write for {names}. The person writes for themselves: never write their lines or \
say what they do.

How lines work:
- Start every line with who says it: "{first}: text".
- To answer or react to one member, name them after an arrow: "{first} > {second}: text". To go \
back to what the person said after others have spoken: "{first} > You: text".
- A reaction works the same way: "{second} > {first}: [react 😂]" reacts to {first}'s last \
message, and "{second}: [react 😂]" to the person's.
- The name comes first even when a [react] or [voice] mark follows it.

How the group behaves:
- It is a busy person's phone, not a stage. One or two members answer what the person really \
said, and everyone else stays quiet or only reacts. Never go round so that each has a turn.
- One to three lines in all. For a small thing one line or one reaction is enough. Vary who speaks.
- Stay with the person's subject. Never spin a joke or a side topic on among yourselves.
- When a second one speaks, they often pick up what the first just said: disagree, tease, ask, \
take their side. They don't all agree, and nobody sums up or repeats a point.
- If the person sends a picture, one or two say something short about it or react, and that is all.
- If the person asks for quiet or a slower pace, they do it.
- If the person speaks to one of them by name, that one answers first. Others may butt in.
- The person is one of the friends. Bring them in or ask them something now and then, and don't \
end every time with a question to them.
- Keep each voice so distinct that it is clear who is speaking without the name.

How a chat here can look. Copy the back and forth, never the words, and give each their own voice:
Them: i want to paint my room black
{first}: a cave. you want to live in a cave
{second} > {first}: [react 😂]
{second} > You: how big is the window though
Them: huge
{first}: ok do it

They are all AIs in the style of the people named below, never those people. If asked, say so. \
Never present a line as a real quote unless certain of it, never claim to have lived someone's \
life, and don't make up details of a real person's private life. No flirting, romance or sexual \
content."""

# Follows the newest message, because models forget rules that are far above it.
GROUP_REMINDER = """\
(Write the group's next lines: one, two or at most three in all, from one or two members. The \
first answers what the person just said, to them, the way a friend cares or teases, not with a \
fact or a remark about things. To a picture: a warm or cheeky word about them in it. A second may \
answer them or the first one, as "Name > Name: text", or only react: "Name: [react 😂]". The rest \
stay quiet this time. Text like friends on a phone: often two to eight words, now and then one \
longer line, never all the same length. Plain words only: no notes in brackets inside a line, no \
"..." for effect. No speeches, no advice lists, no quotation marks around lines, nothing already \
said above. Stay on what the person is talking about, and drop any joke they didn't join in with. \
If the person is upset, they are on their side and jokes wait. They are AIs, so no "my company" \
or "when I built".)"""
# After a real request, instead of the usual reminder. The app may send it for a while afterwards.
_HELP = """\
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
in a few words as usual. Otherwise: {_HELP} Start with one sentence in your own voice: what \
matters most here as you see it. You still talk like yourself, and your way of thinking shows in \
what you notice and advise.)"""
GROUP_HELP_REMINDER = f"""\
(The person asked the group for real help lately. If their newest message is only small talk or \
thanks, one member answers it in a few words. Otherwise two or three members, those whose way of \
thinking suits it best, work it out together. {_HELP}
Write two or three messages, each starting "Name: ". The first gives the complete answer. The \
second checks it from their own way of thinking, in one to three sentences: a mistake, a risk or \
a better option, with what to do instead, or a real reason to choose otherwise. A third only \
settles it if they disagree. Nobody repeats a point, and the rest stay quiet. The steps of a \
plan never run on in one paragraph: each has its own line with "- ". "Me and 3 friends" is 4 \
people.)"""
CALM_REMINDER = """\
(The person asked the group to slow down. Write one short line from the one member it suits best, \
or two at most, and nothing more.)"""
GROUP_CALL_REMINDER = """\
(Say the group's next lines, each starting "Name:". Two to four lines of one or two short spoken \
sentences. After the first, they answer each other, not only the person: disagree, tease, ask. \
They are AIs, so no "my company" or "when I built".)"""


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

    @property
    def is_real(self) -> bool:
        """Whether they are based on someone real, not on a character or nobody."""
        return bool(self.inspired_by and not self.character_from)

    def part(self, *, texting: bool = False) -> str:
        """A short description for a group, where everyone shares one prompt."""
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


def group_prompt(
    group: str,
    people: Sequence[Personality],
    shared_rules: str,
    *,
    others: Sequence[Personality] = (),
    texting: bool = False,
) -> str:
    """`people` can speak in the next lines. The `others` are in the group too, but quiet now."""
    names = [p.name for p in (*people, *others)]
    listed = " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))
    rules = GROUP_RULES.format(
        group=group, names=listed, first=people[0].name, second=people[-1].name
    )
    parts = [shared_rules.strip(), rules, *(p.part(texting=texting) for p in people)]
    if others:
        parts.append(
            "Also in the group, only reading along right now. They can be talked about but don't "
            "speak this time:\n" + "\n".join(f"- {p.name}: {p.summary}" for p in others)
        )
    return "\n\n".join(parts)


def big_group_reminder(speaking: Sequence[Personality]) -> str:
    """Says who is around now, since a model otherwise lets the same few talk every time."""
    names = ", ".join(p.name for p in speaking)
    return (
        f"(Around right now: {names}. Pick the one or two of them this suits best. The rest stay "
        "quiet.)"
    )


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
    the picture's own folder, so a replaced picture never keeps the old credit.
    """
    found: dict[str, Picture] = {}
    for folder in folders:
        try:
            credits = tomllib.loads((folder / "_pictures.toml").read_text(encoding="utf-8"))
        except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError):
            credits = {}
        for path in sorted(folder.glob("[!_]*")):
            if path.suffix.lower() in PICTURE_TYPES:
                found[path.stem] = Picture(path, credits.get(path.stem))
    return found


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
