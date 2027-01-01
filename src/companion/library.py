"""Pictures the user saved for each person, kept on this computer in ~/.companion/pictures.

Each person has a folder with the pictures, a square cut of each for the profile, and
`library.json`. Pictures of someone real are never sent to a service. One of a character is, once,
to see whether it is a drawing; if so, new Status pictures are made after it (see sharing.py). The
service that writes captions only gets the note a user wrote with one (see status.py).
"""

from __future__ import annotations

import json
import random
import secrets
import shutil
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StringConstraints

from companion.files import decode_picture, write

MOST = 60  # pictures for one person
HOUR = 3600
STAYS = (20 * HOUR, 72 * HOUR)  # how long a profile picture stays before the next one

Use = Literal["profile", "status", "both"]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]


Words = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
Link = Annotated[str, StringConstraints(pattern=r"^(https://\S*)?$", max_length=600)]


class Credit(BaseModel):
    """Whose photo it is, as its licence asks to say."""

    title: Words
    author: Words
    license: Words
    license_link: Link = ""
    link: Link = ""


class Saved(BaseModel):
    """One picture. `id` is also the name of its files."""

    id: str
    use: Use = "both"
    note: Note = ""
    model: bool = False  # a drawing that new Status pictures may be made after
    checked: bool = False  # it was looked at for that, or the user decided
    credit: Credit | None = None


class Shelf(BaseModel):
    """What is in library.json."""

    switch: bool = True  # whether the profile picture changes by itself
    shown: str = ""  # the picture on the profile now; empty for the one they came with
    until: float = 0  # when the next one is due
    pictures: list[Saved] = []

    def find(self, picture: str) -> Saved | None:
        return next((p for p in self.pictures if p.id == picture), None)

    def for_profile(self) -> list[str]:
        return [p.id for p in self.pictures if p.use != "status"]

    def show(self, picture: str, now: float) -> None:
        self.shown = picture
        self.until = now + random.uniform(*STAYS)


def merged(here: bytes, coming: bytes) -> bytes:
    """Two lists of the same person's pictures as one. What is `here` already stays as it is."""
    try:
        shelf, other = Shelf.model_validate_json(here), Shelf.model_validate_json(coming)
    except ValueError:
        return coming
    shelf.pictures += [p for p in other.pictures if not shelf.find(p.id)]
    if not shelf.shown:
        shelf.shown, shelf.until = other.shown, other.until
    return shelf.model_dump_json(indent=1).encode()


class NewSaved(BaseModel):
    # Chosen by the page, so that a picture sent again after a lost answer is not added twice.
    id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{12}$")] | None = None
    picture: str  # the whole picture, a JPEG in base64
    face: str  # the square for the profile, in the same form
    use: Use = "both"
    note: Note = ""
    credit: Credit | None = None
    show: bool = False  # put it on the profile at once


class Several(BaseModel):
    pictures: Annotated[list[NewSaved], Field(min_length=1, max_length=20)]


class Change(BaseModel):
    use: Use | None = None
    note: Note | None = None
    face: str | None = None


class Choice(BaseModel):
    switch: bool | None = None
    shown: str | None = None


class Library:
    """`fetch` gets the file of a picture there when it is not in the folder yet (see online.py)."""

    def __init__(
        self,
        root: Path | None,
        known: Callable[[], object],
        fetch: Callable[[Path], None] = lambda _: None,
    ) -> None:
        self._root = root
        self._fetch = fetch
        self._known = known  # everyone's ids, so that no other folder can be reached
        self._lock = threading.Lock()

    # ---- Reading ----

    def shelf(self, person: str) -> Shelf:
        if self._root is None:
            return Shelf()
        path = self._root / person / "library.json"
        try:
            return Shelf.model_validate_json(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return Shelf()
        except (OSError, ValueError):
            # Keeps the damaged list for a rescue, and finds the pictures again by their files.
            if path.exists():
                path.replace(path.with_name("library-damaged.json"))
            ids = [p.stem.removesuffix("-face") for p in sorted(path.parent.glob("*-face.jpg"))]
            shelf = Shelf(switch=False, pictures=[Saved(id=id) for id in ids])
            self._save(person, shelf)
            return shelf

    def link(self, person: str, picture: str, kind: Literal["whole", "face"]) -> str | None:
        path = self._path(person, picture, kind)
        if not picture or not path.is_file():
            return None
        return f"/api/library/{quote(person)}/{picture}/{kind}?v={path.stat().st_mtime_ns}"

    def about(self, person: str) -> dict:
        shelf = self.shelf(person)
        return {
            "switch": shelf.switch,
            "shown": shelf.shown,
            "pictures": [
                {
                    **saved.model_dump(),
                    "whole": self.link(person, saved.id, "whole"),
                    "face": self.link(person, saved.id, "face"),
                }
                for saved in shelf.pictures
            ],
        }

    def file(self, person: str, picture: str, kind: Literal["whole", "face"]) -> FileResponse:
        self._check(person)
        path = self._path(person, picture, kind)
        if not self.shelf(person).find(picture) or not path.is_file():
            raise HTTPException(404)
        return FileResponse(path, headers={"Cache-Control": "max-age=31536000, immutable"})

    def whole(self, person: str, picture: str) -> bytes:
        self._check(person)
        self._find(self.shelf(person), picture)
        path = self._path(person, picture, "whole")
        self._fetch(path)
        return path.read_bytes()

    def model(self, person: str) -> bytes | None:
        """One of the drawings that new pictures of them may be made after."""
        drawings = [p.id for p in self.shelf(person).pictures if p.model]
        try:
            return self.whole(person, random.choice(drawings)) if drawings else None
        except OSError:
            return None

    def unchecked(self, person: str) -> str | None:
        """A picture for Status that nobody has looked at yet, to see whether it is a drawing."""
        new = [p.id for p in self.shelf(person).pictures if p.use != "profile" and not p.checked]
        return random.choice(new) if new else None

    # ---- Changing ----

    def use_as_model(self, person: str, picture: str, yes: bool) -> None:
        self._check(person)
        with self._lock:
            shelf = self.shelf(person)
            saved = self._find(shelf, picture)
            saved.model, saved.checked = yes, True
            self._save(person, shelf)

    def add(self, person: str, new: NewSaved) -> dict:
        self._check(person)
        whole, face = decode_picture(new.picture), decode_picture(new.face)
        with self._lock:
            shelf = self.shelf(person)
            if new.id and shelf.find(new.id):
                return {"id": new.id}
            if len(shelf.pictures) >= MOST:
                raise HTTPException(409, f"There is room for {MOST} pictures. Remove some first.")
            saved = Saved(
                id=new.id or secrets.token_hex(6), use=new.use, note=new.note, credit=new.credit
            )
            write(self._path(person, saved.id, "whole"), whole)
            write(self._path(person, saved.id, "face"), face)
            shelf.pictures.append(saved)
            # The first one shows at once, so it is clear that it worked.
            if new.show or (shelf.switch and not shelf.shown and new.use != "status"):
                shelf.show(saved.id, time.time())
            self._save(person, shelf)
        return {"id": saved.id}

    def change(self, person: str, picture: str, change: Change) -> None:
        self._check(person)
        face = decode_picture(change.face) if change.face else None
        with self._lock:
            shelf = self.shelf(person)
            saved = self._find(shelf, picture)
            if change.use:
                saved.use = change.use
            if change.note is not None:
                saved.note = change.note
            if face:
                write(self._path(person, picture, "face"), face)
            self._settle(shelf)
            self._save(person, shelf)

    def remove(self, person: str, picture: str) -> None:
        self._check(person)
        with self._lock:
            shelf = self.shelf(person)
            shelf.pictures.remove(self._find(shelf, picture))
            self._settle(shelf)
            self._save(person, shelf)
            for kind in ("whole", "face"):
                self._path(person, picture, kind).unlink(missing_ok=True)

    def choose(self, person: str, choice: Choice) -> None:
        """Shows a picture now, or turns the changing on or off."""
        self._check(person)
        with self._lock:
            shelf = self.shelf(person)
            if choice.shown is not None:
                if choice.shown and self._find(shelf, choice.shown).use == "status":
                    raise HTTPException(409, "That picture is only for Status. Change that first.")
                shelf.show(choice.shown, time.time())
            if choice.switch is not None:
                shelf.switch = choice.switch
                # Starts with a picture of the user's own, as adding the first one does.
                if shelf.switch and not shelf.shown and shelf.for_profile():
                    shelf.show(random.choice(shelf.for_profile()), time.time())
            self._save(person, shelf)

    def turn(self, now: float) -> list[str]:
        """Gives everyone who is due another profile picture. Returns who changed."""
        changed = []
        with self._lock:
            for person in self._known():
                shelf = self.shelf(person)
                others = [id for id in shelf.for_profile() if id != shelf.shown]
                if shelf.switch and others and now >= shelf.until:
                    shelf.show(random.choice(others), now)
                    self._save(person, shelf)
                    changed.append(person)
        return changed

    def forget(self, person: str) -> None:
        if self._root is not None:
            shutil.rmtree(self._root / person, ignore_errors=True)

    # ---- Files ----

    def _check(self, person: str) -> None:
        if self._root is None or person not in self._known():
            raise HTTPException(404, "They are not here any more. Reload the page.")

    def _find(self, shelf: Shelf, picture: str) -> Saved:
        saved = shelf.find(picture)
        if not saved:
            raise HTTPException(404, "That picture is not here any more. Reload the page.")
        return saved

    def _settle(self, shelf: Shelf) -> None:
        """Replaces the profile picture when it was removed or is now only for Status."""
        profile = shelf.for_profile()
        if shelf.shown and shelf.shown not in profile:
            shelf.show(random.choice(profile) if shelf.switch and profile else "", time.time())

    def _path(self, person: str, picture: str, kind: str) -> Path:
        return self._root / person / f"{picture}{'-face' if kind == 'face' else ''}.jpg"

    def _save(self, person: str, shelf: Shelf) -> None:
        text = json.dumps(shelf.model_dump(), ensure_ascii=False, indent=1)
        write(self._root / person / "library.json", text.encode())


def library_routes(library: Library) -> APIRouter:
    """Changes use JSON, PUT or DELETE, which browsers do not let other websites send here."""
    api = APIRouter(prefix="/api/library")

    @api.post("/turn")
    def turn(_: dict) -> dict:
        return {"changed": library.turn(time.time())}

    @api.get("/{person}/{picture}/{kind}")
    def file(person: str, picture: str, kind: Literal["whole", "face"]) -> FileResponse:
        return library.file(person, picture, kind)

    @api.post("/{person}", status_code=201)
    def add(person: str, new: NewSaved) -> dict:
        return library.add(person, new)

    @api.post("/{person}/several", status_code=201)
    def add_several(person: str, new: Several) -> dict:
        # In one request, because two at the same time could each save a list without the other's.
        return {"ids": [library.add(person, one)["id"] for one in new.pictures]}

    @api.put("/{person}", status_code=204)
    def choose(person: str, choice: Choice) -> None:
        library.choose(person, choice)

    @api.put("/{person}/{picture}", status_code=204)
    def change(person: str, picture: str, new: Change) -> None:
        library.change(person, picture, new)

    api.delete("/{person}/{picture}", status_code=204)(library.remove)
    return api
