"""The same copy on GitHub as in github.py, for a phone, which has no Git and no Git sign-in.

Git itself is replaced by a library in plain Python. The sign-in is a token that the person makes on
GitHub for just the two TalkVerse repositories. It is kept like the other keys.
"""

from __future__ import annotations

import logging
import re
import stat
from collections.abc import Callable, MutableMapping
from pathlib import Path, PurePosixPath
from typing import Annotated
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from companion.files import write
from companion.github import AGAIN, Copy, web

TOKEN = "GITHUB_TOKEN"
AUTHOR = b"TalkVerse <talkverse@localhost>"
FILE = 0o100644

log = logging.getLogger(__name__)


def problem(error: Exception) -> HTTPException:
    """What to tell the person. The whole reason goes to the phone's log."""
    text = f"{type(error).__name__}: {error}"
    log.error("GitHub failed: %s", text)
    if re.search(r"Unauthorized|401|403|denied|not granted", text, re.I):
        return HTTPException(
            502, "GitHub refused the token. It may have ended, or not cover that repository."
        )
    if re.search(r"NotGitRepository|not found|404", text, re.I):
        return HTTPException(
            502, "There is no such repository yet, or the token does not cover it."
        )
    if re.search(r"GH013|push protection|secret", text, re.I):
        return HTTPException(
            502, "GitHub refused it, because something in it looks like a password or key."
        )
    if re.search(r"fetch first|non-fast-forward|stale|lock|reference already", text, re.I):
        return HTTPException(AGAIN, "Another device is syncing right now. Try again.")
    return HTTPException(502, "GitHub did not answer. Check your internet, then try again.")


class PhoneCopy(Copy):
    """A folder that holds the newest version of one repository, with what Git knows about it in
    `.git`. The names of files come from the repository, so they are checked before use."""

    def __init__(self, folder: Path, token: Callable[[], str]) -> None:
        super().__init__(folder)
        self._token = token
        self._repo = None
        self._head: bytes | None = None
        self._ref = b"refs/heads/main"

    def _client(self) -> tuple[object, str]:
        from dulwich.client import HttpGitClient, LocalGitClient

        parts = urlsplit(self._url)
        if parts.scheme not in ("http", "https"):  # only in tests
            return LocalGitClient(), self._url
        token = self._token()
        if not token:
            raise HTTPException(409, "Put in your GitHub token first.")
        client = HttpGitClient(
            f"{parts.scheme}://{parts.netloc}/",
            username="x-access-token",
            password=token,
            timeout=120,
        )
        return client, parts.path

    def get(self, url: str) -> None:
        from dulwich.repo import Repo

        self.folder.mkdir(parents=True, exist_ok=True)
        fresh = not (self.folder / ".git").is_dir()
        self._repo = Repo.init(str(self.folder)) if fresh else Repo(str(self.folder))
        self._url = url
        client, path = self._client()
        chosen: dict[str, bytes | None] = {}

        def wants(refs: dict[bytes, bytes], depth: int | None = None) -> list[bytes]:
            heads = {name: sha for name, sha in refs.items() if name.startswith(b"refs/heads/")}
            main = next(
                (name for name in heads if refs.get(b"HEAD") == heads[name] and name != b"HEAD"),
                None,
            )
            for name in (b"refs/heads/main", b"refs/heads/master"):
                if name in heads and refs.get(b"HEAD", heads[name]) == heads[name]:
                    main = name
                    break
            chosen["ref"], chosen["sha"] = main, heads.get(main)
            sha = chosen["sha"]
            return [sha] if sha and sha not in self._repo.object_store else []

        try:
            client.fetch(path, self._repo, determine_wants=wants, depth=1)
        except HTTPException:
            raise
        except Exception as error:
            raise problem(error) from None
        self._ref, self._head = chosen.get("ref") or b"refs/heads/main", chosen.get("sha")
        self._put(self._tree(self._head))

    def _tree(self, commit: bytes | None) -> dict[str, bytes]:
        """The fingerprint of each file of a version, by its name."""
        from dulwich.object_store import iter_tree_contents

        if commit is None:
            return {}
        store, found = self._repo.object_store, {}
        for entry in iter_tree_contents(store, store[commit].tree):
            name = entry.path.decode("utf-8", "replace")
            parts = PurePosixPath(name).parts
            odd = any(p in ("..", ".") or p.casefold() == ".git" or "\x00" in p for p in parts)
            if stat.S_ISREG(entry.mode) and parts and not name.startswith("/") and not odd:
                found[name] = entry.sha
        return found

    def _here(self) -> dict[str, Path]:
        return {
            path.relative_to(self.folder).as_posix(): path
            for path in self.folder.rglob("*")
            if path.is_file() and path.relative_to(self.folder).parts[0] != ".git"
        }

    def _put(self, tree: dict[str, bytes]) -> None:
        from dulwich.objects import Blob

        here = self._here()
        for name, path in here.items():
            if name not in tree:
                path.unlink()
        for name, sha in tree.items():
            if name in here and Blob.from_string(here[name].read_bytes()).id == sha:
                continue
            write(self.folder / name, self._repo.object_store[sha].data)

    def _new(self) -> tuple[bytes, dict[bytes, object]]:
        """The folder as a version, and what of it GitHub does not have yet."""
        from dulwich.index import commit_tree
        from dulwich.object_store import MemoryObjectStore, iter_tree_contents
        from dulwich.objects import Blob

        # Only what the newest version there has counts. This phone may also remember things from a
        # sync that never arrived.
        there = set()
        if self._head:
            store = self._repo.object_store
            root = store[self._head].tree
            there = {e.sha for e in iter_tree_contents(store, root, include_trees=True)} | {root}
        files, new = [], {}
        for name, path in self._here().items():
            blob = Blob.from_string(path.read_bytes())
            files.append((name.encode(), blob.id, FILE))
            if blob.id not in there:
                new[blob.id] = blob
        trees = MemoryObjectStore()
        root = commit_tree(trees, files)
        new |= {sha: trees[sha] for sha in trees if sha not in there}
        return root, new

    def changed(self) -> bool:
        root, _ = self._new()
        return self._head is None or self._repo.object_store[self._head].tree != root

    def send(self, words: str) -> None:
        import time

        from dulwich.objects import Commit
        from dulwich.pack import pack_objects_to_data

        root, new = self._new()
        commit = Commit()
        commit.tree, commit.message = root, words.encode()
        commit.parents = [self._head] if self._head else []
        commit.author = commit.committer = AUTHOR
        commit.author_time = commit.commit_time = int(time.time())
        commit.author_timezone = commit.commit_timezone = 0
        objects = [(one, None) for one in (*new.values(), commit)]
        client, path = self._client()

        def update(refs: dict[bytes, bytes]) -> dict[bytes, bytes]:
            if refs.get(self._ref) != self._head:
                raise HTTPException(AGAIN, "Another device is syncing right now. Try again.")
            return {self._ref: commit.id}

        def data(have, want, *, ofs_delta=False, progress=None):
            return pack_objects_to_data(objects, deltify=False)

        try:
            done = client.send_pack(path, update, data)
        except HTTPException:
            raise
        except Exception as error:
            raise problem(error) from None
        refused = next((why for why in (done.ref_status or {}).values() if why), None)
        if refused:
            raise problem(RuntimeError(str(refused)))
        # Kept here too, so that the next sync only has to fetch what is newer.
        self._repo.object_store.add_objects(objects)
        self._head = commit.id


class NewToken(BaseModel):
    token: Annotated[str, Field(max_length=500)]


def token_routes(
    keys: MutableMapping[str, str], keep_key: Callable[[str, str | None], bool]
) -> APIRouter:
    api = APIRouter(prefix="/api/github/token")

    @api.get("")
    def about() -> dict:
        return {"saved": bool(keys.get(TOKEN))}

    @api.put("")
    def save(new: NewToken) -> dict:
        token = new.token.strip()
        if not re.fullmatch(r"(github_pat_|ghp_)[A-Za-z0-9_]{20,300}", token):
            raise HTTPException(422, "That is not a GitHub token. It starts with github_pat_.")
        try:
            answer = httpx.get(
                "https://api.github.com/user",
                headers={"Authorization": f"Bearer {token}", "User-Agent": "TalkVerse"},
                timeout=20,
            )
        except httpx.HTTPError:
            raise HTTPException(502, "GitHub did not answer. Check your internet.") from None
        if answer.status_code == 401:
            raise HTTPException(422, "GitHub does not know this token. Copy it again.")
        if not answer.is_success:
            raise HTTPException(502, "GitHub could not check the token. Try again.")
        if not keep_key(TOKEN, token):
            raise HTTPException(503, "The token could not be stored. Try again.")
        keys[TOKEN] = token
        owner = str(answer.json().get("login", ""))
        return {"saved": True, "private": web(f"{owner}/talkverse-private")}

    @api.delete("", status_code=204)
    def remove() -> None:
        keep_key(TOKEN, None)
        keys.pop(TOKEN, None)

    return api
