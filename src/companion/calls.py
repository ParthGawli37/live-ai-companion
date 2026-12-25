"""Live calls: Groq turns speech into text, and Fish Audio speaks the replies."""

from __future__ import annotations

import asyncio
import json
import re
import unicodedata
from collections.abc import AsyncIterator, Callable, Collection, Mapping, Sequence
from pathlib import Path
from typing import Annotated, Any
from urllib.parse import quote

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from companion import keys as key_store
from companion.cast import write
from companion.config import Voice
from companion.groups import MAX_GROUP
from companion.personalities import Personality

GROQ = "https://api.groq.com/openai/v1/audio/transcriptions"
FISH = "https://api.fish.audio"
VOICES = "_voices.json"
VOICE_ID = re.compile(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])")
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


class NotDesigned(CallError):
    """A voice that was asked for by its id must not or cannot be used."""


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


def _about(voice: Mapping[str, Any]) -> set[str]:
    text = [voice.get("title"), voice.get("description"), *(voice.get("tags") or [])]
    return _words(" ".join(t for t in text if t))


def _names(voice: Mapping[str, Any], person: Personality) -> bool:
    """Whether a voice mentions who the personality is based on, so it may imitate them."""
    return bool(_about(voice) & {w for w in _words(person.inspired_by or "") if len(w) > 2})


def choose_voice(
    found: list[dict[str, Any]], person: Personality, taken: Collection[str] = ()
) -> dict[str, Any] | None:
    """The voice that matches most of the wanted words. The last one, male or female, is a must.

    A voice that mentions the person behind the personality is skipped, so nobody is copied.
    One already `taken` by someone else in the call is used only if nothing else fits.
    """
    wanted = person.voice.lower().split()
    best, best_score = None, (False, 0)
    for voice in found:
        words = _about(voice)
        if wanted[-1] not in words or _names(voice, person):
            continue
        score = (voice["_id"] not in taken, sum(w in words for w in wanted))
        if score > best_score:
            best, best_score = voice, score
    return best


def _searches(person: Personality) -> list[str]:
    """What to look for. The full description may match little, so each word is tried as well."""
    voice = (person.voice or "").strip()
    return list(dict.fromkeys((voice, *voice.split()))) if voice else []


def test_line(person: Personality) -> str:
    """Something short in the person's own style, from the sample chat in their file."""
    sample = person.examples[0]["you"] if person.examples else "This is how I sound in our calls."
    said = []
    for line in sample.strip().splitlines()[:2]:
        # Emoji and the marks for bold or italics are not for reading aloud.
        kept = (c for c in line if c not in "*_~`\ufe0f" and unicodedata.category(c) != "So")
        if text := " ".join("".join(kept).split()):
            said.append(text if text[-1] in ".!?…" else f"{text}.")
    return " ".join([f"Hey, it's {person.name}.", *said])[:300]


class Caller:
    """`own` is the person's own folder, where the voices they chose are kept."""

    def __init__(
        self,
        voice: Voice,
        client: httpx.AsyncClient,
        keys: Mapping[str, str],
        own: Path | None = None,
        fish_source: str | None = None,
    ) -> None:
        self._settings = voice
        self._client = client
        self._groq = keys.get("GROQ_API_KEY")
        self._fish = keys.get(key_store.FISH)
        self._fish_source = fish_source
        self._file = own / VOICES if own else None
        self._checked: dict[str, dict[str, Any]] = {}
        self._found: dict[str, list[dict[str, Any]]] = {}

    async def pick_up(self, people: Sequence[Personality]) -> dict[str, Any]:
        """What the page needs to start a call. Finds the voice now, so the first words are fast."""
        voices: dict[str, str | None] = {}
        problem = failed = ""
        try:
            await self._look_up([p for p in people if not self._pinned(p)])
        except CallError as exc:
            # Asking again for each person would only make a big group wait for the same answer.
            problem = failed = str(exc)
        for person in people:
            if failed and not self._pinned(person):
                voices[person.id] = None
                continue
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
            raise CallError("No Fish Audio key (FISH_API_KEY). Save one in Settings, under Voices")
        exact = self._pinned(person)
        if exact:
            try:
                return await self._exact(exact, person)
            except NotDesigned:
                pass  # carry on with the automatic one
        if not (person.voice or "").strip():
            raise CallError(f"Fish Audio: {person.name} has no voice set")
        await self._look_up([person])
        found = [voice for words in _searches(person) for voice in self._found[words]]
        voice = choose_voice(found, person, taken)
        if voice is None:
            raise CallError(f"Fish Audio: no matching voice for {person.name}")
        return voice

    def _pinned(self, person: Personality) -> str | None:
        return self.chosen().get(person.id, {}).get("id") or person.voice_id

    async def _look_up(self, people: Sequence[Personality]) -> None:
        """Finds the voices that could suit these people, a few searches at a time."""
        if not self._fish:
            return
        words = dict.fromkeys(w for p in people for w in _searches(p))
        turns = asyncio.Semaphore(8)

        async def search(words: str) -> None:
            async with turns:
                self._found[words] = await self._search(words)

        await asyncio.gather(*(search(w) for w in words if w not in self._found))

    # ---- Voices chosen by hand ----

    def chosen(self) -> dict[str, dict[str, str]]:
        """The voices chosen in the app: {personality id: {id, title}}."""
        try:
            saved = json.loads(self._file.read_text(encoding="utf-8")) if self._file else {}
        except (OSError, ValueError):
            return {}
        return saved if isinstance(saved, dict) else {}

    async def choose(self, person: Personality, pasted: str) -> str:
        """Checks and saves a voice for someone. It stays until they are given another one."""
        voice = await self._pasted(person, pasted)
        title = voice.get("title") or "Untitled voice"
        self._save_chosen({**self.chosen(), person.id: {"id": voice["_id"], "title": title}})
        return title

    async def test(self, person: Personality, pasted: str) -> AsyncIterator[bytes]:
        """Someone's voice, or the pasted one before it is saved."""
        voice = await self._pasted(person, pasted) if pasted.strip() else await self._voice(person)
        return await self.speak(test_line(person), person, voice["_id"])

    async def _pasted(self, person: Personality, pasted: str) -> dict[str, Any]:
        """The voice someone pasted, by its id or the address of its page, if it can be used."""
        if not self._fish:
            raise CallError("Save your Fish Audio key first, in Settings, under Voices")
        if pasted.strip() == self._fish:
            raise CallError("That is your API key. It goes in Settings, under Voices")
        match = VOICE_ID.search(pasted.lower())
        if not match:
            raise CallError("That is not a voice ID. It has 32 letters and numbers")
        return await self._exact(match[0], person)

    def unchoose(self, id: str) -> None:
        self._save_chosen({k: v for k, v in self.chosen().items() if k != id})

    def _save_chosen(self, voices: Mapping[str, Mapping[str, str]]) -> None:
        if self._file:
            write(self._file, json.dumps(voices, ensure_ascii=False, indent=2).encode())

    async def _exact(self, id: str, person: Personality) -> dict[str, Any]:
        """One voice by its id, if it is a designed one that does not imitate the person."""
        if id not in self._checked:
            response = await self._get(f"/model/{quote(id, safe='')}")
            if response.status_code in (400, 404, 422):
                raise NotDesigned("Fish Audio has no voice with that ID")
            if response.status_code != 200:
                raise _problem("Fish Audio", response)
            self._checked[id] = {**response.json(), "_id": id}
        voice = self._checked[id]
        title = voice.get("title") or "That voice"
        if voice.get("source") != "voice_design":
            raise NotDesigned(
                f'"{title}" is not marked as a designed voice on Fish Audio, so it may be a copy '
                "of a real person's voice"
            )
        if _names(voice, person):
            raise NotDesigned(f'"{title}" mentions {person.inspired_by}, so it may imitate them')
        return voice

    # ---- The key ----

    def key_status(self) -> dict[str, Any]:
        """Whether there is a key and where it came from. Never the key itself."""
        return {"saved": bool(self._fish), "source": self._fish_source if self._fish else None}

    async def save_key(self, key: str) -> str | None:
        """Keeps the key. Returns why Fish Audio could not check it, if it couldn't."""
        key = key.strip()
        if self._fish_source == ".env":
            raise CallError("Your key is in the .env file, which comes first. Change it there")
        if not re.fullmatch(r"[\x21-\x7e]{8,300}", key):
            raise CallError("That does not look like an API key")
        unchecked = None
        try:
            response = await self._get("/model", {"page_size": 1}, key)
        except CallError as exc:
            unchecked = str(exc)
        else:
            if response.status_code in (401, 403):
                raise _problem("Fish Audio", response)
            if response.status_code != 200:
                unchecked = str(_problem("Fish Audio", response))
        if not key_store.keep(key_store.FISH, key):
            raise CallError("This computer could not store the key. Use the .env file instead")
        self._fish, self._fish_source = key, "app"
        return unchecked

    def remove_key(self) -> None:
        if self._fish_source != "app":
            raise CallError("Only a key saved here can be removed here")
        if not key_store.keep(key_store.FISH, None):
            raise CallError("The key could not be removed")
        self._fish = self._fish_source = None

    async def _get(
        self, path: str, params: Mapping[str, Any] | None = None, key: str | None = None
    ) -> httpx.Response:
        try:
            return await self._client.get(
                f"{FISH}{path}",
                headers={"Authorization": f"Bearer {key or self._fish}"},
                params=params,
            )
        except httpx.HTTPError:
            raise CallError("Fish Audio: could not connect") from None

    async def _search(self, words: str) -> list[dict[str, Any]]:
        response = await self._get(
            "/model",
            {
                # Voices made from a written description, not from a recording of someone.
                "source": "voice_design",
                "title": words,
                "language": self._settings.language or "en",
                "page_size": 50,
            },
        )
        if response.status_code != 200:
            raise _problem("Fish Audio", response)
        return response.json().get("items") or []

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
                headers={
                    "Authorization": f"Bearer {self._fish}",
                    "model": self._settings.fish_model,
                },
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


class ChosenVoice(BaseModel):
    voice: Annotated[str, Field(max_length=500)]


class NewKey(BaseModel):
    key: Annotated[str, Field(max_length=500)]


def call_routes(caller: Caller, people: Callable[[], Mapping[str, Personality]]) -> APIRouter:
    api = APIRouter(prefix="/api")

    def failed(exc: CallError) -> JSONResponse:
        return JSONResponse({"reason": str(exc)}, status_code=502)

    @api.get("/call")
    async def pick_up(personality: Annotated[list[str], Query(max_length=MAX_GROUP)]) -> dict:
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

    # Changes use PUT or DELETE, which browsers do not let other websites send here.

    @api.get("/voices/{id}")
    def chosen_voice(id: str) -> dict:
        return {"title": caller.chosen().get(id, {}).get("title")}

    @api.put("/voices/{id}")
    async def choose(id: str, chosen: ChosenVoice) -> Response:
        person = people().get(id)
        if person is None:
            raise HTTPException(404)
        try:
            return JSONResponse({"title": await caller.choose(person, chosen.voice)})
        except CallError as exc:
            return failed(exc)

    @api.post("/voices/{id}/test")
    async def test(id: str, pasted: ChosenVoice) -> Response:
        person = people().get(id)
        if person is None:
            raise HTTPException(404)
        try:
            audio = await caller.test(person, pasted.voice)
        except CallError as exc:
            return failed(exc)
        return StreamingResponse(audio, media_type="audio/mpeg")

    @api.delete("/voices/{id}", status_code=204)
    def unchoose(id: str) -> None:
        caller.unchoose(id)

    @api.get("/fish-key")
    def key_status() -> dict:
        return caller.key_status()

    @api.put("/fish-key")
    async def save_key(new: NewKey) -> Response:
        try:
            unchecked = await caller.save_key(new.key)
        except CallError as exc:
            return failed(exc)
        return JSONResponse(
            {**caller.key_status(), **({"unchecked": unchecked} if unchecked else {})}
        )

    @api.delete("/fish-key")
    def remove_key() -> Response:
        try:
            caller.remove_key()
        except CallError as exc:
            return failed(exc)
        return JSONResponse(caller.key_status())

    return api
