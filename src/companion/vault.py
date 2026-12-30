"""Where the online copy keeps everything: one table in a Postgres database.

An online server forgets its files whenever it stops, so chats, settings, pictures, voice messages
and keys are rows here. Every change gets a higher number, `rev`, so that a phone, a computer or a
fresh server can ask for only what is new. A deleted row stays, without its value, to tell them.
"""

from __future__ import annotations

import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import psycopg

SETUP = """
create table if not exists talkverse (
    name text primary key, value bytea, rev bigint not null unique
);
create table if not exists talkverse_tries (
    who text not null, at timestamptz not null default now()
);
"""
# Which database this is, so that a device notices when it talks to a new one. It is no news to anyone.
MARK = """
insert into talkverse (name, value, rev)
values ('about:id', convert_to(gen_random_uuid()::text, 'UTF8'), 0) on conflict do nothing;
"""
LOCK = 7_425_533  # any number, the same for every server
PAGE = 3_000_000  # bytes per answer; the host allows 4.5 MB


@dataclass(frozen=True)
class Row:
    name: str
    value: bytes | None  # None: it was deleted
    rev: int
    held: bool = False  # there is a value, but it was left out because it is big; `get` has it


@dataclass(frozen=True)
class News:
    rows: list[Row]
    rev: int  # where to go on from next time
    more: bool


class Vault:
    def __init__(self, url: str) -> None:
        self._url = url
        self._lock = threading.Lock()
        self._db: psycopg.Connection | None = None
        self._ready = False
        self._id = ""

    def _run(self, act: Callable[[psycopg.Cursor], Any]) -> Any:
        """Runs `act` as one change. A free database sleeps and drops its connections, so a lost
        one is opened again once."""
        with self._lock:
            for again in (True, False):
                try:
                    if self._db is None or self._db.closed:
                        # A shared pool in front of the database cannot keep prepared statements.
                        self._db = psycopg.connect(
                            self._url, connect_timeout=15, prepare_threshold=None
                        )
                    with self._db.transaction(), self._db.cursor() as cursor:
                        if not self._ready:
                            cursor.execute("select pg_advisory_xact_lock(%s)", (LOCK,))
                            cursor.execute(SETUP)
                            cursor.execute(MARK)
                        result = act(cursor)
                    self._ready = True
                    return result
                except psycopg.OperationalError:
                    if self._db is not None:
                        self._db.close()
                    self._db = None
                    if not again:
                        raise

    def news(self, kind: str, since: int, hold: str = "") -> News:
        """What changed after `since` among the names that start with `kind`, oldest first. Names
        that match `hold`, a pattern for `like`, come without their value."""
        return self._run(lambda cursor: self._news(cursor, kind, since, (), hold))

    @staticmethod
    def _news(
        cursor: psycopg.Cursor, kind: str, since: int, but: Sequence[str], hold: str = ""
    ) -> News:
        cursor.execute("select coalesce(max(rev), 0) from talkverse")
        newest = cursor.fetchone()[0]
        cursor.execute(
            """select name, case when held then null else value end, rev, held from (
                select name, value, rev, held,
                    sum(case when held then 100 else coalesce(length(value), 0) + 100 end)
                        over (order by rev)
                    - case when held then 0 else coalesce(length(value), 0) end as before
                from (
                    select name, value, rev, value is not null and name like %s as held
                    from talkverse where rev > %s and starts_with(name, %s) and name <> all(%s)
                ) as new
            ) as found where before <= %s order by rev""",
            (hold, since, kind, list(but), PAGE),
        )
        rows = [Row(*row) for row in cursor.fetchall()]
        last = rows[-1].rev if rows else since
        cursor.execute(
            """select exists (select 1 from talkverse
            where rev > %s and starts_with(name, %s) and name <> all(%s))""",
            (last, kind, list(but)),
        )
        more = cursor.fetchone()[0]
        return News(rows, last if more else max(newest, since), more)

    def trade(
        self, kind: str, since: int, changes: Mapping[str, tuple[bytes | None, int]]
    ) -> tuple[dict[str, int], News]:
        """Saves changes and returns the new number of each, with what else is new.

        Each change comes with the number it was based on. If the row has moved on since then it
        is left alone, and the present one is in the news for the sender to combine with.
        """

        def act(cursor: psycopg.Cursor) -> tuple[dict[str, int], News]:
            written: dict[str, int] = {}
            stale: list[int] = []
            if changes:
                rev = self._begin(cursor)
                cursor.execute(
                    "select name, rev from talkverse where name = any(%s)", (list(changes),)
                )
                present = dict(cursor.fetchall())
                for name, (value, base) in changes.items():
                    if present.get(name, 0) != base:
                        if name in present:
                            stale.append(present[name])
                            continue
                    rev += 1
                    self._write(cursor, name, value, rev)
                    written[name] = rev
            # One that lost out may be older than what the sender has already asked for.
            start = min([since, *(rev - 1 for rev in stale)])
            return written, self._news(cursor, kind, start, list(written))

        return self._run(act)

    def put(self, changes: Mapping[str, bytes | None]) -> dict[str, int]:
        """Saves rows whatever is there now."""

        def act(cursor: psycopg.Cursor) -> dict[str, int]:
            rev = self._begin(cursor)
            written = {}
            for name, value in changes.items():
                rev += 1
                self._write(cursor, name, value, rev)
                written[name] = rev
            return written

        return self._run(act) if changes else {}

    @staticmethod
    def _begin(cursor: psycopg.Cursor) -> int:
        # One writer at a time, so nobody can see a higher number before a lower one is there.
        cursor.execute("select pg_advisory_xact_lock(%s)", (LOCK,))
        cursor.execute("select coalesce(max(rev), 0) from talkverse")
        return cursor.fetchone()[0]

    @staticmethod
    def _write(cursor: psycopg.Cursor, name: str, value: bytes | None, rev: int) -> None:
        cursor.execute(
            """insert into talkverse (name, value, rev) values (%s, %s, %s)
            on conflict (name) do update set value = excluded.value, rev = excluded.rev""",
            (name, value, rev),
        )

    def get(self, name: str) -> bytes | None:
        def act(cursor: psycopg.Cursor) -> bytes | None:
            cursor.execute("select value from talkverse where name = %s", (name,))
            row = cursor.fetchone()
            return row and row[0]

        return self._run(act)

    def id(self) -> str:
        if not self._id:
            self._id = (self.get("about:id") or b"").decode()
        return self._id

    def names(self, kind: str) -> list[str]:
        def act(cursor: psycopg.Cursor) -> list[str]:
            cursor.execute(
                "select name from talkverse where value is not null and starts_with(name, %s)",
                (kind,),
            )
            return [name for (name,) in cursor.fetchall()]

        return self._run(act)

    # ---- Wrong passwords ----

    def try_login(self, who: str, most: int, most_together: int) -> bool:
        """Counts a try from `who`. False when there were too many in the last 15 minutes."""

        def act(cursor: psycopg.Cursor) -> bool:
            cursor.execute("select pg_advisory_xact_lock(%s)", (LOCK + 1,))
            cursor.execute("delete from talkverse_tries where at < now() - interval '15 minutes'")
            cursor.execute(
                "select count(*) filter (where who = %s), count(*) from talkverse_tries", (who,)
            )
            mine, everyone = cursor.fetchone()
            if mine >= most or everyone >= most_together:
                return False
            cursor.execute("insert into talkverse_tries (who) values (%s)", (who,))
            return True

        return self._run(act)

    def forgive(self, who: str) -> None:
        self._run(lambda c: c.execute("delete from talkverse_tries where who = %s", (who,)))
