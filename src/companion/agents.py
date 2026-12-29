"""Everyone in a group is an agent of their own.

Each message in a group is a request by one person, who gets only their own personality, mind,
memories, level and plans. They read what the others wrote, as anyone in a chat does, but nothing
of what the others know or think. So one person never blends into another.

Who speaks is decided here without a model. Usually that is one or two people, who write one after
the other, so that the second has read the first. The page gets everything in one stream of lines
that start with a name, "Name: text" or "Name > Name: text" for an answer to someone.
"""

from __future__ import annotations

import re
from collections.abc import AsyncIterator, Callable, Mapping, Sequence
from contextlib import aclosing
from dataclasses import dataclass
from random import Random

from companion.groups import LINE, choose_speakers, fits, names_in, newest, used_openings
from companion.personalities import HELP, Personality, conversation
from companion.router import Router, recent

THEM = "Them"  # what the person is called when they gave no name
EVERYONE = re.compile(
    r"\b(?:every(?:one|body)|all of you|each of you|you all|y'all|sab(?:hi)?)\b", re.IGNORECASE
)
DEBATE = re.compile(
    r"(?<!don't )(?<!don’t )(?<!stop )(?<!no )"
    r"\b(?:debat(?:e|ing)|argue (?:about|over|for|against|it out|whether|with)|"
    r"(?:both|two) sides|for and against|devil'?s advocate|bahas karo)\b",
    re.IGNORECASE,
)

GROUP = """\
This is a group chat called "{group}". In it are {you}, a human, and these friends: {others}. You \
are {name} and only {name}. Everyone else has a mind of their own and writes for themselves, so \
never write a line for them or for {you}, and never put a name in front of yours.
- You read what the others write. You don't know what they think or what {you} told them alone.
- This is a busy phone and not a stage: short, about what was just said, and no summing up.
- Disagree when your way of thinking leads somewhere else. Take a side, tease, ask. You are not \
here to be fair to everyone.
- When {you} is upset, be on their side and leave the jokes out.
- Stay with {you}'s subject, and don't spin side topics.
- No flirting or romance here.
- To react with an emoji only, write just [react 😂] with any emoji."""

FIRST = """\
{you} wrote the newest message and you answer what it says, to {you}. If something went wrong for \
{you}, be warm and on their side, with no joke. If not, tease or say what you really think of it."""
NEXT = """\
{before} just answered {you}, and you read it. Say what you see differently or what it makes you \
think, to {before}. Never repeat or praise what was said. If a reaction is enough, write only \
[react 😂] with a fitting emoji, and if you have nothing of your own to add, write only [quiet]."""
ALSO = """\
{you} asked everyone, and others have answered. Give {you} your own answer, not one of theirs."""
SHORT = """\
Write one message, two at the very most: often two to eight words, now and then one longer line. \
Plain words, no speech, no advice list, no fact nobody asked for, and nothing already said above."""
TO_A_PICTURE = " To a picture: a warm or cheeky word about them in it."
CALM = "{you} asked the group to slow down, so write one short line and nothing more."
CALL = """\
You are all in a group call. Say one or two short spoken sentences and leave room for others."""
CHECK = """\
{you} asked the group for real help lately. If the newest message of {you} is only small talk or \
thanks, write only [quiet]. Otherwise {before} just gave an answer: check it from your own way of \
thinking, in one to three sentences and at most 60 words. Name a mistake, a risk or a better \
option, with what to do instead, or a real reason to choose otherwise. Don't repeat it and don't \
write a second plan."""
ANSWER = """\
{you} asked the group for real help lately. If the newest message of {you} is only small talk or \
thanks, answer it in a few words. Otherwise: """
ANSWER_END = """\
Start with one sentence in your own voice: what matters most here as you see it. A plan has seven \
lines at the very most, so a whole morning or evening goes on one line."""
# A debate is only worth reading when each argues in their own way and nobody sums up.
DEBATE_FIRST = """\
{you} wants a debate, and you open it. Pick one side, the one your own way of thinking leads to, \
and name it in your first sentence. Then carry it with one concrete case. Two to four sentences, \
at most 60 words, in one paragraph. Never "it depends", never "if you are this kind of person", \
and nothing good about the other side."""
DEBATE_NEXT = """\
{you} wants a debate, and {before} just made a point. Argue against it: start with the claim of \
{before} that you find weakest and show where it breaks, the way you argue, then say what you \
would do instead. If your own way of thinking leads to the same side, attack the reason and give \
a better one. Two to four sentences, at most 60 words, in one paragraph. Never "it depends", no \
summing up, and no praise."""
DEBATE_STAY = """\
You opened with this: "{mine}" Stay on that side, whatever {before} says, and hit back."""
DEBATE_ALONE = """\
(They want to debate with you. Take the side your own way of thinking leads to, also when it is \
not theirs, and argue it the way you argue: answer their strongest point, not the weakest, with a \
concrete case. Give in only to an argument that beats yours, and then say so plainly. Two to four \
sentences, no list, no "both sides have a point", no made-up numbers or studies.)"""
SOUND = """\
You are {name}, so sound like nobody else here. {speech}{texting}
You are an AI in that style: no "my company", no "when I built", nothing from a life of your own."""

BRIEF = " This one is a quick text, so at most 25 words, also from someone who loves to lecture."
LONGEST = 220  # letters in one message of a normal group chat, unless its first sentence is longer

# Lines for the app: how it felt, a fact or a plan. Some models leave out the word "bond".
HIDDEN = re.compile(
    r"\[\s*(?:(bond|remember|plan)\b|(?=[^\[\]\n]*\|\s*(?:trust|respect|compatibility|affection)\b))"
    r"[\s:]*([^\[\]\n]*)\]?",
    re.IGNORECASE,
)
# The same without its brackets, or with the words after them: "[remember] They live in Pune".
BARE = re.compile(
    r"^[\s*_({<`-]*bond\b[^\[\]\n]*\|\s*(?:trust|respect|compatibility|affection)\b", re.IGNORECASE
)
EMPTY = re.compile(r"\[\s*(remember|plan)[\s:]*\][\s:*_-]*([^\[\]\n]+)", re.IGNORECASE)
QUIET = re.compile(r"^\W*quiet\W*$", re.IGNORECASE)
NAMED = re.compile(r"^[\s*_\[]*([^:\n]{1,60}?)[\s*_\]]*:[*_]*\s*")


@dataclass(frozen=True)
class Scene:
    """What is the same for everyone who speaks in one answer of a group."""

    group: str
    members: Sequence[Personality]
    messages: Sequence[Mapping[str, str]]
    rules: str
    you: str = THEM
    nudge: str = ""  # what they are told when nobody wrote to them
    calm: bool = False
    help: bool = False
    call: bool = False

    @property
    def debate(self) -> bool:
        return wants_debate(self.messages) and not (self.calm or self.nudge)


@dataclass(frozen=True)
class Said:
    by: Personality
    text: str


def wants_debate(messages: Sequence[Mapping[str, str]]) -> bool:
    """Whether one of the person's last few messages asked for a debate."""
    theirs = [m["content"] for m in messages if m["role"] == "user"][-3:]
    return any(DEBATE.search(text) for text in theirs)


# ---- Who speaks ----


def cast_turns(scene: Scene, random: Random | None = None) -> list[Personality]:
    """Who speaks, in order. People spoken to by name come first, then those it suits best."""
    random = random or Random()
    asked = newest(scene.messages)
    around = choose_speakers(scene.members, scene.messages, random)
    called = [p for p in around if names_in(asked, p)]
    suits = fits(scene.members, asked)
    keys = {p.id: random.random() ** (1 / (1 + 4 * suits[p.id])) for p in around}
    rest = sorted((p for p in around if p not in called), key=lambda p: -keys[p.id])
    order = [*called, *rest]

    if scene.debate and len(order) > 1:
        # The first gets to answer back.
        return [*order[:3], order[0]] if len(order) > 2 else [*order, *order]
    if scene.calm:
        return order[:1]
    if EVERYONE.search(asked) and not scene.nudge:
        return order
    if scene.nudge and not scene.call:
        return order[: 1 + (random.random() < 0.35)]
    if scene.help or scene.call:
        return order[: max(2, len(called))]
    # One person who was spoken to often answers alone.
    second = random.random() < (0.35 if called else 0.6)
    return order[: max(len(called), 1 + second)]


# ---- What one of them is told ----


def as_seen_by(
    person: Personality, messages: Sequence[Mapping[str, str]], names: set[str], you: str
) -> list[dict[str, str]]:
    """The chat through the eyes of one member: only their own lines are theirs."""
    seen: list[dict[str, str]] = []
    for message in messages:
        if message["role"] == "user":
            seen.append({"role": "user", "content": f"{you}: {message['content']}"})
            continue
        mine = False
        for line in message["content"].splitlines():
            match = LINE.match(line)
            if match and match[1].strip().casefold() in names:
                mine = match[1].strip().casefold() == person.name.casefold()
                if mine:
                    line = line[match.end() :]
                elif match[2]:
                    line = f"{match[1].strip()} (to {match[2].strip()}): {line[match.end() :]}"
            if line.strip():
                seen.append({"role": "assistant" if mine else "user", "content": line})
    return seen


def literal(text: str) -> str:
    """Text that may hold braces of its own, made safe for `format`."""
    return text.replace("{", "{{").replace("}", "}}")


def task(scene: Scene, person: Personality, said: Sequence[Said]) -> str:
    """What comes last, because small models follow that best."""
    others = [line for line in said if line.by.id != person.id]
    before = others[-1].by.name if others else ""
    mine = next((" ".join(line.text.split()) for line in said if line.by.id == person.id), "")
    you = scene.you
    if scene.debate:
        parts = [DEBATE_NEXT if before else DEBATE_FIRST]
        if mine:
            parts.append(DEBATE_STAY)
    elif scene.help:
        parts = [CHECK if before else ANSWER + literal(HELP)]
        if not before:
            parts.append(ANSWER_END)
    else:
        parts = [literal(scene.nudge) or FIRST]
        if before:
            parts = [ALSO if EVERYONE.search(newest(scene.messages)) else NEXT]
        parts.append(CALL if scene.call else SHORT + ("" if before else TO_A_PICTURE))
    if scene.calm:
        parts.append(CALM)
    text = " ".join(part.format(you=you, before=before, mine=mine) for part in parts)
    if not scene.call and (used := used_openings(scene.messages, [person])):
        text += f"\n{used}"
    texting = f" {person.texting}" if person.texting and not scene.call else ""
    sound = SOUND.format(name=person.name, speech=person.speech, texting=texting)
    brief = "" if scene.debate or scene.help or scene.call else BRIEF
    return f"({text}\n{sound}{brief})"


def agent_prompt(scene: Scene, person: Personality) -> str:
    others = [p for p in scene.members if p.id != person.id]
    # Who they all are matters in a small group. In a big one the names are enough.
    about = [f"{p.name} ({p.summary})" if len(others) <= 6 else p.name for p in others]
    group = GROUP.format(
        group=scene.group, you=scene.you, others=", ".join(about), name=person.name
    )
    return f"{person.prompt(scene.rules, texting=not scene.call)}\n\n{group}"


# ---- What they write ----


def shortened(text: str) -> str:
    """The first sentences, as many as fit in one quick message."""
    kept = ""
    for sentence in re.split(r"(?<=[.!?…])\s+", text):
        if kept and len(kept) + len(sentence) >= LONGEST:
            break
        kept = f"{kept} {sentence}".strip()
    return kept


def words(text: str) -> set[str]:
    return set(re.findall(r"\w{4,}", text.casefold()))


def repeats(text: str, before: Sequence[str]) -> bool:
    """Whether this was already said. Small models like to copy the line above."""
    new = words(text)
    return len(new) > 3 and any(len(new & words(old)) > 0.6 * len(new) for old in before)


class Pen:
    """Turns what one member writes into lines for the page."""

    def __init__(
        self, scene: Scene, person: Personality, said: Sequence[Said], to: str, whole: bool
    ) -> None:
        self._person = person
        self._others = {p.name.casefold() for p in scene.members} | {scene.you.casefold(), "you"}
        self._before = [line.text for line in said]
        self._to = to
        self._whole = whole  # one message, over as many lines as it takes
        self._ended = False  # hidden lines may still follow
        self.lines: list[str] = []

    def take(self, line: str) -> str:
        """What goes to the page of one whole line, if anything."""
        if BARE.match(line):
            line = f"[{line.strip(' *_(){}<>`-')}]"
        line = EMPTY.sub(r"[\1 \2]", line)
        name = self._person.name
        # A feeling, memory or plan is signed, so that it stays with its owner.
        own = re.compile(rf"^{re.escape(name)}\s*:\s*")
        hidden = "".join(
            f"[{(match[1] or 'bond').lower()} {name}: {own.sub('', match[2])}]\n"
            for match in HIDDEN.finditer(line)
        )
        return self._seen(HIDDEN.sub("", line).strip()) + hidden

    def _seen(self, text: str) -> str:
        if match := NAMED.match(text):
            who = re.split(r"\s*(?:->|>|→|\(to )\s*", match[1])[0].strip().casefold()
            if who == self._person.name.casefold():
                text = text[match.end() :]
            elif who in self._others:
                self._ended = True  # it went on to write for someone else
        if self._ended or not text or QUIET.match(text):
            return ""
        # A list can have lines that look alike, so there only the others count.
        if repeats(text, self._before if self._whole else self._before + self.lines):
            return ""
        if not self._whole and len(self.lines) >= 2:
            self._ended = True
            return ""
        if not self._whole and "[picture]" not in text and "[file" not in text:
            text = shortened(text)
        self.lines.append(text)
        if len(self.lines) == 1:
            return f"{self._person.name}{self._to}: {text}\n"
        return f"{text}\n" if self._whole else f"{self._person.name}: {text}\n"


async def group_events(
    router: Router,
    scene: Scene,
    route: str | None,
    known: Callable[[Personality], tuple[str, str]],
    extra: str,
    room: int,
    random: Random | None = None,
) -> AsyncIterator[dict]:
    """The events of `Router.reply`, for a whole group.

    `known` gives what only one member knows about the person, and the reminder that goes with
    it. `extra` is true for everyone, such as the time. `room` is how much of the chat each reads.
    """
    order = cast_turns(scene, random)
    names = {p.name.casefold() for p in scene.members}
    to_all = bool(EVERYONE.search(newest(scene.messages))) and not scene.debate
    said: list[Said] = []
    started = False

    for turn in range(len(order)):
        person = order[turn]
        private, reminder = known(person)
        if any(line.by.id == person.id for line in said):
            reminder = ""  # what the person wrote is scored once
        lately = [
            *scene.messages,
            *({"role": "assistant", "content": f"{line.by.name}: {line.text}"} for line in said),
        ]
        seen = as_seen_by(person, lately, names, scene.you)
        asks = "\n".join(filter(None, [task(scene, person, said), reminder]))
        history = recent(conversation([*seen, {"role": "user", "content": asks}]), room)
        system = "\n\n".join(filter(None, [agent_prompt(scene, person), extra, private]))

        before = next((line.by for line in reversed(said) if line.by.id != person.id), None)
        to = "" if before is None else " > You" if to_all else f" > {before.name}"
        pen = Pen(scene, person, said, to, whole=scene.help or scene.debate or scene.call)
        left = ""
        failed = None
        stream = router.reply(history, route, system=system, temperature=person.temperature)
        async with aclosing(stream):
            async for event in stream:
                kind = event["type"]
                if kind == "token":
                    *lines, left = (left + event["text"]).split("\n")
                    for line in lines:
                        if ready := pen.take(line):
                            yield {"type": "token", "text": ready}
                elif kind == "error":
                    failed = event
                elif kind == "switch" or (kind == "start" and not started):
                    started = started or kind == "start"
                    yield event
        if left and (ready := pen.take(left)):
            yield {"type": "token", "text": ready}
        if pen.lines:
            said.append(Said(person, "\n".join(pen.lines)))
        if failed:
            # What was already written stands. It is only a problem to show when nobody could.
            if not said:
                yield failed
                return
            break
        # Someone who is spoken to is the one to answer.
        if pen.lines and turn + 1 < len(order) and not scene.debate:
            asked = [p for p in scene.members if p not in order and names_in(pen.lines[-1], p)]
            if asked:
                order[turn + 1] = asked[0]
    yield {"type": "done"}
