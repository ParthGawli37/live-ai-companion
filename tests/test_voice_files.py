"""The sound of a voice message is made once and kept."""

import asyncio

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from companion.voice_files import VoiceFiles, voice_file_routes

ID = "12345678-1234-1234-1234-123456789abc"


def test_a_sound_is_made_once_and_played_from_its_file(tmp_path):
    files, made = VoiceFiles(tmp_path / "voice"), []

    async def make():
        made.append(1)
        await asyncio.sleep(0.01)
        return b"mp3"

    async def run():
        both = await asyncio.gather(files.get(ID, make), files.get(ID, make))
        return [*both, await files.get(ID, make)]

    assert asyncio.run(run()) == [b"mp3"] * 3
    assert made == [1]
    app = FastAPI()
    app.include_router(voice_file_routes(files))
    page = TestClient(app)
    assert page.get(f"/api/voice-files/{ID}").content == b"mp3"
    assert page.delete(f"/api/voice-files/{ID}").status_code == 204
    assert page.get(f"/api/voice-files/{ID}").status_code == 404


def test_a_sound_is_finished_when_the_page_goes_away(tmp_path):
    files = VoiceFiles(tmp_path)

    async def make():
        await asyncio.sleep(0.02)
        return b"mp3"

    async def run():
        with pytest.raises(TimeoutError):
            await asyncio.wait_for(files.get(ID, make), 0.001)
        await asyncio.sleep(0.05)

    asyncio.run(run())
    assert files.path(ID).read_bytes() == b"mp3"


def test_a_failure_is_not_kept_and_other_names_are_refused(tmp_path):
    files = VoiceFiles(tmp_path)

    async def fail():
        raise ValueError("busy")

    async def make():
        return b"mp3"

    with pytest.raises(ValueError):
        asyncio.run(files.get(ID, fail))
    assert asyncio.run(files.get(ID, make)) == b"mp3"
    with pytest.raises(HTTPException):
        files.path("../keys")
