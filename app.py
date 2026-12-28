"""Where Vercel starts the online copy of TalkVerse. On a computer, use `talk` instead."""

import sys
from pathlib import Path

from fastapi import FastAPI  # noqa: F401  Vercel looks for this name to know what the app is

sys.path.insert(0, str(Path(__file__).parent / "src"))

from companion.online import make_app  # noqa: E402

app = make_app()
