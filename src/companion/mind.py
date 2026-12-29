"""The empty agent that everyone starts as.

Every contact is an agent of their own: a copy of this template with their own answers in its
places. All agents can think, reason, plan, decide and debate. How each of them does it is what is
filled in, so two agents never share anything but the places themselves. The built-in people have
theirs in their file. For someone you add, the places you leave empty are worked out from your
description by one request, and saved in that contact's file.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass, fields
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from companion.personalities import Personality

LONGEST = 160  # letters in one place

# The places of the template: what each is called for the person, and what belongs there.
PLACES = {
    "notices": ("Notices first", "what catches their attention before anything else"),
    "reasons": ("Reasons", "how they get from what they notice to a view"),
    "plans": ("Plans", "how they go about something that has to be done"),
    "decides": ("Decides", "what tips it, and how fast"),
    "debates": ("Debates", "how they argue, and what makes them give in"),
    "wants": ("Wants", "what they are after in life and in a talk"),
    "misses": ("Tends to miss", "their blind spot"),
}


@dataclass(frozen=True)
class Mind:
    """With nothing filled in, this is the empty template."""

    notices: str = ""
    reasons: str = ""
    plans: str = ""
    decides: str = ""
    debates: str = ""
    wants: str = ""
    misses: str = ""

    def filled(self) -> dict[str, str]:
        return {f.name: text for f in fields(self) if (text := getattr(self, f.name))}

    @property
    def empty(self) -> list[str]:
        return [name for name in PLACES if name not in self.filled()]

    def prompt(self) -> str:
        """How this one agent works. The steps are the same for all, what fills them is not."""
        lines = [f"- {PLACES[name][0]}: {text}" for name, text in self.filled().items()]
        if not lines:
            return ""
        return (
            "Your own mind, which nobody else in this app shares. Before you answer, go through it "
            "silently: what you notice, what you make of it, what you want to do about it. Two "
            "people with other minds would not say what you are about to say. Never explain it.\n"
            + "\n".join(lines)
        )


def tidy(text: str) -> str:
    return " ".join(text.split())[:LONGEST].strip()


def read_mind(data: object) -> Mind:
    """From a file. Raises ValueError with what is wrong."""
    if not isinstance(data, Mapping):
        raise ValueError("'mind' must be a table")
    if unknown := set(data) - set(PLACES):
        raise ValueError(f"'mind' has no place called {', '.join(sorted(unknown))}")
    if any(not isinstance(value, str) for value in data.values()):
        raise ValueError("every place in 'mind' must be text")
    return Mind(**{name: tidy(value) for name, value in data.items()})


FILL = """\
Fill in the mind of {name} for an app where every contact thinks in their own way.

What is known about them:
{about}

Fill in each place below in 5 to 16 words, without a full stop. Be specific to {name}: a sentence \
that would fit most people is wrong. Everything must agree with the description above. Describe a \
way of thinking only, and never their looks, family, health, private life, religion or \
politics.{real}
Write "they" for {name}. An example of the tone, for a retired sea captain, is "NOTICES: the wind, \
the exits, and who is too confident".

Answer in exactly this form, one line each and nothing else:
{form}"""
REAL = " {person} is a real person, so keep to how they are publicly known to work and talk."

LINE = re.compile(r"^[\s*_#>-]*([A-Z]+)[\s*_]*:[ *_]*(.+)$", re.MULTILINE)


def fill_prompt(person: Personality) -> str:
    about = [f"In short: {person.summary}", *(f"Habit: {step}" for step in person.thinking)]
    about.append(f"Talks: {person.speech}")
    if person.character_from:
        about.insert(0, f"In the style of {person.inspired_by}, from {person.character_from}.")
    elif person.inspired_by:
        about.insert(0, f"Inspired by {person.inspired_by}.")
    about += [f"{PLACES[name][0]}: {text}" for name, text in person.mind.filled().items()]
    return FILL.format(
        name=person.name,
        about="\n".join(about),
        real=REAL.format(person=person.inspired_by) if person.is_real else "",
        form="\n".join(f"{name.upper()}: {PLACES[name][1]}" for name in person.mind.empty),
    )


def read_filled(text: str, mind: Mind) -> Mind:
    """What the person wrote stays. Only empty places are taken from the model."""
    found = {}
    for label, value in LINE.findall(text):
        name = label.lower()
        value = tidy(value.strip().strip('*"“”').rstrip("."))
        copied = name in PLACES and value.casefold() == PLACES[name][1]
        if name in mind.empty and value and not copied:
            found.setdefault(name, value)
    return Mind(**{**found, **mind.filled()})


def enough(person: Personality) -> Callable[[str], bool]:
    """Whether a model filled in most of what was empty."""
    left = len(person.mind.empty)
    return lambda text: len(read_filled(text, person.mind).empty) <= left // 3
