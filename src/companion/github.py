"""Keeps a copy of TalkVerse on GitHub, with the Git that is on this computer.

There are two repositories, and they never mix. The private one has everything except the API keys,
and works in both directions: static/github.js trades the chats and settings with it the way
sync.js does with the online copy. The public one only gets a list of contacts with their levels.

The private repository, which the Android version reads and writes too:
    about.json             {"app": "TalkVerse", "format": 1, "made": ms}
    sync.json              the number of each saved thing, to tell what is new from what was deleted
    saved/<name>.json      the exact text the browser keeps, named as in sync.js
    folder/...             contacts and pictures, as in the app's own folder
    sounds/<id>, sounds.json, shared/<id>    voice messages with their types, and shared files
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import subprocess
import threading
import time
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Annotated
from urllib.parse import quote, unquote

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from companion.files import FOLDERS, SAVED, SOUND, SOUNDS, allowed_file, write
from companion.launcher import REPO
from companion.library import merged
from companion.personalities import DELETED, read_all

log = logging.getLogger(__name__)

FORMAT = 1
MOST = 95_000_000  # bytes in one file; GitHub refuses more than 100 MB
SLOW = 60 * 60  # seconds for one step, because the first time every picture goes
EXTRAS = {"README.md", "LICENSE", ".gitignore", ".gitattributes"}  # what a new repository may have
AGAIN = 412  # another computer was faster, so the page starts over

PRIVATE_NOTE = """# My TalkVerse

A private copy of my chats, contacts, pictures and settings, made by TalkVerse. Keep this
repository private. To bring it to a computer, open Settings, GitHub in TalkVerse there and press
Sync with GitHub.
"""


class Destination(BaseModel):
    address: Annotated[str, Field(min_length=1, max_length=300)]


class Start(Destination):
    quiet: bool = False  # the daily one, so no sign-in window may open


class Item(BaseModel):
    name: Annotated[str, Field(max_length=210)]
    value: str | None = None
    base: Annotated[int, Field(ge=0)] = 0


class Trade(BaseModel):
    since: Annotated[int, Field(ge=0, lt=2**62)] = 0
    items: Annotated[list[Item], Field(max_length=2000)] = []


class Shown(BaseModel):
    id: Annotated[str, Field(max_length=100)]
    level: Annotated[int, Field(ge=0, le=10)] = 0


class Public(Destination):
    people: Annotated[list[Shown], Field(min_length=1, max_length=1000)]


def tidy(address: str) -> str:
    """owner/name, from however the address was pasted."""
    found = re.fullmatch(
        r"(?:https://(?:www\.)?github\.com/|github\.com/)?"
        r"([A-Za-z0-9][A-Za-z0-9-]{0,38})/([A-Za-z0-9._-]{1,100}?)(?:\.git)?/?",
        address.strip(),
    )
    if not found or found[2] in (".", ".."):
        raise HTTPException(422, "Paste the address of the repository, as in github.com/you/name.")
    return f"{found[1]}/{found[2]}"


def is_public(name: str) -> bool:
    """Asks GitHub without signing in, which only finds a repository that everyone can see."""
    for address in (f"https://api.github.com/repos/{name}", f"https://github.com/{name}"):
        try:
            answer = httpx.get(address, timeout=15, follow_redirects=True)
        except httpx.HTTPError:
            continue
        if answer.status_code in (200, 404):
            return answer.status_code == 200
    raise HTTPException(
        502, "GitHub did not say whether the repository is private, so nothing was sent. Try again."
    )


def web(name: str) -> str:
    return f"https://github.com/{name}"


def explain(text: str) -> HTTPException:
    """What to tell the person when Git fails. The whole reason goes to the terminal."""
    log.error("Git failed: %s", text)
    if re.search(r"\[(?:remote )?rejected\].*(?:fetch first|non-fast-forward|stale|lock)", text):
        return HTTPException(AGAIN, "Another computer is syncing right now. Try again.")
    if re.search(r"push protection|GH013|secret", text, re.I):
        return HTTPException(
            502, "GitHub refused it, because something in it looks like a password or key."
        )
    if re.search(r"returned error: 403|permission .*denied|write access", text, re.I):
        return HTTPException(502, "Your GitHub account may not write to that repository.")
    if re.search(r"authentication failed|could not read|prompts disabled", text, re.I):
        return HTTPException(
            502, "Git is not signed in to GitHub on this computer. Sign in, then try again."
        )
    if re.search(r"repository .*not found|returned error: 404", text, re.I):
        return HTTPException(
            502, "There is no such repository yet, or your account cannot open it. Create it first."
        )
    if re.search(r"unable to access|could not resolve|timed out|hung up", text, re.I):
        return HTTPException(502, "GitHub did not answer. Check your internet, then try again.")
    return HTTPException(502, f"Git could not finish. It says: {text.strip()[-200:]}")


class Copy:
    """A folder that holds the newest version of one repository."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.quiet = False
        self._url = ""
        self._branch = "main"

    def git(self, *what: str) -> str:
        env = {k: v for k, v in os.environ.items() if k not in ("GIT_DIR", "GIT_WORK_TREE")}
        env |= {"GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"}
        if self.quiet:
            env["GCM_INTERACTIVE"] = "never"
        try:
            done = subprocess.run(
                # Files must come back exactly as they were, on every kind of computer.
                ["git", "-c", "core.autocrlf=false", "-c", "core.symlinks=false"]
                + [
                    "-c",
                    "core.longpaths=true",
                    "-c",
                    "commit.gpgsign=false",
                    "-c",
                    "gc.autoDetach=false",
                ]
                + ["-c", "user.name=TalkVerse", "-c", "user.email=talkverse@localhost", *what],
                cwd=self.folder,
                env=env,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=SLOW,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except FileNotFoundError:
            raise HTTPException(502, "Git is not installed on this computer.") from None
        except subprocess.TimeoutExpired:
            raise HTTPException(502, "GitHub is taking too long. Try again.") from None
        if done.returncode:
            raise explain(done.stderr.decode("utf-8", "replace"))
        return done.stdout.decode("utf-8", "replace")

    def get(self, url: str) -> None:
        """Makes the folder the same as the repository, whatever was left in it before."""
        self.folder.mkdir(parents=True, exist_ok=True)
        if not (self.folder / ".git").is_dir():
            self.git("init", "-q")
        self._url = url
        there = self.git("ls-remote", "--symref", url, "HEAD", "refs/heads/*")
        head = re.search(r"^ref: refs/heads/(\S+)\s+HEAD$", there, re.M)
        heads = re.findall(r"^[0-9a-f]+\s+refs/heads/(\S+)$", there, re.M)
        self._branch = head[1] if head else (heads or ["main"])[0]
        self.git("symbolic-ref", "HEAD", f"refs/heads/{self._branch}")
        if self._branch in heads:
            got = "refs/talkverse/there"
            self.git(
                "fetch", "-q", "--depth=1", "--no-tags", url, f"+refs/heads/{self._branch}:{got}"
            )
            self.git("reset", "-q", "--hard", got)
        else:
            self.git("update-ref", "-d", f"refs/heads/{self._branch}")
            self.git("read-tree", "--empty")
        self.git("clean", "-qffdx")

    def changed(self) -> bool:
        # -f, because the person may have told Git to leave out files that look like these.
        self.git("add", "-A", "-f", ".")
        return bool(self.git("status", "--porcelain").strip())

    def send(self, words: str) -> None:
        self.git("add", "-A", "-f", ".")
        self.git("commit", "-q", "--no-verify", "-m", words)
        self.git("push", "-q", "--no-verify", self._url, f"HEAD:refs/heads/{self._branch}")

    def about(self) -> dict | None:
        """What about.json says. None for a new repository. Refuses one with other things in it."""
        try:
            about = json.loads((self.folder / "about.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            if {path.name for path in self.folder.iterdir()} - EXTRAS - {".git"}:
                raise HTTPException(
                    409, "That repository has other things in it. Use a new one for TalkVerse."
                ) from None
            return None
        except ValueError:
            about = None
        if not isinstance(about, dict) or about.get("app") != "TalkVerse":
            raise HTTPException(409, "That repository is not a copy of TalkVerse.")
        return about


def digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def plan(
    here: Mapping[str, str], there: Mapping[str, str], base: Mapping[str, str]
) -> dict[str, str]:
    """What to do with each file: "send" this computer's, "take" the other, or "join" both.

    All three give a file's fingerprint by its name. `base` has them from the last time both were
    the same. A file that is missing on the chosen side is deleted on the other.
    """
    names = {*here, *there}
    moved = {n for n in names if here.get(n) != there.get(n)}
    both = {n for n in moved if here.get(n) != base.get(n) and there.get(n) != base.get(n)}
    # Two lists of pictures become one with the pictures of both, so none of those may go.
    joined = {n.rsplit("/", 1)[0] for n in both if n.endswith("/library.json")}
    found = {}
    for name in moved:
        if name not in here:
            keep = name in both or name.rsplit("/", 1)[0] in joined
            found[name] = "take" if keep or there[name] != base.get(name) else "send"
        elif name not in there:
            keep = name in both or name.rsplit("/", 1)[0] in joined
            found[name] = "send" if keep or here[name] != base.get(name) else "take"
        elif name in both:
            lists = name.endswith("/library.json") or name == f"personalities/{DELETED}"
            found[name] = "join" if lists else "send"
        else:
            found[name] = "take" if here[name] == base.get(name) else "send"
    return found


class GitHub:
    def __init__(
        self,
        personalities: tuple[Path, ...],
        keys: Mapping[str, str],
        *,
        url: str = "https://github.com/{}.git",
        public=is_public,
        copy: Callable[[Path], Copy] = Copy,
    ) -> None:
        self._people = personalities
        self._own = personalities[-1].parent
        self._keys = keys
        self._url = url
        self._public = public
        self._note = self._own / "github.json"
        self._copy = copy(self._own / "github" / "private")
        self._list = copy(self._own / "github" / "public")
        self._busy = threading.RLock()
        self._run = ""  # which window is syncing
        self._name = ""
        self._id = ""
        self._rev = 0
        self._items: dict[str, tuple[int, str | None]] = {}

    # ---- What this computer remembers ----

    def _remembered(self) -> dict:
        try:
            note = json.loads(self._note.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return note if isinstance(note, dict) else {}

    def _remember(self, **what: object) -> None:
        note = {**self._remembered(), **what}
        write(self._note, json.dumps(note, indent=1).encode())

    def addresses(self) -> dict:
        note, owner = self._remembered(), REPO.split("/")[-2]
        return {
            "private": note.get("private") or web(f"{owner}/talkverse-private"),
            "public": note.get("public") or web(f"{owner}/talkverse-contacts"),
            "used": bool(note.get("private")),
        }

    # ---- The private copy ----

    def start(self, to: Start) -> dict:
        name = tidy(to.address)
        with self._busy:
            self._run = ""
            if self._public(name):
                raise HTTPException(
                    409,
                    "That repository is public, so nothing was sent. Make it private in its "
                    "settings on GitHub, or use another one.",
                )
            self._copy.quiet = to.quiet
            self._copy.get(self._url.format(name))
            about = self._copy.about()
            if about and (about.get("kind") == "public" or about.get("format") != FORMAT):
                raise HTTPException(409, "That is not a private copy this TalkVerse can read.")
            self._read()
            self._name, self._run = name, secrets.token_hex(8)
            return {"run": self._run, "id": self._id, "rev": self._rev}

    def _check(self, run: str) -> None:
        if not run or run != self._run:
            raise HTTPException(409, "Another window started to sync. Try again here.")

    def _read(self) -> None:
        folder = self._copy.folder
        try:
            sync = json.loads((folder / "sync.json").read_text(encoding="utf-8"))
            self._id, self._rev = str(sync["id"]), int(sync["rev"])
            known = {name: (int(rev), bool(gone)) for name, (rev, gone) in sync["items"].items()}
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            self._id, self._rev, known = secrets.token_hex(8), 0, {}
        values = {}
        for path in sorted((folder / "saved").rglob("*.json")):
            name = unquote(path.relative_to(folder / "saved").as_posix().removesuffix(".json"))
            if path.is_file() and SAVED.fullmatch(name):
                try:
                    values[name] = path.read_bytes().decode()
                except UnicodeDecodeError:
                    continue
        self._items = {}
        for name in {*known, *values}:
            rev, gone = known.get(name, (0, True))
            if not SAVED.fullmatch(name) or (name not in values and not gone and not rev):
                continue
            if name in values and gone:  # put there by something that keeps no numbers
                self._rev += 1
                rev = self._rev
            self._items[name] = (rev, values.get(name))

    def saved(self, run: str, trade: Trade) -> dict:
        """The same as online.py does with its database."""
        if not all(SAVED.fullmatch(item.name) for item in trade.items):
            raise HTTPException(422, "Unknown name")
        with self._busy:
            self._check(run)
            written, start = {}, trade.since
            for item in trade.items:
                now = self._items.get(item.name)
                if now and now[0] != item.base:
                    start = min(start, now[0] - 1)
                    continue
                self._rev += 1
                self._items[item.name] = (self._rev, self._without_keys(item.value))
                written[item.name] = self._rev
            news = [
                {"name": name, "value": value, "rev": rev}
                for name, (rev, value) in self._items.items()
                if rev > start and name not in written
            ]
            return {"written": written, "items": news, "rev": self._rev, "more": False}

    def _secrets(self) -> list[str]:
        return [key for key in self._keys.values() if key and len(key) >= 8]

    def _without_keys(self, value: str | None) -> str | None:
        """Someone may have pasted a key into a chat."""
        for key in self._secrets() if value else ():
            value = value.replace(key, "[key removed]")
        return value

    def have(self, run: str) -> dict:
        with self._busy:
            self._check(run)
            return {
                kind: [
                    p.name for p in (self._copy.folder / kind).glob("*") if SOUND.fullmatch(p.name)
                ]
                for kind in ("sounds", "shared")
            }

    def keep(self, run: str, kind: str, id: str, content: bytes, type: str = "") -> None:
        if not SOUND.fullmatch(id) or not content or (kind == "sounds" and type not in SOUNDS):
            raise HTTPException(422, "Not something this app makes")
        if len(content) > MOST:
            raise HTTPException(413)
        with self._busy:
            self._check(run)
            write(self._copy.folder / kind / id, content)
            if kind == "sounds":
                self._types({**self._types(), id: type})

    def _types(self, new: dict[str, str] | None = None) -> dict[str, str]:
        path = self._copy.folder / "sounds.json"
        if new is not None:
            write(path, json.dumps(new, indent=1, sort_keys=True).encode())
            return new
        try:
            types = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return types if isinstance(types, dict) else {}

    def one(self, kind: str, id: str) -> FileResponse:
        path = self._copy.folder / kind / id
        if not SOUND.fullmatch(id) or not path.is_file():
            raise HTTPException(404)
        type = self._types().get(id) if kind == "sounds" else None
        return FileResponse(
            path,
            media_type=type if type in SOUNDS else "application/octet-stream",
            headers={"Cache-Control": "no-store", "Content-Disposition": "attachment"},
        )

    @staticmethod
    def _files(folder: Path) -> dict[str, Path]:
        found = {}
        for top in FOLDERS:
            for path in (folder / top).rglob("*"):
                name = path.relative_to(folder).as_posix()
                if allowed_file(name) and path.is_file() and path.stat().st_size <= MOST:
                    found[name] = path
        return found

    def finish(self, run: str) -> dict:
        """Puts everything in one version and sends it. Only then does this computer change."""
        with self._busy:
            self._check(run)
            root = self._copy.folder
            texts = [value for _, value in self._items.values() if value is not None]
            for name, (_, value) in self._items.items():
                # Windows does not take a star in a name.
                path = root / "saved" / f"{quote(name, safe="/!'()")}.json"
                if value is None:
                    path.unlink(missing_ok=True)
                elif not path.is_file() or path.read_bytes() != value.encode():
                    write(path, value.encode())
            # Voice messages and files of messages that are gone.
            for kind in ("sounds", "shared"):
                for id in self.have(run)[kind]:
                    if not any(id in text for text in texts):
                        (root / kind / id).unlink()
            types = self._types()
            left = {id: type for id, type in types.items() if (root / "sounds" / str(id)).is_file()}
            if left != types:
                self._types(left)

            incoming, marks = self._folder(root / "folder")
            sync = {
                "id": self._id,
                "rev": self._rev,
                "items": {
                    n: [rev, value is None] for n, (rev, value) in sorted(self._items.items())
                },
            }
            write(root / "sync.json", json.dumps(sync, indent=1).encode())
            write(root / ".gitattributes", b"* -text\n")
            if not (root / "README.md").exists():
                write(root / "README.md", PRIVATE_NOTE.encode())
            if self._copy.changed():
                about = {"app": "TalkVerse", "format": FORMAT, "made": int(time.time() * 1000)}
                write(root / "about.json", json.dumps(about).encode())
                self._copy.send("Sync from TalkVerse")

            for name, content in incoming.items():
                if content is None:
                    (self._own / name).unlink(missing_ok=True)
                else:
                    write(self._own / name, content)
            self._remember(private=web(self._name), id=self._id, rev=self._rev, files=marks)
            return {**self.have(run), "arrived": bool(incoming), "web": web(self._name)}

    def _folder(self, there: Path) -> tuple[dict[str, bytes | None], dict[str, str]]:
        """Brings the contacts and pictures in the copy up to date. Returns what has to change on
        this computer, and the fingerprints of what both have then."""
        mine, theirs = self._files(self._own), self._files(there)
        marks = {name: digest(path.read_bytes()) for name, path in mine.items()}
        others = {name: digest(path.read_bytes()) for name, path in theirs.items()}
        note = self._remembered()
        same = note.get("id") == self._id and note.get("rev", 0) <= self._rev
        base = note.get("files") if same else None
        incoming: dict[str, bytes | None] = {}
        for name, act in plan(marks, others, base if isinstance(base, dict) else {}).items():
            if act == "take":
                incoming[name] = theirs[name].read_bytes() if name in theirs else None
            elif act == "send" and name not in mine:
                theirs[name].unlink()
            else:
                content = mine[name].read_bytes()
                if act == "join":
                    other = theirs[name].read_bytes()
                    if name.endswith(".json"):
                        content = merged(content, other)
                    else:
                        lines = [*content.splitlines(), *other.splitlines()]
                        content = b"\n".join(dict.fromkeys(lines)) + b"\n"
                    incoming[name] = content
                if name.endswith((".toml", ".txt", ".json")):
                    if any(key.encode() in content for key in self._secrets()):
                        raise HTTPException(
                            409, f"One of your API keys is in {name}. Take it out, then try again."
                        )
                write(there / name, content)
        for name, content in incoming.items():
            if content is None:
                marks.pop(name, None)
            else:
                marks[name] = digest(content)
        return incoming, marks

    # ---- The public list ----

    def publish(self, new: Public) -> dict:
        name = tidy(new.address)
        with self._busy:
            private = self._remembered().get("private")
            if private and tidy(private).casefold() == name.casefold():
                raise HTTPException(409, "That is your private copy. Use another repository.")
            self._list.get(self._url.format(name))
            about = self._list.about()
            if about and about.get("kind") != "public":
                raise HTTPException(409, "That is a private copy. Use another repository.")
            people = read_all(self._people)[0]
            rows = []
            for one in new.people:
                if not (person := people.get(one.id)):
                    continue
                row = {"name": person.name, "about": person.summary, "level": one.level}
                if person.inspired_by:
                    row["inspired_by"] = person.inspired_by
                if person.character_from:
                    row["character_from"] = person.character_from
                rows.append(row)
            if not rows:
                raise HTTPException(422, "Tick at least one contact.")
            rows.sort(key=lambda row: (-row["level"], row["name"].casefold()))
            text = json.dumps(rows, indent=1, ensure_ascii=False)
            if any(key in text for key in self._secrets()):
                raise HTTPException(409, "One of your API keys is in a description. Take it out.")
            root = self._list.folder
            write(root / "contacts.json", text.encode())
            write(root / "README.md", as_page(rows).encode())
            write(root / "about.json", b'{"app": "TalkVerse", "kind": "public", "format": 1}\n')
            if self._list.changed():
                self._list.send("Update contacts and levels")
            self._remember(public=web(name))
            return {"web": web(name), "people": len(rows), "public": self._public(name)}


def as_page(rows: list[dict]) -> str:
    def cell(text: str) -> str:
        return re.sub(r"([\\|<>\[\]*_`#@])", r"\\\1", " ".join(text.split()))

    lines = [
        "# My TalkVerse contacts",
        "",
        "These are AI characters. None of them is the real person, and nobody named here is "
        "connected to this page.",
        "",
        "| Contact | Level | About | Inspired by |",
        "| --- | --- | --- | --- |",
    ]
    for row in rows:
        who = ", from ".join(filter(None, [row.get("inspired_by"), row.get("character_from")]))
        level = f"{row['level']} of 10"
        lines.append(f"| {cell(row['name'])} | {level} | {cell(row['about'])} | {cell(who)} |")
    return "\n".join(lines) + "\n"


def github_routes(github: GitHub) -> APIRouter:
    """As in move.py, everything that changes something takes JSON or PUT, which browsers do not let
    other websites send."""
    api = APIRouter(prefix="/api/github")

    @api.get("")
    def addresses() -> dict:
        return github.addresses()

    @api.put("/start")
    def start(to: Start) -> dict:
        return github.start(to)

    @api.put("/saved")
    def saved(run: str, trade: Trade) -> dict:
        return github.saved(run, trade)

    @api.get("/have")
    def have(run: str) -> dict:
        return github.have(run)

    @api.put("/sounds/{id}", status_code=204)
    async def keep_sound(run: str, id: str, request: Request) -> None:
        type = request.headers.get("content-type", "").split(";")[0].strip()
        await run_in_threadpool(github.keep, run, "sounds", id, await request.body(), type)

    @api.put("/shared/{id}", status_code=204)
    async def keep_file(run: str, id: str, request: Request) -> None:
        await run_in_threadpool(github.keep, run, "shared", id, await request.body())

    @api.get("/sounds/{id}")
    def sound(id: str) -> FileResponse:
        return github.one("sounds", id)

    @api.get("/shared/{id}")
    def file(id: str) -> FileResponse:
        return github.one("shared", id)

    @api.put("/finish")
    def finish(run: str) -> dict:
        return github.finish(run)

    @api.put("/public")
    def publish(new: Public) -> dict:
        return github.publish(new)

    return api
