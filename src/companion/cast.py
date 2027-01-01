"""Adding, changing and deleting personalities from inside the app.

Everything is kept as ordinary files in the person's own folder, the last one in `folders`, so an
update never touches it and files made by hand work the same way. Deleting only adds a name to a
list there: the built-in files come back with every update, and anyone can be brought back.
"""

from __future__ import annotations

import json
import re
import tomllib
import unicodedata
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator

from companion.bonds import top_level
from companion.files import decode_picture, write
from companion.library import Choice, Credit, Library
from companion.mind import LONGEST, PLACES, Mind, enough, fill_prompt, read_filled
from companion.personalities import (
    DELETED,
    Personality,
    Picture,
    card_pictures,
    credit_file,
    deleted,
    pictures,
    read_all,
)
from companion.router import NoAnswer, Router

# Names Windows does not allow for a file, whatever its ending.
RESERVED = re.compile(r"(con|prn|aux|nul|com\d|lpt\d)")

Line = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
Place = Annotated[str, StringConstraints(strip_whitespace=True, max_length=LONGEST)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]


class Draft(BaseModel):
    """What the page's form holds."""

    # A name starts a line in group chats, so it cannot hold the marks used there.
    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[^:\[\]\r\n\t]+$"
        ),
    ]
    based_on: Literal["nobody", "person", "character"] = "nobody"
    inspired_by: Line = ""
    character_from: Line = ""
    summary: Line = ""
    speech: Annotated[Text, Field(min_length=1)]
    # One habit per line, or one long text: whatever fits in the box of the form.
    thinking: Annotated[list[Text], Field(max_length=2000)] = []
    accent: Text = ""
    texting: Text = ""
    voice: Line = ""
    posts: Literal["often", "sometimes", "rarely", "never"] = "sometimes"
    # Their agent. Without it, what is saved stays. Empty places are worked out afterwards.
    mind: dict[Literal[tuple(PLACES)], Place] | None = None
    picture: str | None = None  # a new JPEG picture in base64, or "" to remove the present one
    picture_credit: Credit | None = None  # whose photo it is, when it was found in the app

    @model_validator(mode="after")
    def says_who_it_is(self) -> Draft:
        # The honesty rules in the prompt depend on these, so they cannot be left out.
        if self.based_on != "nobody" and not self.inspired_by:
            raise ValueError("Write the full name of who they are based on.")
        if self.based_on == "character" and not self.character_from:
            raise ValueError("Write which film, show or book the character is from.")
        return self

    def fields(self) -> dict[str, object]:
        based = self.based_on != "nobody"
        character = self.based_on == "character"
        return {
            "name": self.name,
            "summary": self.summary or "Added by you",
            "inspired_by": self.inspired_by if based else "",
            "character_from": self.character_from if character else "",
            "thinking": [line for line in self.thinking if line]
            or ["Think about it the way someone who talks like this would."],
            "speech": self.speech,
            "accent": self.accent,
            "texting": self.texting,
            "voice": self.voice,
            "posts": self.posts,
            **({} if self.mind is None else {"mind": {k: v for k, v in self.mind.items() if v}}),
        }


def as_toml(fields: Mapping[str, object]) -> str:
    """Enough TOML for a personality file. Empty values are left out."""

    def value(item: object) -> str:
        if isinstance(item, Mapping):
            return "{ " + ", ".join(f"{k} = {value(v)}" for k, v in item.items()) + " }"
        if isinstance(item, list):
            return "[\n" + "".join(f"    {value(v)},\n" for v in item) + "]"
        # JSON writes text and numbers the same way as TOML, except for one character.
        return json.dumps(item, ensure_ascii=False).replace("\x7f", "\\u007f")

    lines = [f"{k} = {value(v)}\n" for k, v in fields.items() if v not in ("", None, {})]
    return "# Made in the app. You can also edit this file by hand.\n" + "".join(lines)


class Cast:
    def __init__(
        self,
        folders: tuple[Path, ...],
        default: str,
        library: Library,
        erase_voice: Callable[[str], None] | None = None,
    ) -> None:
        self._library = library
        self._folders = folders
        self._own = folders[-1] if folders else None
        self._default = default
        self._erase_voice = erase_voice or (lambda _: None)

    def everyone(self) -> dict:
        everybody, problems = read_all(self._folders, include_deleted=True)
        gone = deleted(self._folders)
        faces = pictures(self._folders)
        shots: dict[str, list[dict]] = {}
        for name, shot in card_pictures(self._folders).items():
            link = f"/api/cards/{quote(name)}?v={shot.path.stat().st_mtime_ns}"
            shots.setdefault(name.rsplit("-", 1)[0], []).append(
                {"picture": link, "credit": shot.credit}
            )

        def replaced(face: Picture | None) -> bool:
            """A picture file of the user's own is on the cards too, instead of the built-in ones.
            The library is not, or the cards would change with every new profile picture."""
            return face is not None and face.path.parent == self._own

        def about(p: Personality) -> dict:
            face = faces.get(p.id)
            library = self._library.about(p.id)
            saved = self._library.link(p.id, library["shown"], "face")
            return {
                "id": p.id,
                "name": p.name,
                "summary": p.summary,
                "inspired_by": p.inspired_by,
                "character_from": p.character_from,
                "picture": saved or picture_link(p.id, face),
                "picture_credit": face.credit if face and not saved else None,
                "library": library,
                "shots": [] if replaced(face) else shots.get(p.id, []),
                "drawn": not replaced(face),
                "own_picture": bool(saved) or replaced(face),
                "top_level": top_level(p),
                "age": p.age,
                "romance": p.romance,
                "guarded": p.guarded,
                "own": self._is_own(p.id),
                "posts": p.posts,
                "mind": p.mind.filled(),
            }

        people = sorted(everybody.values(), key=lambda p: p.id != self._default)
        return {
            "default": self._default,
            "personalities": [about(p) for p in people if p.id not in gone],
            "deleted": [about(p) for p in people if p.id in gone],
            "problems": problems,
            "places": {name: label for name, (label, _) in PLACES.items()},
        }

    def details(self, id: str) -> dict:
        """What is in the file of someone the person added, to fill in the form again."""
        return self._read_own(id)

    def add(self, draft: Draft) -> str:
        self._check_name(draft.name)
        id = self._free_id(draft.name)
        self._save(id, draft.fields(), draft.picture, draft.picture_credit)
        return id

    def change(self, id: str, draft: Draft) -> None:
        # Anything written by hand that the form does not show, such as examples, is kept.
        fields = {**self._read_own(id), **draft.fields()}
        self._check_name(draft.name, but=id)
        self._save(id, fields, draft.picture, draft.picture_credit)
        if draft.picture is not None:
            self._library.choose(id, Choice(shown="", switch=False))

    def agent(self, id: str) -> Personality:
        """Someone the person added, to work out how they think."""
        self._read_own(id)
        found = read_all(self._folders, include_deleted=True)[0].get(id)
        if not found:
            raise HTTPException(409, f"{id}.toml has a mistake.")
        return found

    def set_mind(self, id: str, mind: Mind) -> None:
        self._save(id, {**self._read_own(id), "mind": mind.filled()}, None)

    def original_picture(self, id: str) -> None:
        """Goes back to the picture they came with. The library keeps the user's pictures."""
        if id not in read_all(self._folders)[0]:
            raise HTTPException(404, "They are not here any more. Reload the page.")
        if self._library.shelf(id).shown:
            self._library.choose(id, Choice(shown="", switch=False))
        if not self._is_own(id):
            self._remove_pictures(id)

    def delete(self, id: str) -> None:
        people, _ = read_all(self._folders)
        if id not in people:
            raise HTTPException(404, "They are not here any more. Reload the page.")
        if len(people) == 1:
            raise HTTPException(409, "They are the last one. Add someone else first.")
        self._set_deleted([*deleted(self._folders), id])

    def bring_back(self, id: str) -> None:
        people, _ = read_all(self._folders, include_deleted=True)
        if id not in people:
            raise HTTPException(404, "They are not here any more. Reload the page.")
        self._check_name(people[id].name, but=id)
        self._set_deleted([other for other in deleted(self._folders) if other != id])

    def erase(self, id: str) -> None:
        """Permanently removes a deleted contact, including built-in contacts.

        Built-in files ship with the app, so their tombstone must remain across updates.
        User-created files and all user-owned contact assets are physically removed.
        """
        if id not in deleted(self._folders):
            raise HTTPException(404, "Delete this contact first.")
        people, _ = read_all(self._folders, include_deleted=True)
        if id not in people:
            raise HTTPException(404, "This contact no longer exists.")
        self._remove_pictures(id)
        self._library.forget(id)
        self._erase_voice(id)
        if self._is_own(id) and self._own:
            (self._own / f"{id}.toml").unlink(missing_ok=True)
        # The existing tombstone is deliberately retained for every permanently deleted ID.
        # Built-in files ship with updates, so removing their tombstone would restore them.

    # ---- Files ----

    def _is_own(self, id: str) -> bool:
        """Whether only the person's own folder has them, so that nothing built in is meant."""
        *shipped, own = [{p.stem for p in folder.glob("[!_]*.toml")} for folder in self._folders]
        return id in own and not any(id in ids for ids in shipped)

    def _read_own(self, id: str) -> dict:
        if not self._is_own(id):
            raise HTTPException(404, "Only someone you added can be changed here.")
        try:
            return tomllib.loads((self._own / f"{id}.toml").read_text(encoding="utf-8"))
        except (UnicodeDecodeError, tomllib.TOMLDecodeError) as exc:
            raise HTTPException(409, f"{id}.toml has a mistake: {exc}") from exc

    def _save(
        self,
        id: str,
        fields: Mapping[str, object],
        picture: str | None,
        credit: Credit | None = None,
    ) -> None:
        image = decode_picture(picture) if picture else None
        if picture is not None:
            self._remove_pictures(id)
        if image:
            if credit:
                write(credit_file(self._own, id), credit.model_dump_json().encode())
            write(self._own / f"{id}.jpg", image)
        write(self._own / f"{id}.toml", as_toml(fields).encode())

    def _remove_pictures(self, id: str) -> None:
        while (found := pictures((self._own,)).get(id)) is not None:
            found.path.unlink()
        credit_file(self._own, id).unlink(missing_ok=True)

    def _set_deleted(self, ids: list[str]) -> None:
        note = "# People deleted in the app, one name of a file per line.\n"
        text = note + "".join(f"{id}\n" for id in dict.fromkeys(ids))
        write(self._own / DELETED, text.encode())

    def _check_name(self, name: str, but: str | None = None) -> None:
        # In a group the name says who is speaking, so two people cannot share one.
        people, _ = read_all(self._folders)
        if any(p.name.casefold() == name.casefold() and p.id != but for p in people.values()):
            raise HTTPException(409, f"There is already someone called {name}.")

    def _free_id(self, name: str) -> str:
        plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
        base = "-".join(re.findall(r"[a-z0-9]+", plain)) or "person"
        used = {p.stem.lower() for folder in self._folders for p in folder.glob("*")}
        id, number = base, 2
        while id in used or RESERVED.fullmatch(id):
            id, number = f"{base}-{number}", number + 1
        return id


def picture_link(id: str, picture: Picture | None) -> str | None:
    if not picture:
        return None
    return f"/api/pictures/{quote(id)}?v={picture.path.stat().st_mtime_ns}"


class Wanted(BaseModel):
    route: str | None = None


def cast_routes(cast: Cast, router: Router) -> APIRouter:
    """Changes use JSON, PUT or DELETE, which browsers do not let other websites send here."""
    api = APIRouter(prefix="/api/personalities")
    api.get("")(cast.everyone)
    api.get("/{id}")(cast.details)
    api.delete("/{id}", status_code=204)(cast.delete)
    api.delete("/{id}/picture", status_code=204)(cast.original_picture)
    api.put("/{id}/back", status_code=204)(cast.bring_back)
    api.delete("/{id}/forever", status_code=204)(cast.erase)

    @api.post("", status_code=201)
    def add(draft: Draft) -> dict:
        return {"id": cast.add(draft)}

    @api.post("/{id}/mind")
    async def work_out(id: str, wanted: Wanted) -> dict:
        """Fills the empty places of their template from the description, in one request."""
        person = cast.agent(id)
        if person.mind.empty:
            ask = [{"role": "user", "content": fill_prompt(person)}]
            system = "You write short, precise character notes."
            try:
                text = await router.answer(ask, wanted.route, system=system, good=enough(person))
            except NoAnswer as exc:
                raise HTTPException(503, str(exc)) from exc
            # They may have been changed while the model was writing.
            cast.set_mind(id, read_filled(text, cast.agent(id).mind))
        return {"mind": cast.agent(id).mind.filled()}

    @api.put("/{id}", status_code=204)
    def change(id: str, draft: Draft) -> None:
        cast.change(id, draft)

    return api
