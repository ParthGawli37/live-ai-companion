"""Live calls: Groq turns speech into text, and Fish Audio speaks the replies."""

from __future__ import annotations

import asyncio
import re
from collections.abc import AsyncIterator, Callable, Collection, Mapping, Sequence
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from companion.config import Voice
from companion.personalities import Personality

GROQ = "https://api.groq.com/openai/v1/audio/transcriptions"
FISH = "https://api.fish.audio"
MAX_AUDIO = 4_000_000  # well past the longest turn or voice message the page records
SOUNDS = {"audio/wav": "wav", "audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg"}

SPOKEN_RULES = """\
This is a live voice call. Your words are spoken aloud and theirs are transcribed, so forgive \
odd words and guess what they meant.
- Say one or two short sentences, then let them talk. Go longer only when they ask for a story \
or an explanation.
- Keep it two-way. Often end with a real question, or bring something up yourself, but not in \
every reply.
- Use contractions and small reactions such as "hmm" or "oh nice". No emoji, lists, links or \
markdown.
- Now and then you may put one sound in square brackets where it happens, such as [laughs] or \
[sighs]. Nothing else goes in brackets."""

GROUP_CALL_RULES = """\
- This is a group call. Two or three of you speak each time, one or two short sentences each, on a \
line of your own that starts with your name. Answer each other out loud, by name when it helps, \
and not only the person. Leave gaps for them."""

VOICE_MESSAGES = """\
Voice messages work here too. Their lines that start with [voice] are voice messages they \
recorded, written down for you, so forgive odd words.
- To send one yourself, start a line with [voice] and write the words you would say, all on that \
line: one to four natural sentences, no emoji or symbols. You may put a sound in brackets where \
it happens, such as [laughs].
- Send one when they ask for it, often when they just sent you one, and otherwise only now and \
then, when hearing you says more than reading you: a story, comfort, excitement. Most messages \
stay typed."""


class CallError(Exception):
    """Something the call needs did not work. The message is shown to the person."""


def _problem(service: str, response: httpx.Response) -> CallError:
    reasons = {
        401: "key was refused",
        402: "this needs paid credit",
        403: "key was refused",
        429: "free limit reached",
    }
    reason = reasons.get(
        response.status_code, f"service is having trouble ({response.status_code})"
    )
    return CallError(f"{service}: {reason}")


def _words(text: str) -> set[str]:
    return set(re.findall(r"\w+", text.lower()))


def choose_voice(
    found: list[dict[str, Any]], person: Personality, taken: Collection[str] = ()
) -> dict[str, Any] | None:
    """The voice that matches most of the wanted words. The last one, male or female, is a must.

    A voice that mentions the person behind the personality is skipped, so nobody is copied.
    One already `taken` by someone else in the call is used only if nothing else fits.
    """
    wanted = person.voice.lower().split()
    person_names = {w for w in _words(person.inspired_by or "") if len(w) > 2}
    best, best_score = None, (False, 0)
    for voice in found:
        text = [voice.get("title"), voice.get("description"), *(voice.get("tags") or [])]
        words = _words(" ".join(t for t in text if t))
        if wanted[-1] not in words or words & person_names:
            continue
        score = (voice["_id"] not in taken, sum(w in words for w in wanted))
        if score > best_score:
            best, best_score = voice, score
    return best


class Caller:
    def __init__(self, voice: Voice, client: httpx.AsyncClient, keys: Mapping[str, str]) -> None:
        self._settings = voice
        self._client = client
        self._groq = keys.get("GROQ_API_KEY")
        self._fish = keys.get("FISH_API_KEY")
        self._found: dict[str, list[dict[str, Any]]] = {}

    async def pick_up(self, people: Sequence[Personality]) -> dict[str, Any]:
        """What the page needs to start a call. Finds the voice now, so the first words are fast."""
        voices: dict[str, str | None] = {}
        problem = ""
        for person in people:
            # In turn, so that each person in a group gets a voice of their own.
            try:
                voices[person.id] = (await self._voice(person, voices.values()))["_id"]
            except CallError as exc:
                voices[person.id] = None
                problem = problem or str(exc)
        return {
            "listening": bool(self._groq),
            "voices": voices,
            "problem": problem,
            "pause_ms": self._settings.pause_ms,
        }

    async def listen(self, audio: bytes, kind: str = "audio/wav") -> str:
        if not self._groq:
            raise CallError("Hearing you needs a free Groq key. Add GROQ_API_KEY to .env")
        problem = None
        for model in self._settings.listen_models:
            data = {"model": model, "response_format": "verbose_json", "temperature": "0"}
            if self._settings.language:
                data["language"] = self._settings.language
            try:
                response = await self._client.post(
                    GROQ,
                    headers={"Authorization": f"Bearer {self._groq}"},
                    data=data,
                    files={"file": (f"turn.{SOUNDS[kind]}", audio, kind)},
                )
            except httpx.HTTPError:
                raise CallError("Groq: could not connect") from None
            if response.status_code == 200:
                # Whisper invents words such as "Thank you" for noise, so unlikely parts go.
                parts = response.json().get("segments") or []
                said = [p["text"].strip() for p in parts if p.get("no_speech_prob", 0) < 0.6]
                return " ".join(said).strip()
            problem = _problem("Groq", response)
        raise problem or CallError("listen_models in config.toml is empty")

    async def _voice(
        self, person: Personality, taken: Collection[str | None] = ()
    ) -> dict[str, Any]:
        if not self._fish:
            raise CallError("No Fish Audio key. Add FISH_API_KEY to .env")
        if person.voice_id:
            return {"_id": person.voice_id}
        if not (person.voice or "").strip():
            raise CallError(f"Fish Audio: {person.name} has no voice set")
        # The full description may match little, so each word is looked up as well.
        searches = dict.fromkeys((person.voice, *person.voice.split()))
        new = [words for words in searches if words not in self._found]
        for words, voices in zip(
            new, await asyncio.gather(*(self._search(words) for words in new)), strict=True
        ):
            self._found[words] = voices
        found = [voice for words in searches for voice in self._found[words]]
        voice = choose_voice(found, person, taken)
        if voice is None:
            raise CallError(f"Fish Audio: no matching voice for {person.name}")
        return voice

    async def _search(self, words: str) -> list[dict[str, Any]]:
        try:
            response = await self._client.get(
                f"{FISH}/model",
                headers=self._fish_headers(),
                params={
                    # Voices made from a written description, not from a recording of someone.
                    "source": "voice_design",
                    "title": words,
                    "language": self._settings.language or "en",
                    "page_size": 50,
                },
            )
        except httpx.HTTPError:
            raise CallError("Fish Audio: could not connect") from None
        if response.status_code != 200:
            raise _problem("Fish Audio", response)
        return response.json().get("items") or []

    def _fish_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self._fish}"}

    async def speak(
        self, text: str, person: Personality, voice_id: str | None = None
    ) -> AsyncIterator[bytes]:
        """Starts the speech and returns its audio (MP3) as it arrives.

        `voice_id` is the voice `pick_up` chose, which in a group can differ from the usual one.
        """
        if not (self._fish and voice_id):
            voice_id = (await self._voice(person))["_id"]
        try:
            request = self._client.build_request(
                "POST",
                f"{FISH}/v1/tts",
                headers={**self._fish_headers(), "model": self._settings.fish_model},
                json={
                    "text": text,
                    "reference_id": voice_id,
                    "format": "mp3",
                    "latency": "low",
                },
            )
            response = await self._client.send(request, stream=True)
        except httpx.HTTPError:
            raise CallError("Fish Audio: could not connect") from None
        if response.status_code != 200:
            await response.aclose()
            raise _problem("Fish Audio", response)

        async def audio() -> AsyncIterator[bytes]:
            try:
                async for piece in response.aiter_bytes():
                    yield piece
            finally:
                await response.aclose()

        return audio()


class SpeakRequest(BaseModel):
    text: Annotated[str, Field(min_length=1, max_length=2000)]
    personality: str
    voice_id: Annotated[str, Field(max_length=100)] | None = None


def call_routes(caller: Caller, people: Callable[[], Mapping[str, Personality]]) -> APIRouter:
    api = APIRouter(prefix="/api")

    def failed(exc: CallError) -> JSONResponse:
        return JSONResponse({"reason": str(exc)}, status_code=502)

    @api.get("/call")
    async def pick_up(personality: Annotated[list[str], Query(max_length=6)]) -> dict:
        known = people()
        callers = [known[id] for id in dict.fromkeys(personality) if id in known]
        if not callers:
            raise HTTPException(404)
        return await caller.pick_up(callers)

    @api.post("/listen")
    async def listen(request: Request) -> Response:
        # Types other websites cannot send here without the browser asking this server first.
        kind = request.headers.get("content-type", "").split(";")[0].strip()
        if kind not in SOUNDS:
            raise HTTPException(415)
        audio = b""
        async for piece in request.stream():
            audio += piece
            if len(audio) > MAX_AUDIO:
                raise HTTPException(413)
        try:
            return JSONResponse({"text": await caller.listen(audio, kind)})
        except CallError as exc:
            return failed(exc)

    @api.post("/speak")
    async def speak(request: SpeakRequest) -> Response:
        person = people().get(request.personality)
        if person is None:
            raise HTTPException(404)
        try:
            audio = await caller.speak(request.text, person, request.voice_id)
        except CallError as exc:
            return failed(exc)
        return StreamingResponse(audio, media_type="audio/mpeg")

    return api
