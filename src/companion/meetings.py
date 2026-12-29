"""Discussions, meetings and conferences.

In a group chat one model writes for everybody. Here each turn is a request of its own, written by
one character who has only their own personality, their own opinion and their own private thoughts.
They hear what the others say, not what the others think. Before it starts, each of them works out
where they stand, and after each turn they say whether their mind has changed.

Who speaks next is decided on the page (static/meeting-plan.js), which also keeps everything. This
file only writes: what everyone thinks beforehand, one turn, and the notes at the end.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from companion.clock import now
from companion.personalities import Personality
from companion.router import Router

MOST = 8  # people who take part; the same limit as in static/meeting-plan.js
HEARD = 5000  # characters of what was said before a turn, so that a free limit lasts longer
NOTED = 11_000  # and before the notes
LONG = 2500  # tokens for what covers everyone at once, thinking included

Kind = Literal["discussion", "meeting", "conference"]
Act = Literal["open", "talk", "steer", "propose", "vote", "speech", "ask", "answer", "end"]
Line = Annotated[str, Field(max_length=300)]
Name = Annotated[str, Field(max_length=60)]

ABOUT = {
    "discussion": 'an open discussion about "{topic}". Nobody has to win and nothing has to be '
    "decided. People say what they really think and argue about it.",
    "meeting": 'a meeting with one goal: "{topic}". It has to end with decisions and with who '
    "does what.",
    "conference": 'a small conference about "{topic}". People give short talks and then take '
    "questions.",
}

RULES = """\
You are in {about} Taking part: {names}, and {you}, the person who called it, who is a human.
You are only {name}. The others speak for themselves, so never write their lines or {you}'s.

How you take part:
- Your way of thinking decides what you notice, what you care about and what you argue for. Two \
people with other heads would not say what you are about to say.
- Speak to what was just said, by its content. Quote a word of it, take it apart, build on it, ask \
the question it dodges. Don't sum up what others said and don't repeat a point.
- Disagree openly when you disagree, and say what it would take to convince you. Side with someone \
when they are right, also against your friends. Give in when an argument beats yours, and not \
before. Politeness is no reason to agree.
- Be concrete: an example, a number, a case, a consequence. When you don't know, say so.
- Talk the way you talk. No headings, no lists, no "great point", no "as an AI".

You are an AI in someone's style and not that person. {real}Don't make up a life, a job, a family \
or things that happened to you, and don't make up facts, studies or sources."""
REAL = (
    "What {person} really thinks about this is for them to say: these are your own arguments, "
    "reasoned the way they reason, never a quote or a claim about them. Leave elections, parties "
    "and other people's private lives alone. "
)

ACTS = {
    "open": "You speak first, so there is nothing to answer yet. Say straight away "
    "what you think and why it matters, and leave something "
    "the others will want to answer. Two to four sentences.",
    "talk": "Say your next bit. Usually one to three sentences, and one short remark is fine.",
    "steer": "You lead this meeting, in your own way. In two or three sentences: name the one "
    "thing that is still in the way of the goal, and ask the person best placed to settle it.",
    "propose": "You lead this meeting and time is nearly up. Put one concrete plan on the table in "
    "three or four sentences: what is decided and which of the people here does what. Use what was "
    "said, including the objections. Ask who can't live with it.",
    "vote": "Answer the plan that was just proposed: in, out, or in if one thing changes. Say "
    "what you will do yourself. One or two sentences.",
    "speech": 'It is your turn to give your talk, called "{title}". Speak for about 130 to 180 '
    "words, in two or three short paragraphs. Start with something that makes people sit up, make "
    "one point that only you would make, carry it with one good example, and end on a line worth "
    "remembering. No greeting and no thanks.",
    "ask": "The talk is over and you are in the audience. Ask the speaker one question, a real "
    "one that goes for the weakest or the most interesting part. One or two sentences.",
    "answer": "Answer the question you were just asked, honestly, also when it hurts. Two to four "
    "sentences.",
    "end": "Close it in one or two sentences, with what you take away yourself. No summary.",
}
HOST = {
    "conference": "You host this conference, in your own way. In two or three sentences: say why "
    "the subject matters and who speaks first. The talks, in order: {programme}.",
    "meeting": "You lead this meeting, in your own way. In two or three sentences: say what has "
    "to be decided today, say where you stand yourself, and ask one of them to start.",
}

SOUND = """\
How {name} sounds: {speech}
Say it out loud the way {name} would at a table with friends: plain spoken words, about real \
things you can picture. If you argue with something, take one everyday case and show where it \
breaks. Never talk in general words like trust, integrity, balance or values without a case. No \
studies, years, percentages or statistics: you would be making them up. Hold on to your own \
opinion: drifting to the middle is dull, and only a good argument moves you."""
AGAIN = """\
You were about to say this again, nearly word for word: "{text}"
Everyone heard it. Say something they have not heard from you: a new case, a question, a jab at \
what the last speaker said, or a point you give them."""

FORM = """\
Answer in exactly this form, each part on its own line and nothing else:
THINK: what really goes through your head right now. Private, one honest sentence.
TO: the name of the person you are answering, or everyone
SAY: what you say out loud
STANCE: your own opinion about "{topic}", in at most fifteen words. The same as before, unless \
someone really changed your mind
FIRM: a number from 1 (easy to convince) to 5 (will not move)
NEXT: the name of the person you want to hear now, or anyone"""

PREPARE = """\
{names} are about to be in {about}
Work out in advance what each of them thinks. Reason from the way that one thinks, not from what \
would be nice. They must not all agree: find where these heads really clash on this subject. For a \
real person this is your guess at how someone who reasons like that would argue, never a claim \
about them. Leave elections, parties and private lives alone.

Write exactly one line for each of them, with these six parts and | between them, and nothing else:
Name | what they think, in at most fifteen words | why, in at most twenty words | how firm, 1 to 5 \
| how much they want to talk about it, 1 to 5 | who of the others they will clash with most{talk}
{example}"""

NOTES = {
    "discussion": """\
Write the notes of this discussion, in this form:
*Where everyone ended up*
one line for each person: name, colon, their position at the end, and what changed if it did
*What it came down to*
one or two sentences on the point that really divided them
*Still open*
one or two questions nobody answered""",
    "meeting": """\
Write the notes of this meeting, in this form:
*Decided*
one line for each decision that was really made. If something was not decided, don't pretend.
*Who does what*
one line for each person who took something on: name, colon, the task
*Still open*
what is not settled, and who objected to what""",
    "conference": """\
Write the notes of this conference, in this form:
*The talks*
one line for each speaker: name, colon, the one idea to remember
*Best question*
the question that did most, who asked it, and what came of it
*Worth thinking about*
one or two sentences on what the talks say together, or where they contradict each other""",
}
NOTES_RULES = """\
You take notes. Use only what was said, in plain and short words, as neutral as you can. Start \
lines under a heading with "- ". No other headings, no introduction and no closing words. {you} is \
the human who called it: give them a task only if they took it on themselves."""


class Mind(BaseModel):
    """What someone thinks, and nobody else can see but the person at the screen."""

    stance: Line = ""
    why: Line = ""
    thought: Line = ""
    firm: Annotated[int, Field(ge=1, le=5)] = 3
    title: Line = ""


class Said(BaseModel):
    by: Annotated[str, Field(max_length=100)] = ""  # empty for the person at the screen
    to: Annotated[str, Field(max_length=100)] = ""
    text: Annotated[str, Field(max_length=20_000)]


class Occasion(BaseModel):
    kind: Kind
    topic: Annotated[str, Field(min_length=1, max_length=300)]
    who: Annotated[list[str], Field(min_length=2, max_length=MOST)]
    your_name: Annotated[str, Field(max_length=60)] = ""
    route: str | None = None


class Turn(Occasion):
    act: Act
    by: str
    lead: str = ""
    speakers: Annotated[list[str], Field(max_length=MOST)] = []  # of a conference, in order
    minds: dict[str, Mind] = {}
    said: Annotated[list[Said], Field(max_length=400)] = []


class Notes(Occasion):
    said: Annotated[list[Said], Field(min_length=1, max_length=400)]


def one_line(text: str) -> str:
    return " ".join(text.split())


def listed(names: Sequence[str]) -> str:
    return " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))


def person_name(occasion: Occasion, people: Mapping[str, Personality]) -> str:
    """What the person at the screen is called in what the models read."""
    name = one_line(occasion.your_name).replace(":", "")
    taken = {people[id].name.casefold() for id in occasion.who if id in people}
    return name if name and name.casefold() not in taken else "The human"


def transcript(
    said: Sequence[Said], people: Mapping[str, Personality], you: str, limit: int
) -> str:
    """What was said, newest kept. Each line starts with who spoke."""

    def name(id: str) -> str:
        return people[id].name if id in people else you if id == "you" else id

    lines: list[str] = []
    used = 0
    for line in reversed(said):
        to = f" (to {name(line.to)})" if line.to else ""
        text = f"{name(line.by) if line.by else you}{to}: {one_line(line.text)}"
        used += len(text)
        if lines and used > limit:
            lines.append("(earlier parts left out)")
            break
        lines.append(text)
    return "\n".join(reversed(lines))


def turn_prompt(turn: Turn, people: Mapping[str, Personality]) -> tuple[str, str]:
    """What one character is told, and what they are asked. Only their own mind is in it."""
    person = people[turn.by]
    you = person_name(turn, people)
    topic = one_line(turn.topic)
    names = listed([people[id].name for id in turn.who])
    real = REAL.format(person=person.inspired_by) if person.is_real else ""
    rules = RULES.format(
        about=ABOUT[turn.kind].format(topic=topic),
        names=names,
        you=you,
        name=person.name,
        real=real,
    )
    system = person.prompt(rules) + f"\n\nFor them it is {now():%A, %H:%M}."

    mind = turn.minds.get(turn.by, Mind())
    ask = []
    if mind.stance:
        why = f" Because: {one_line(mind.why)}." if mind.why else ""
        ask.append(f"What you think so far: {one_line(mind.stance)}.{why} Firm: {mind.firm} of 5.")
    if mind.thought:
        ask.append(f"What you thought last time and did not say: {one_line(mind.thought)}")
    if turn.said:
        ask.append("What was said:\n" + transcript(turn.said, people, you, HEARD))
    else:
        ask.append("Nobody has said anything yet.")
    if mine := [line.text for line in turn.said if line.by == turn.by][-2:]:
        ask.append(
            "You said these already, so say something new: " + " / ".join(map(one_line, mine))
        )

    job = ACTS[turn.act].format(title=one_line(mind.title) or topic)
    if turn.act == "open" and turn.by == turn.lead and turn.kind in HOST:
        programme = "; ".join(
            f'{people[id].name}, "{one_line(turn.minds.get(id, Mind()).title) or topic}"'
            for id in turn.speakers
            if id in people
        )
        job = HOST[turn.kind].format(programme=programme)
    last = turn.said[-1] if turn.said else None
    if last and not last.by and turn.act in ("talk", "answer"):
        job += f" {you} just spoke, so answer that first."
    ask.append(f"Now it is your turn, {person.name}. {job}")
    # Small models follow what comes last, and otherwise everyone ends up sounding like an essay.
    ask.append(SOUND.format(name=person.name, speech=one_line(person.speech)))
    ask.append(FORM.format(topic=topic))
    return system, "\n\n".join(ask)


PART = re.compile(r"^[\s*_#>-]*(THINK|TO|SAY|STANCE|FIRM|NEXT)[\s*_]*:[\s*_]*", re.MULTILINE)


def clean(text: str, name: str) -> str:
    """What someone says, without the marks models put around it."""
    text = re.sub(r"^\s*[-*•#]+\s+", "", text.strip(), flags=re.MULTILINE)
    text = re.sub(rf"^[*_\s]*{re.escape(name)}[*_\s]*(?:\([^)]*\))?[*_\s]*:[*_\s]*", "", text)
    if match := re.fullmatch(r'"([^"]*)"|“([^“”]*)”', text, re.DOTALL):
        text = match[1] or match[2]
    return re.sub(r"\n{2,}", "\n\n", text).strip()


def number(text: str, otherwise: int) -> int:
    found = re.search(r"[1-5]", text)
    return int(found[0]) if found else otherwise


def read_turn(
    text: str, turn: Turn, people: Mapping[str, Personality], you: str
) -> dict[str, object] | None:
    """The parts of a turn, or None when nothing was said."""
    me = people[turn.by].name
    pieces = PART.split(text)
    parts: dict[str, str] = {}
    for label, value in zip(pieces[1::2], pieces[2::2], strict=True):
        parts.setdefault(label, value)
    # A model that forgets the form has usually just said it.
    said = clean(parts["SAY"] if "SAY" in parts else "" if parts else text, me)
    if not said:
        return None

    names = {people[id].name.casefold(): id for id in turn.who if id != turn.by}
    names |= {you.casefold(): "you", "you": "you"}

    def who(label: str) -> str | None:
        return names.get(re.sub(r"^\W+|\W+$", "", parts.get(label, "")).casefold())

    before = turn.minds.get(turn.by, Mind())
    return {
        "text": said,
        "to": who("TO") if turn.said else None,
        "next": who("NEXT"),
        "thought": one_line(clean(parts.get("THINK", ""), me))[:300],
        "stance": one_line(clean(parts.get("STANCE", ""), me))[:300] or before.stance,
        "firm": number(parts.get("FIRM", ""), before.firm),
    }


def repeats(text: str, turn: Turn) -> bool:
    """Whether someone already said this. Small models copy their own last line now and then."""
    words = set(re.findall(r"\w{4,}", text.casefold()))
    before = [
        set(re.findall(r"\w{4,}", line.text.casefold())) for line in turn.said if line.by == turn.by
    ]
    return len(words) > 3 and any(len(words & old) > 0.6 * len(words) for old in before)


def prepare_prompt(occasion: Occasion, people: Mapping[str, Personality]) -> tuple[str, str]:
    cast = [people[id] for id in occasion.who]
    talks = occasion.kind == "conference"
    a, b = cast[0].name, cast[1].name
    ask = PREPARE.format(
        names=listed([p.name for p in cast]),
        about=ABOUT[occasion.kind].format(topic=one_line(occasion.topic)),
        talk=" | a title for their talk, at most eight words" if talks else "",
        example="For example, about pineapple on pizza:\n"
        f"{a} | Sweet and salty belong together and pizza is no holy text | Rules about food are "
        f"habits that forgot where they came from | 4 | 5 | {b}"
        + (" | Heresy tastes good" if talks else ""),
    )
    ask = ask.replace("these six parts", "these seven parts") if talks else ask
    return "\n\n".join(["You know these people well.", *(p.part() for p in cast)]), ask


def read_minds(
    text: str, occasion: Occasion, people: Mapping[str, Personality]
) -> dict[str, dict[str, object]]:
    """Everyone gets a mind, also those the model forgot."""
    ids = {people[id].name.casefold(): id for id in occasion.who}

    def who(name: str) -> str | None:
        return ids.get(re.sub(r"^[\W\d]+|\W+$", "", name).casefold())

    minds: dict[str, dict[str, object]] = {}
    for line in text.splitlines():
        parts = [clean(part, "") if part.strip() else "" for part in line.strip(" |").split("|")]
        id = who(parts[0])
        if not id or len(parts) < 2 or id in minds:
            continue
        parts += [""] * (7 - len(parts))
        clash = who(parts[5])
        minds[id] = {
            "stance": parts[1][:300],
            "why": parts[2][:300],
            "firm": number(parts[3], 3),
            "eager": number(parts[4], 3),
            "clash": clash if clash != id else None,
            "title": parts[6][:120],
        }
    blank = {"stance": "", "why": "", "firm": 3, "eager": 3, "clash": None, "title": ""}
    return {id: minds.get(id, dict(blank)) for id in occasion.who}


def notes_prompt(notes: Notes, people: Mapping[str, Personality]) -> tuple[str, str]:
    you = person_name(notes, people)
    about = ABOUT[notes.kind].format(topic=one_line(notes.topic))
    ask = f"This was {about}\n\n{transcript(notes.said, people, you, NOTED)}\n\n"
    return NOTES_RULES.format(you=you), ask + NOTES[notes.kind]


def meeting_routes(router: Router, people: Callable[[], Mapping[str, Personality]]) -> APIRouter:
    api = APIRouter()

    async def write(
        system: str,
        ask: str,
        route: str | None,
        temperature: float | None = None,
        long: bool = False,
    ) -> str:
        text = ""
        async for event in router.reply(
            [{"role": "user", "content": ask}],
            route,
            system=system,
            temperature=temperature,
            max_tokens=LONG if long else None,
        ):
            if event["type"] == "token":
                text += event["text"]
            elif event["type"] == "error":
                raise HTTPException(503, event["message"])
        return text

    def present(occasion: Occasion) -> Mapping[str, Personality]:
        known = people()
        if any(id not in known for id in occasion.who):
            raise HTTPException(404, "Someone who takes part is not here any more.")
        return known

    @api.post("/api/meeting/prepare")
    async def prepare(occasion: Occasion) -> dict:
        known = present(occasion)
        text = await write(*prepare_prompt(occasion, known), occasion.route, long=True)
        return {"minds": read_minds(text, occasion, known)}

    @api.post("/api/meeting/turn")
    async def take_turn(turn: Turn) -> dict:
        known = present(turn)
        if turn.by not in turn.who:
            raise HTTPException(422, "Only someone who takes part can speak.")
        system, ask = turn_prompt(turn, known)
        you = person_name(turn, known)
        again = ""
        said = None
        for _ in range(2):  # now and then a model only thinks and forgets to speak, or repeats
            text = await write(system, ask + again, turn.route, known[turn.by].temperature)
            said = read_turn(text, turn, known, you) or said
            if said and not repeats(said["text"], turn):
                return said
            if said:
                again = "\n\n" + AGAIN.format(text=one_line(said["text"])[:400])
        if said:
            return said
        raise HTTPException(503, f"{known[turn.by].name} had nothing to say.")

    @api.post("/api/meeting/notes")
    async def take_notes(notes: Notes) -> dict:
        text = await write(*notes_prompt(notes, present(notes)), notes.route, 0.3, long=True)
        return {"text": text.strip()}

    return api
