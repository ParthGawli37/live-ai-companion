"""Status updates: short posts that people put up for a day.

The page decides who posts and when (static/status.js). This writes the posts, everyone who is due
in one request, to save free quota.
"""

from __future__ import annotations

import random
import re
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from companion.personalities import Personality
from companion.router import Router

MOST = 6  # people in one request; the same limit as in status.js
LONGEST = 280

RULES = """\
You write status updates for a messenger: a short post that friends see for a day. Write exactly \
one for each person below.
- One line each, starting with the name and a colon, like "{first}: text". Nothing else.
- Under 180 characters, and often much shorter. Plain text and emoji only: no hashtags, no \
quotation marks around it, no headings.
- It must be clear who wrote it without the name. Use their own opinions, humour, rhythm, spelling \
and emoji habits. Someone who never uses emoji uses none.
- Make the posts differ from each other in subject, length and form: a remark, a question, a joke, \
a complaint, a list, a single word.
- It is a post to nobody in particular. Don't greet, don't answer anyone, and don't mention AI, \
statuses or the subject you were given.
- They are AIs in the style of these people. For a real person, write only thoughts, opinions, \
jokes and questions. Never make up news, plans, work, places, meetings, relationships or anything \
that happened to them, and never write as if quoting them.
- Nothing about politics, elections, named living people, companies or money advice. Nothing \
romantic or sexual."""

Post = Annotated[str, Field(min_length=1, max_length=LONGEST)]


class Poster(BaseModel):
    id: Annotated[str, Field(max_length=100)]
    before: Annotated[list[Post], Field(max_length=5)] = []  # what they posted lately


class StatusRequest(BaseModel):
    posters: Annotated[list[Poster], Field(min_length=1, max_length=MOST)]
    route: str | None = None


def status_prompt(
    posters: Sequence[tuple[Personality, Sequence[str]]], pick: Callable = random.choice
) -> str:
    parts = [RULES.format(first=posters[0][0].name)]
    for person, before in posters:
        part = person.part(texting=True)
        if person.posts_about:
            part += f"\nThis post: {pick(person.posts_about)}."
        if before:
            part += "\nPosted lately, so write something different: " + " / ".join(before)
        parts.append(part)
    parts.append(f"It is {datetime.now():%A, %H:%M}.")
    return "\n\n".join(parts)


def read_posts(text: str, people: Sequence[Personality]) -> list[dict[str, str]]:
    """The first usable line of each person. Anything else the model wrote is dropped."""
    by_name = {p.name.casefold(): p.id for p in people}
    found: dict[str, str] = {}
    for line in text.splitlines():
        # Models like to add a bullet or bold the name.
        name, colon, post = line.partition(":")
        id = by_name.get(re.sub(r"^[\s*_-]+|[\s*_]+$", "", name).casefold())
        post = post.lstrip("* ").strip(' "“”')
        if id and colon and post and len(post) <= LONGEST:
            found.setdefault(id, post)
    return [{"by": id, "text": post} for id, post in found.items()]


def status_routes(router: Router, people: Callable[[], Mapping[str, Personality]]) -> APIRouter:
    api = APIRouter()

    @api.post("/api/status")
    async def write(request: StatusRequest) -> dict:
        known = people()
        posters = [(known[p.id], p.before) for p in request.posters if p.id in known]
        if not posters:
            raise HTTPException(404, "None of them are here any more.")
        text = ""
        ask = [{"role": "user", "content": "Write the status updates now."}]
        async for event in router.reply(
            ask, request.route, system=status_prompt(posters), temperature=0.95
        ):
            if event["type"] == "token":
                text += event["text"]
            elif event["type"] == "error":
                raise HTTPException(503, event["message"])
        return {"posts": read_posts(text, [person for person, _ in posters])}

    return api
