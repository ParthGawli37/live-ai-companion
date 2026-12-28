"""The time where the person is. An online server is usually in another time zone."""

from __future__ import annotations

from contextvars import ContextVar
from datetime import UTC, datetime, timedelta

# Minutes ahead of UTC, for the request being answered. None: the clock of this computer.
ahead: ContextVar[int | None] = ContextVar("ahead", default=None)


def now() -> datetime:
    minutes = ahead.get()
    if minutes is None:
        return datetime.now()
    return datetime.now(UTC).replace(tzinfo=None) + timedelta(minutes=minutes)
