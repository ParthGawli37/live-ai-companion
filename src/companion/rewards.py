"""Rewards: what a personality opens as a relationship reaches new levels.

Every level drops a card with a real moment from the chats. The levels also open a shared place in
four parts, three adventures and three powers. What each person has is in
personalities/_rewards.toml. The page decides what is open and keeps everything
(static/rewards.js). This writes the words.
"""

from __future__ import annotations

import re
import tomllib
from collections.abc import Callable, Iterable, Mapping, Sequence
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from companion.personalities import Personality
from companion.router import Router

FILE = "_rewards.toml"
SHAPES = ("house", "ship", "station", "tower")
BACKDROPS = (
    "room library lab workshop sea space city garden stage ice mountains desert cave train".split()
)
ROOM_LEVELS = (1, 4, 7, 10)
STORY_LEVELS = (2, 5, 8)
POWER_LEVELS = (3, 6, 9)
CHOICES = 4  # how often you choose in an adventure before it ends; the same as in rewards.js

# For people without rewards of their own, such as the ones you add yourself.
PLACE = {"name": "The place you two share", "shape": "house"}
ROOMS = (
    "room | The front room | 🛋️ | somewhere to sit",
    "garden | The garden | 🌱 | something that will grow",
    "library | The quiet room | 📚 | a shelf with space on it",
    "mountains | The roof | 🔭 | a long view",
)
STORIES = (
    "train | The unmarked station | You two get off a night train at a station that is on no map.",
    "city | The borrowed key | A stranger hands you both a key, says 'before midnight' and runs.",
    "sea | The second light | You are minding a lighthouse when another light answers it.",
)
POWERS = (("🧭", "First look"), ("🧩", "Second thought"), ("🔑", "Last word"))

FRIENDS = """\
This is a friendly game between the person and {name}, who is an AI. Nothing romantic or sexual. \
Leave out real companies, politics and named real people. Never make up facts about a real \
person's life, work or family, and never say that a real person wrote this."""

CARD_ASK = """\
Below is part of the chat between the person ("You") and {name}, with a number before each line. \
Pick the {count} best moments to print on collectible cards: funny, kind, surprising or telling \
lines that {name} said, all different. Skip small talk.
{chat}

Answer with exactly {count} lines like this and nothing else:
line number | card title of two to four words"""

STORY_ASK = """\
Tell an interactive adventure, "{title}". It starts like this: {premise}
The person is "you", in the second person. {name} is there with them, does things and talks in \
their own voice. It is plainly fiction.
{past}
{step}"""
STORY_NEXT = """\
Write the {which} scene: 70 to 110 words in short paragraphs with an empty line between them. \
{follow} Something new must happen, with one odd and exact object in it. {name} speaks at least \
twice, in quotation marks within the story, never as "{name}: ...". Little mood or scenery. The \
person is "you", and there is no "I" outside the quotation marks. Then three choices that lead to \
clearly different things, each under twelve words, on their own lines:
1) ...
2) ...
3) ...
Nothing after the choices and no headings."""
STORY_END = """\
Write the ending: 90 to 140 words in short paragraphs with an empty line between them. It follows \
from the last choice, solves the mystery or the trouble the story began with, brings back \
something from an earlier scene and closes with a line that only {name} would say. The person is \
"you", and there is no "I" outside the quotation marks. Start with a line "Ending: " and a title \
of two to five words for this ending. No choices and no headings."""

POWER_ASK = """\
Use your special power on this, "{title}": {does}.
Do exactly that in under 130 words, for this one person and what they wrote. Talk to them as \
"you", the way you would to a friend across the table: plain words, your own opinions and \
humour, no report language, no general advice. Short paragraphs or numbered lines, no headings, \
no greeting.

What they gave you:
{text}"""

# Follows every question, because small models forget the description far above it.
VOICE = """

Whatever {name} says must sound like this: {speech}"""

FOLLOW = (
    "Begin inside exactly the situation above, with its people and things.",
    "It shows what the last choice led to, which is not what anyone expected.",
)

PLACE_ASK = """\
You and the person are building a place together: {place}, with {rooms}. In it already: {things}.
They have just put this in {room}: {thing}{note}.
Say one or two short sentences about it in your own voice, then put in one small thing of your own \
that answers theirs and isn't there yet. Answer with exactly two lines and nothing else:
SAY: what you say
ADD: one emoji | the thing itself, an object in two to six words, such as "a brass oil lamp\""""


def _cells(line: str, names: Sequence[str]) -> dict[str, str]:
    cells = [cell.strip() for cell in line.split("|")]
    if len(cells) != len(names) or not all(cells):
        raise ValueError(f"needs {len(names)} parts: {line}")
    return dict(zip(names, cells, strict=True))


def _with_levels(lines: Sequence[str], names: Sequence[str], levels: Sequence[int]) -> list[dict]:
    if len(lines) != len(levels):
        raise ValueError(f"needs {len(levels)} lines")
    found = [
        {"level": level, **_cells(line, names)} for level, line in zip(levels, lines, strict=True)
    ]
    for item in found:
        if item.get("scene", BACKDROPS[0]) not in BACKDROPS:
            raise ValueError(f"unknown backdrop: {item['scene']}")
    return found


def rewards_of(person: Personality, entry: Mapping | None = None) -> dict:
    """What someone gives, from their entry in the file or made from their own description."""
    entry = entry or {}
    place = {**PLACE, **entry.get("place", {})}
    if place["shape"] not in SHAPES:
        raise ValueError(f"unknown shape: {place['shape']}")
    # Their own habits of thinking make the powers of someone who has none written down.
    # A habit can also be a long text, of which the first sentence is enough here.
    first = [re.split(r"(?<=[.!?])\s", habit)[0][:300] for habit in person.thinking]
    habits = [first[i % len(first)] for i in range(len(POWERS))]
    made = [
        f"{emoji} | {title} | Anything you want {person.name}'s take on | "
        f"Works on it this way: {habit.replace('|', '/').rstrip('.')}"
        for (emoji, title), habit in zip(POWERS, habits, strict=True)
    ]
    return {
        "place": place,
        "rooms": _with_levels(
            entry.get("rooms", ROOMS), ("scene", "name", "emoji", "thing"), ROOM_LEVELS
        ),
        "stories": _with_levels(
            entry.get("stories", STORIES), ("scene", "title", "premise"), STORY_LEVELS
        ),
        "powers": _with_levels(
            entry.get("powers", made), ("emoji", "title", "give", "does"), POWER_LEVELS
        ),
    }


def read_rewards(folders: Iterable[Path]) -> dict[str, Mapping]:
    """The entries by personality id. One in a later folder replaces an earlier one."""
    found: dict[str, Mapping] = {}
    for folder in folders:
        try:
            found.update(tomllib.loads((folder / FILE).read_text(encoding="utf-8")))
        except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError):
            continue
    return found


Line = Annotated[str, Field(min_length=1, max_length=2000)]
Short = Annotated[str, Field(max_length=200)]


class Said(BaseModel):
    mine: bool  # said by the person using the app
    text: Line


class Ask(BaseModel):
    person: Annotated[str, Field(max_length=100)]
    route: str | None = None


class CardsAsk(Ask):
    chat: Annotated[list[Said], Field(min_length=1, max_length=80)]
    count: Annotated[int, Field(ge=1, le=10)]


class Scene(BaseModel):
    text: Annotated[str, Field(min_length=1, max_length=4000)]
    choice: Annotated[str, Field(min_length=1, max_length=300)]


class StoryAsk(Ask):
    story: Annotated[int, Field(ge=0, lt=len(STORY_LEVELS))]
    past: Annotated[list[Scene], Field(max_length=CHOICES)] = []


class PowerAsk(Ask):
    power: Annotated[int, Field(ge=0, lt=len(POWER_LEVELS))]
    text: Annotated[str, Field(min_length=1, max_length=4000)]


class PlaceAsk(Ask):
    room: Annotated[int, Field(ge=0, lt=len(ROOM_LEVELS))]
    thing: Annotated[str, Field(min_length=1, max_length=80)]
    note: Short = ""
    things: Annotated[list[Short], Field(max_length=80)] = []


def read_cards(text: str, chat: Sequence[Said], count: int) -> list[dict]:
    """The picks that point at a real line by the personality, each line once."""
    found: dict[int, str] = {}
    for line in text.splitlines():
        match = re.match(r"\W*(\d+)\W*\|\s*(.+)", line)
        if not match:
            continue
        at, title = int(match[1]) - 1, match[2].strip(' |*"“”.')
        if 0 <= at < len(chat) and not chat[at].mine and title and len(title) <= 60:
            found.setdefault(at, title)
    return [{"at": at, "title": title} for at, title in list(found.items())[:count]]


def read_scene(text: str) -> dict:
    """A scene and its choices, or an ending with its title."""
    story: list[str] = []
    choices: list[str] = []
    title = ""
    for line in text.strip().splitlines():
        line = line.strip().strip("*").strip()
        if match := re.match(r"\**([1-3])\**\s*[.):]\s*(.+)", line):
            choices.append(match[2].strip("* "))
        elif match := re.match(r"#*\s*Ending:\s*\**(.+)", line, re.IGNORECASE):
            title = match[1].strip('* "“”.')
        elif line:
            story.append(line)
    return {"text": "\n\n".join(story), "choices": choices[:3], "title": title[:80]}


def read_place(text: str) -> dict:
    said = re.search(r"SAY:\s*(.+)", text, re.IGNORECASE)
    # Some models leave out the bar between the emoji and the name.
    added = re.search(r"ADD:\s*([^\w\s|]+)[\s|]+([^|\n]+)", text, re.IGNORECASE)
    thing = None
    if added:
        emoji, name = added[1].strip(), added[2].strip(' *."“”')
        if name:
            thing = {"emoji": emoji, "name": name[:80]}
    return {"say": said[1].strip(' *"“”')[:400] if said else "", "add": thing}


def story_ask(name: str, story: Mapping, past: Sequence[Scene]) -> str:
    told = "\n\n".join(f"{scene.text}\n(They chose: {scene.choice})" for scene in past)
    which = ("first", "second", "third", "fourth")
    last = len(past) >= CHOICES
    step = STORY_END if last else STORY_NEXT
    return STORY_ASK.format(
        title=story["title"],
        premise=story["premise"],
        name=name,
        past=f"\nThe story so far:\n{told}\n" if past else "",
        step=step.format(
            name=name, which="" if last else which[len(past)], follow=FOLLOW[bool(past)]
        ),
    )


def voice_of(person: Personality) -> str:
    return VOICE.format(name=person.name, speech=person.speech)


def reward_routes(
    router: Router, people: Callable[[], Mapping[str, Personality]], folders: Sequence[Path]
) -> APIRouter:
    api = APIRouter(prefix="/api/rewards")

    def everything(person: Personality) -> dict:
        try:
            return rewards_of(person, read_rewards(folders).get(person.id))
        except (ValueError, TypeError, AttributeError):
            # A mistake in the file should not take the rewards away.
            return rewards_of(person)

    def who(ask: Ask) -> Personality:
        person = people().get(ask.person)
        if not person:
            raise HTTPException(404, "They are not here any more.")
        return person

    async def write(ask: Ask, person: Personality, question: str) -> str:
        text = ""
        async for event in router.reply(
            [{"role": "user", "content": question + voice_of(person)}],
            ask.route,
            system=person.prompt(FRIENDS.format(name=person.name)),
            temperature=person.temperature,
        ):
            if event["type"] == "token":
                text += event["text"]
            elif event["type"] == "error":
                raise HTTPException(503, event["message"])
        return text.strip()

    @api.get("")
    def rewards() -> dict[str, dict]:
        return {id: everything(person) for id, person in people().items()}

    @api.post("/cards")
    async def cards(ask: CardsAsk) -> dict:
        person = who(ask)
        chat = "\n".join(
            f"{i}. {'You' if line.mine else person.name}: {' '.join(line.text.split())[:240]}"
            for i, line in enumerate(ask.chat, 1)
        )
        question = CARD_ASK.format(name=person.name, count=ask.count, chat=chat)
        return {"cards": read_cards(await write(ask, person, question), ask.chat, ask.count)}

    @api.post("/story")
    async def story(ask: StoryAsk) -> dict:
        person = who(ask)
        told = everything(person)["stories"][ask.story]
        scene = read_scene(await write(ask, person, story_ask(person.name, told, ask.past)))
        if not scene["text"]:
            raise HTTPException(503, "The story stopped before it began. Try again.")
        return scene

    @api.post("/power")
    async def power(ask: PowerAsk) -> dict:
        person = who(ask)
        chosen = everything(person)["powers"][ask.power]
        question = POWER_ASK.format(title=chosen["title"], does=chosen["does"], text=ask.text)
        return {"text": await write(ask, person, question)}

    @api.post("/place")
    async def place(ask: PlaceAsk) -> dict:
        person = who(ask)
        found = everything(person)
        question = PLACE_ASK.format(
            place=found["place"]["name"],
            rooms=", ".join(room["name"] for room in found["rooms"][: ask.room + 1]),
            things=", ".join(ask.things) or "nothing",
            room=found["rooms"][ask.room]["name"],
            thing=ask.thing,
            note=f' ("{ask.note}")' if ask.note else "",
        )
        return read_place(await write(ask, person, question))

    return api
