"""Who takes part in the next few lines of a big group.

A group can have 20 members, but describing them all would use up the free models' limits, and in
a real group only a few people answer each message. So a few are chosen each time: those spoken
to, those in the middle of talking, those whose subject it is, and those who have been quiet
longest. That way everyone joins in over time.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Mapping, Sequence
from random import Random

from companion.personalities import Personality

MAX_GROUP = 20  # the same limit as in static/groups.js
MAX_SPEAKING = 4

LINE = re.compile(r"^([^:\n>]{1,60}?)(?:\s*>\s*([^:\n]{1,60}?))?:\s", re.MULTILINE)


def _subjects(text: str) -> set[str]:
    """The longer words, cut short so that "clock" and "clocks" are the same."""
    return {word[:5] for word in re.findall(r"\w{4,}", text.lower())}


def _names(text: str, person: Personality) -> bool:
    names = filter(None, (person.name, person.inspired_by))
    return any(re.search(rf"\b{re.escape(n)}\b", text, re.IGNORECASE) for n in names)


def choose_speakers(
    members: Sequence[Personality],
    messages: Sequence[Mapping[str, str]],
    random: Random | None = None,
) -> list[Personality]:
    """Up to MAX_SPEAKING of the members, those spoken to by name first."""
    if len(members) <= MAX_SPEAKING:
        return list(members)
    random = random or Random()
    by_name = {p.name.lower(): p for p in members}

    said: list[tuple[str, str]] = []  # who said it, and to whom, by name in lower case
    last_answer = -1
    for i, message in enumerate(messages):
        if message["role"] == "assistant":
            last_answer = i
            said += [(by.lower(), to.lower()) for by, to in LINE.findall(message["content"])]
    asked = "\n".join(m["content"] for m in messages[last_answer + 1 :])
    before = "\n".join(m["content"] for m in messages[-6:])

    called = [p for p in members if _names(asked, p)]
    random.shuffle(called)
    recent = list(dict.fromkeys(by for by, _ in reversed(said) if by in by_name))
    # Someone another member spoke to who has not said anything since.
    waiting = []
    for name in by_name:
        spoken_to = max((i for i, (_, to) in enumerate(said[-8:]) if to == name), default=-1)
        spoke = max((i for i, (by, _) in enumerate(said[-8:]) if by == name), default=-1)
        if spoken_to > spoke:
            waiting.append(name)

    about = {p.id: _subjects(" ".join([p.summary, *p.thinking, *p.posts_about])) for p in members}
    common = Counter(word for words in about.values() for word in words)
    topic = _subjects(asked or before)
    # A word that suits few members says more than one that suits many.
    fits = {id: sum(1 / common[w] for w in topic & words) for id, words in about.items()}
    keen = sorted((p for p in members if fits[p.id] >= 0.3), key=lambda p: -fits[p.id])

    shuffled = random.sample(list(members), len(members))
    quiet_for = {name: i for i, name in enumerate(recent)}
    quiet = sorted(shuffled, key=lambda p: -quiet_for.get(p.name.lower(), len(members)))

    chosen = dict.fromkeys(p.id for p in called[:MAX_SPEAKING])
    # The longest quiet always get a place, unless the person asked for others.
    for group in (
        quiet[:1],
        [by_name[name] for name in (*waiting[:1], *recent[:2])],
        keen[:2],
        quiet,
    ):
        chosen.update(dict.fromkeys(p.id for p in group))
    people = {p.id: p for p in members}
    return [people[id] for id in list(chosen)[:MAX_SPEAKING]]


def used_openings(messages: Sequence[Mapping[str, str]], people: Sequence[Personality]) -> str:
    """Asks for another start than each person's last messages had. Models fall into a habit."""
    lines: dict[str, list[str]] = {}
    for message in messages:
        if message["role"] == "assistant":
            for line in message["content"].splitlines():
                if match := LINE.match(line):
                    lines.setdefault(match[1].strip().lower(), []).append(line[match.end() :])
    used = []
    for person in people:
        starts = [" ".join(text.split()[:2]) for text in lines.get(person.name.lower(), [])[-3:]]
        starts = [s for s in dict.fromkeys(starts) if s and not s.startswith("[")]
        if starts:
            used.append(f"{person.name}: " + ", ".join(f'"{s}"' for s in starts))
    if not used:
        return ""
    return "(Nobody starts the way they did before. Already used: " + "; ".join(used) + ".)"


def last_said(messages: Sequence[Mapping[str, str]]) -> str:
    """What the person wrote last, for when the group writes unprompted. It drifts off otherwise."""
    theirs = [" ".join(m["content"].split())[:200] for m in messages if m["role"] == "user"][-3:]
    if not theirs:
        return ""
    return " What they last wrote: " + "; ".join(f'"{text}"' for text in theirs) + "."
