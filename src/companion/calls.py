"""Live calls: Groq turns speech into text, and Fish Audio speaks the replies."""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import unicodedata
from collections.abc import AsyncIterator, Callable, Mapping, MutableMapping, Sequence
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import quote

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from companion import keys as key_store
from companion.cast import write
from companion.config import Voice
from companion.groups import MAX_GROUP
from companion.personalities import Personality
from companion.rights import RIGHTS, is_thin, known_name
from companion.voice_files import VoiceFiles
from companion.voices import REGISTRY, Profile, match, names, profile_of, read_profiles

GROQ = "https://api.groq.com/openai/v1/audio/transcriptions"
FISH = "https://api.fish.audio"
VOICES = "_voices.json"
VOICE_ID = re.compile(r"(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])")
WAITS = (1, 3, None)  # seconds before a search for voices is tried again, and then no more
MAX_AUDIO = 4_000_000  # well past the longest turn or voice message the page records
SOUNDS = {
    "audio/wav": "wav",
    "audio/webm": "webm",
    "audio/mp4": "mp4",
    "audio/ogg": "ogg",
    "audio/mpeg": "mp3",
}

SPOKEN_RULES = """\
This is a live voice call. Your words are spoken aloud and theirs are transcribed, so forgive odd \
words and guess what they meant.
- Say one or two short sentences, then let them talk. Go longer only when they ask for a story or \
an explanation.
- Keep it two-way. Often end with a real question, or bring something up yourself, but not in \
every reply.
- Talk the way people really talk, not the way they write: contractions, uneven sentences, small \
reactions such as "hmm" or "oh nice", and now and then an "um", a "…" where you think, or a \
sentence you start over. No emoji, lists, links or markdown.
- Start every answer with how you feel in square brackets, one to four words, such as [excited], \
[sad, quiet], [angry], [teasing] or [tender], and put a new one where the feeling changes. The \
voice acts it out and they never see it. Let the words carry it too: short and hard when angry, \
trailing off when sad, quick with an "!" when happy.
- Use the words and grammar of where you come from, so your accent is heard, but spell them so \
that they are easy to read.
- Now and then you may put one sound in square brackets where it happens, such as [laughs] or \
[sighs]. Nothing else goes in brackets."""

VOICE_MESSAGES = """\
Voice messages work here too. Their lines that start with [voice] are voice messages they \
recorded, written down for you, so forgive odd words.
- To send one yourself, start a line with [voice], never put it inside a sentence, and write the \
words you would say, all on that line: one to four sentences the way people really talk, not the \
way they write, with contractions, uneven sentences and now and then an "um", a "…" where you \
think, or a sentence you start over. No emoji or symbols.
- Start the words with how you feel in square brackets, one to four words, such as [excited], \
[sad, quiet], [angry], [teasing] or [tender], and put a new one where the feeling changes. The \
voice acts it out and they never see it. Let the words carry it too: short and hard when angry, \
trailing off when sad, quick with an "!" when happy. For example: [voice] [excited] Wait, no way, \
you got it?! [tender] I'm so proud of you… really.
- Use the words and grammar of where you come from, so your accent is heard, but spell them so \
that they are easy to read. You may put a sound in brackets where it happens, such as [laughs]. \
Typed messages have no feelings or sounds in brackets.
- Send one when they ask for it, often when they just sent you one, and otherwise only now and \
then, when hearing you says more than reading you: a story, comfort, excitement. Most messages \
stay typed."""


class CallError(Exception):
    """Something the call needs did not work. The message is shown to the person."""

    lasting = False  # whether trying again would only give the same answer


class Lasting(CallError):
    """Something that stays that way until the person changes it."""

    lasting = True


class NotDesigned(Lasting):
    """A voice that was asked for by its id must not or cannot be used."""


class NeedsRights(Lasting):
    """A voice can be used once the person says why they may. `source` is whether to say whose."""

    def __init__(self, message: str, source: bool) -> None:
        super().__init__(message)
        self.source = source


class NoVoice(Lasting):
    """Nothing on Fish Audio fits this one person."""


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
    kind = Lasting if response.status_code in (401, 402, 403) else CallError
    return kind(f"{service}: {reason}")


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


def _is_designed(voice: Mapping[str, Any]) -> bool:
    return voice.get("source") == "voice_design"


def _copy_of(title: str, who: str) -> str:
    return (
        f"\"{title}\" appears to reference {who}. If you have explicit permission or a licence "
        "for this voice, select that right and explain its source. Otherwise choose a designed "
        "voice or one you are authorised to use."
    )


# A line that starts with a feeling, and not only with a sound such as [laughs].
FEELING = re.compile(
    r"\s*\[(?![^\]]*\b(?:laugh|chuckl|giggl|sigh|gasp|snort|groan|cough|sniff|yawn|clear)\w*)[^\]]+\]"
)


def _direction(person: Personality, registry: Mapping[str, Profile], text: str = "") -> str:
    """How to say a line. A long description of a person makes the voice act it out, or read it."""
    if person.id in registry:
        style = registry[person.id].style
    else:
        style = re.split(r"[.;\n]", person.speech.strip(), maxsplit=1)[0]
        if len(style) > 80:
            style = style[:80].rsplit(" ", 1)[0]
    style = re.sub(r"[\[\]<>]", "", style).strip(" ,")
    accent = profile_of(person, registry).accent
    parts = [
        f"{accent} accent" if accent else "",
        # The usual manner would hold back a line that is angry or sad.
        "" if FEELING.match(text) else style,
        "natural and unscripted, like talking to a friend",
    ]
    return f"[{', '.join(part for part in parts if part)}]"


def _words_for(person: Personality, registry: Mapping[str, Profile]) -> str:
    """A stable fingerprint of the effective voice profile; changes trigger a fresh auto-match."""
    profile = profile_of(person, registry)
    return json.dumps(
        {
            "gender": profile.gender,
            "age": profile.age,
            "language": profile.language,
            "accent": profile.accent,
            "pitch": profile.pitch,
            "words": profile.words,
            "style": profile.style,
            "speed": profile.speed,
            "avoid": profile.avoid,
        },
        ensure_ascii=False,
        sort_keys=True,
    )


class Caller:
    """`everyone` returns the people in the app now. The last of `folders` is the person's own,
    where the voice of each of them is kept."""

    def __init__(
        self,
        voice: Voice,
        client: httpx.AsyncClient,
        keys: MutableMapping[str, str],
        everyone: Callable[[], Mapping[str, Personality]],
        folders: Sequence[Path] = (),
        fish_source: str | None = None,
        keep_key: Callable[[str, str | None], bool] | None = None,
    ) -> None:
        self._settings = voice
        self._client = client
        self._keys = keys
        self._keep_key = keep_key or key_store.keep
        self._fish_source = fish_source
        self._everyone = everyone
        self._folders = folders
        self._file = folders[-1] / VOICES if folders else None
        self._unsaved: dict[str, dict[str, Any]] = {}  # used when there is no folder
        self._checked: dict[str, dict[str, Any]] = {}
        self._found: dict[tuple[str, str], list[dict[str, Any]]] = {}
        self._gone: set[str] = set()  # voices Fish Audio does not have any more
        self._refused: set[tuple[str, str]] = set()  # person and voice that may not go together
        self._assigning = asyncio.Lock()
        self._profiles: tuple[list[int], dict[str, Profile]] | None = None

    # Looked up each time, because a key can be saved while the app runs.
    @property
    def _groq(self) -> str | None:
        return self._keys.get("GROQ_API_KEY")

    @property
    def _fish(self) -> str | None:
        return self._keys.get(key_store.FISH)

    async def pick_up(self, people: Sequence[Personality]) -> dict[str, Any]:
        """What the page needs to start a call. Finds the voice now, so the first words are fast."""
        voices: dict[str, str | None] = {}
        problem, lasting = "", False
        for person in people:
            try:
                voices[person.id] = (await self._voice(person))["id"]
            except CallError as exc:
                voices[person.id] = None
                problem, lasting = problem or str(exc), exc.lasting
                if not isinstance(exc, NoVoice):
                    break  # the others would only wait for the same answer
        return {
            "listening": bool(self._groq),
            "voices": {p.id: voices.get(p.id) for p in people},
            "problem": problem,
            "lasting": lasting,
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

    # ---- Everyone's voice ----

    async def _voice(self, person: Personality) -> dict[str, Any]:
        """Someone's voice: the one chosen for them, or the one the app gave them."""
        if not self._fish:
            raise Lasting("No Fish Audio key (FISH_API_KEY). Save one in Settings, under Voices")
        if exact := self._pinned(person):
            # A human-selected voice is authoritative. If it is unavailable or disallowed,
            # surface the failure; never replace it behind the user's back.
            voice = await self._exact(exact, person)
            if not _is_designed(voice):
                self._allowed(voice, person)
            return {"id": exact, "title": voice.get("title") or "Untitled voice", "auto": False}
        given = self._given(person)
        if not given:
            await self.assign(person.id)
            given = self._given(person)
        if not given:
            raise NoVoice(f"Fish Audio: no matching voice for {person.name}")
        return given

    def _given(self, person: Personality) -> dict[str, Any] | None:
        """The voice the app gave someone, if it is still theirs."""
        saved = self._saved()
        voice = saved.get(person.id, {})
        chosen = {v["id"] for v in saved.values() if not v.get("auto")}
        same = voice.get("for") == _words_for(person, self._registry())
        free = voice.get("id") not in chosen | self._gone
        return voice if voice.get("auto") and same and free else None

    def _registry(self) -> dict[str, Profile]:
        """The registry, read again only when one of its files has changed."""
        files = [folder / REGISTRY for folder in self._folders]
        times = [file.stat().st_mtime_ns if file.is_file() else 0 for file in files]
        if self._profiles is None or self._profiles[0] != times:
            self._profiles = (times, read_profiles(self._folders))
        return self._profiles[1]

    def _profile(self, person: Personality) -> Profile:
        return profile_of(person, self._registry())

    def _pinned(self, person: Personality) -> str | None:
        """The exact voice asked for, in the app or in a file, unless it turned out unusable."""
        for id in (self.chosen().get(person.id, {}).get("id"), self._profile(person).voice_id):
            if id:
                return id
        return None

    async def assign(self, only: str | None = None) -> None:
        """Gives everyone without a voice one of their own, and keeps it. Makes no speech.

        `only` is for one person who is needed now, as looking for everyone takes many searches.
        """
        if not self._fish:
            return
        async with self._assigning:
            people = self._everyone()
            registry = self._registry()
            saved = self._saved()
            pinned = {id: self._pinned(person) for id, person in people.items()}
            taken = {v["id"] for v in saved.values() if not v.get("auto")} | self._gone
            taken |= {id for id in pinned.values() if id}
            # Whoever was given a voice keeps it, unless it is gone, was chosen for someone else
            # since, or a different kind of voice is wanted for them now.
            kept, lost = set(), set()
            for id, voice in saved.items():
                if not voice.get("auto"):
                    continue
                wanted = _words_for(people[id], registry) if id in people else voice.get("for")
                bad = voice["id"] in taken | kept or voice.get("for") != wanted
                (lost if bad else kept).add(id if bad else voice["id"])
            has = {id for id, v in saved.items() if v.get("auto") and id not in lost}
            need = [
                (person, profile_of(person, registry))
                for id, person in people.items()
                if id not in has and not pinned[id] and only in (None, id)
            ]
            if not need:
                return
            await self._look_up([profile for _, profile in need])
            nobody = [n for profile in registry.values() for n in profile.avoid]
            nobody += [p.inspired_by for p in people.values() if " " in (p.inspired_by or "")]
            found = [voice for voices in self._found.values() for voice in voices]
            given = match(need, found, taken | kept, nobody)
            now = self._saved()  # may have changed while Fish Audio was answering
            for person, _ in need:
                mine = now.get(person.id, {})
                if mine and not mine.get("auto") and self._pinned(person):
                    continue
                voice = given.get(person.id)
                chosen = mine.get("chosen") or (mine if mine and not mine.get("auto") else None)
                if voice:
                    now[person.id] = {
                        "id": voice["_id"],
                        "title": voice.get("title") or "Untitled voice",
                        "auto": True,
                        "for": _words_for(person, registry),
                        **({"chosen": chosen} if chosen else {}),
                    }
                elif mine.get("auto"):
                    del now[person.id]
            self._save(now)

    async def prepare(self) -> None:
        """Gives out voices ahead of time, so the first call does not have to wait for it."""
        with contextlib.suppress(CallError):
            await self.assign()

    async def _look_up(self, profiles: Sequence[Profile]) -> None:
        """Finds the voices that could suit these people, a few searches at a time."""
        default = self._settings.language or "en"
        searches = dict.fromkeys(
            (words, p.language or default) for p in profiles for words in p.searches()
        )
        turns = asyncio.Semaphore(4)
        failed = False

        async def search(key: tuple[str, str]) -> None:
            nonlocal failed
            async with turns:
                if failed:
                    return
                for wait in WAITS:
                    try:
                        self._found[key] = await self._search(*key)
                        return
                    except CallError as exc:
                        if exc.lasting or wait is None:
                            failed = True
                            raise
                    await asyncio.sleep(wait)  # Fish Audio refuses too many at once

        new = [search(key) for key in searches if key not in self._found]
        for result in await asyncio.gather(*new, return_exceptions=True):
            if isinstance(result, BaseException):
                raise result

    async def report(self) -> dict[str, Any]:
        """Everyone's voice, what it should be like, and whether it has been heard."""
        rows, problem = [], ""
        for person in self._everyone().values():
            voice = None
            error = None
            if self._fish:
                try:
                    voice = await self._voice(person)
                except NoVoice:
                    pass
                except CallError as exc:
                    error = str(exc)
                    problem = problem or error
            wanted = self._profile(person)
            asked = self.chosen().get(person.id, {})
            saved = self._saved().get(person.id, {})
            rows.append(
                {
                    "id": person.id,
                    "name": person.name,
                    "voice": voice and {"id": voice["id"], "title": voice["title"]},
                    "error": error,
                    "chosen": bool(voice and not voice["auto"]),
                    "unavailable": asked.get("title") if voice and voice["auto"] else None,
                    "rights": RIGHTS.get(asked.get("rights"))
                    if voice and not voice["auto"]
                    else None,
                    "source": asked.get("source") if voice and not voice["auto"] else None,
                    "heard": bool(voice and saved.get("heard") == voice["id"]),
                    "about": wanted.about or " ".join(wanted.words),
                    "gender": wanted.gender,
                    "age": wanted.age,
                    "language": wanted.language or self._settings.language or "en",
                    "accent": wanted.accent,
                    "pitch": wanted.pitch,
                    "style": wanted.style,
                    "speed": wanted.speed if self._can_change_speed() else 1,
                }
            )
        return {
            "key": bool(self._fish),
            "model": self._settings.fish_model,
            "problem": problem,
            "people": rows,
        }

    def _can_change_speed(self) -> bool:
        return not self._settings.fish_model.endswith("-free")  # refused with any other speed

    # ---- What is saved ----

    def _saved(self) -> dict[str, dict[str, Any]]:
        """{personality id: {id, title}}, with `auto` for voices the app gave out itself."""
        if not self._file:
            return dict(self._unsaved)
        try:
            saved = json.loads(self._file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        entries = saved.items() if isinstance(saved, dict) else ()
        return {k: v for k, v in entries if isinstance(v, dict) and isinstance(v.get("id"), str)}

    def _save(self, voices: Mapping[str, Mapping[str, Any]]) -> None:
        self._unsaved = dict(voices)
        if self._file:
            write(self._file, json.dumps(voices, ensure_ascii=False, indent=2).encode())

    def chosen(self) -> dict[str, dict[str, Any]]:
        """The voices chosen in the app, also those Fish Audio cannot give at the moment."""
        found = {id: v.get("chosen") if v.get("auto") else v for id, v in self._saved().items()}
        return {id: v for id, v in found.items() if v}

    async def choose(self, person: Personality, wish: ChosenVoice) -> str:
        """Checks and saves a voice for someone. It stays until they are given another one."""
        voice = await self._pasted(person, wish)
        title = voice.get("title") or "Untitled voice"
        self._gone.discard(voice["_id"])
        self._refused.discard((person.id, voice["_id"]))
        entry = {"id": voice["_id"], "title": title}
        if not _is_designed(voice):
            entry |= {"rights": wish.rights, "source": wish.source.strip()}
        self._save({**self._saved(), person.id: entry})
        return title

    def about(self, id: str) -> dict[str, Any]:
        """What the contact page shows. `title` is the chosen voice and `given` the app's own."""
        saved = self._saved().get(id, {})
        return {
            "title": self.chosen().get(id, {}).get("title"),
            "given": saved.get("title") if saved.get("auto") else None,
        }

    async def test(self, person: Personality, wish: ChosenVoice) -> AsyncIterator[bytes]:
        """Someone's voice, or the pasted one before it is saved."""
        exact = (await self._pasted(person, wish))["_id"] if wish.voice.strip() else None
        return await self.speak(test_line(person), person, exact)

    async def _pasted(self, person: Personality, wish: ChosenVoice) -> dict[str, Any]:
        """The voice someone pasted, by its id or the address of its page, if it can be used."""
        if not self._fish:
            raise CallError("Save your Fish Audio key first, in Settings, under Voices")
        if wish.voice.strip() == self._fish:
            raise CallError("That is your API key. It goes in Settings, under Voices")
        match = VOICE_ID.search(wish.voice.lower())
        if not match:
            raise CallError("That is not a voice ID. It has 32 letters and numbers")
        voice = await self._exact(match[0], person)
        if not _is_designed(voice):
            await self._check_rights(voice, person, wish)
        return voice

    async def _check_rights(
        self, voice: Mapping[str, Any], person: Personality, wish: ChosenVoice
    ) -> None:
        """Lets a voice that isn't a designed one through only with a right to use it."""
        title = voice.get("title") or "That voice"
        # Identity matching is limited to names already known to this app. No Wikipedia
        # or other external identity service is contacted during voice selection.
        who = known_name(
            [title, voice.get("description") or "", *(voice.get("tags") or []), wish.source],
            self._known(),
        )

        # A non-designed voice is never accepted just because its ID is valid. The user must
        # explicitly attest to ownership, the speaker's permission, or a licence, and explain
        # the source. If metadata identifies a real person or character, ownership is not a
        # plausible claim: require permission or a licence specifically.
        if who and wish.rights not in {"permission", "licence"}:
            raise NeedsRights(
                _copy_of(title, who),
                True,
            )
        if not wish.rights:
            raise NeedsRights(
                f'"{title}" is not marked as a designed voice. Confirm why you may use it',
                is_thin(voice),
            )
        if len(wish.source.strip()) < 3:
            raise NeedsRights(
                f'Explain whose voice "{title}" is and where your ownership, permission or licence comes from',
                True,
            )

    def _allowed(self, voice: Mapping[str, Any], person: Personality) -> None:
        """Whether a voice that isn't a designed one was saved for this person with a reason."""
        title = voice.get("title") or "That voice"
        saved = self.chosen().get(person.id, {})
        if saved.get("id") != voice["_id"] or saved.get("rights") not in RIGHTS:
            raise NotDesigned(f'"{title}" has no saved ownership, permission or licence confirmation')
        if len((saved.get("source") or "").strip()) < 3:
            raise NotDesigned(f'Add the ownership, permission or licence source for "{title}"')
        who = known_name(
            [title, voice.get("description") or "", *(voice.get("tags") or [])], self._known()
        )
        if who and saved.get("rights") not in {"permission", "licence"}:
            raise NotDesigned(_copy_of(title, who))

    def actors(self) -> list[str]:
        """Real people who play the characters."""
        return [n for p in self._registry().values() for n in p.avoid]

    def _known(self) -> list[str]:
        """Real people, actors, characters and shows whose voices would be copies."""
        people = self._everyone().values()
        found = [n for p in self._registry().values() for n in p.avoid]
        found += [p.inspired_by for p in people if " " in (p.inspired_by or "")]
        return found + [p.character_from for p in people if p.character_from]

    def unchoose(self, id: str) -> None:
        self._save({k: v for k, v in self._saved().items() if k != id})

    async def _exact(self, id: str, person: Personality) -> dict[str, Any]:
        """One voice by its id, if it does not imitate the person."""
        if id not in self._checked:
            response = await self._get(f"/model/{quote(id, safe='')}")
            if response.status_code in (400, 404, 422):
                raise NotDesigned("Fish Audio has no voice with that ID")
            if response.status_code != 200:
                raise _problem("Fish Audio", response)
            self._checked[id] = {**response.json(), "_id": id}
        voice = self._checked[id]
        title = voice.get("title") or "That voice"
        # Fish Audio's designed voices are safe to match automatically. Other sources are
        # evaluated by _check_rights, where an explicit permission/licence can be recorded.
        if _is_designed(voice):
            if name := names(voice, person, self._profile(person).avoid):
                raise NotDesigned(_copy_of(title, name))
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
        if not self._keep_key(key_store.FISH, key):
            raise CallError("This computer could not store the key. Use the .env file instead")
        self._keys[key_store.FISH], self._fish_source = key, "app"
        return unchecked

    def took_key(self) -> None:
        """The key came with a setup file."""
        self._fish_source = "app"

    def remove_key(self) -> None:
        if self._fish_source != "app":
            raise CallError("Only a key saved here can be removed here")
        if not self._keep_key(key_store.FISH, None):
            raise CallError("The key could not be removed")
        self._keys.pop(key_store.FISH, None)

    def pace(self, person: Personality) -> dict[str, str]:
        """How fast they talk, 1 being usual. The page plays the sound at that speed."""
        return {"X-Pace": f"{self._profile(person).speed:g}"}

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

    async def _search(self, words: str, language: str) -> list[dict[str, Any]]:
        response = await self._get(
            "/model",
            {
                # Voices made from a written description, not from a recording of someone.
                "source": "voice_design",
                "title": words,
                "language": language,
                "page_size": 100,
            },
        )
        if response.status_code != 200:
            raise _problem("Fish Audio", response)
        return response.json().get("items") or []

    async def speak(
        self, text: str, person: Personality, voice_id: str | None = None
    ) -> AsyncIterator[bytes]:
        """Starts the speech and returns its audio (MP3) as it arrives.

        `voice_id` is for hearing a voice that is not theirs yet.
        """
        id = voice_id or (await self._voice(person))["id"]
        response = await self._say(text, person, id)
        if response.status_code in (400, 404, 422) and not voice_id and await self._is_gone(id):
            # They get another voice rather than falling silent.
            id = (await self._voice(person))["id"]
            response = await self._say(text, person, id)
        if response.status_code != 200:
            raise _problem("Fish Audio", response)
        mine = self._saved()
        if mine.get(person.id, {}).get("id") == id and mine[person.id].get("heard") != id:
            mine[person.id]["heard"] = id
            self._save(mine)

        async def audio() -> AsyncIterator[bytes]:
            try:
                async for piece in response.aiter_bytes():
                    yield piece
            finally:
                await response.aclose()

        return audio()

    async def _say(self, text: str, person: Personality, id: str) -> httpx.Response:
        wanted = self._profile(person)
        body: dict[str, Any] = {
            "text": f"{_direction(person, self._registry(), text)} {text}",
            "reference_id": id,
            "format": "mp3",
            "latency": "low",
        }
        if wanted.speed != 1 and self._can_change_speed():
            body["prosody"] = {"speed": wanted.speed}
        headers = {"Authorization": f"Bearer {self._fish}", "model": self._settings.fish_model}
        try:
            request = self._client.build_request(
                "POST", f"{FISH}/v1/tts", headers=headers, json=body
            )
            response = await self._client.send(request, stream=True)
        except httpx.HTTPError:
            raise CallError("Fish Audio: could not connect") from None
        if response.status_code != 200:
            await response.aclose()
        return response

    async def _is_gone(self, id: str) -> bool:
        """Whether Fish Audio lost a voice, and not just disliked the request."""
        response = await self._get(f"/model/{quote(id, safe='')}")
        if response.status_code not in (400, 404, 422):
            return False
        self._gone.add(id)
        self._checked.pop(id, None)
        return True


class SpeakRequest(BaseModel):
    text: Annotated[str, Field(min_length=1, max_length=2000)]
    personality: str
    id: str | None = None  # of the voice message this is for, which is then kept as a file


class ChosenVoice(BaseModel):
    voice: Annotated[str, Field(max_length=500)]
    # For a voice that isn't a designed one: why it may be used, and whose it is.
    rights: Literal["own", "permission", "licence"] | None = None
    source: Annotated[str, Field(max_length=300)] = ""


class NewKey(BaseModel):
    key: Annotated[str, Field(max_length=500)]


def call_routes(
    caller: Caller,
    people: Callable[[], Mapping[str, Personality]],
    files: VoiceFiles | None = None,
) -> APIRouter:
    api = APIRouter(prefix="/api")

    def failed(exc: CallError) -> JSONResponse:
        ask = {"ask_rights": True, "ask_source": exc.source} if isinstance(exc, NeedsRights) else {}
        return JSONResponse({"reason": str(exc), "lasting": exc.lasting, **ask}, status_code=502)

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

        async def whole() -> bytes:
            try:
                sound = b"".join([part async for part in await caller.speak(request.text, person)])
            except httpx.HTTPError:
                raise CallError("Fish Audio: the connection was lost") from None
            if not sound:
                raise CallError("Fish Audio: the voice came back empty")
            return sound

        try:
            if request.id and files:
                sound = await files.get(request.id, whole)
                return Response(sound, media_type="audio/mpeg", headers=caller.pace(person))
            audio = await caller.speak(request.text, person)
        except CallError as exc:
            return failed(exc)
        return StreamingResponse(audio, media_type="audio/mpeg", headers=caller.pace(person))

    # Changes use PUT or DELETE, which browsers do not let other websites send here.

    @api.get("/voices")
    async def report() -> dict:
        return await caller.report()

    @api.get("/voices/{id}")
    def their_voice(id: str) -> dict:
        return caller.about(id)

    @api.put("/voices/{id}")
    async def choose(id: str, chosen: ChosenVoice) -> Response:
        person = people().get(id)
        if person is None:
            raise HTTPException(404)
        try:
            return JSONResponse({"title": await caller.choose(person, chosen)})
        except CallError as exc:
            return failed(exc)

    @api.post("/voices/{id}/test")
    async def test(id: str, pasted: ChosenVoice) -> Response:
        person = people().get(id)
        if person is None:
            raise HTTPException(404)
        try:
            audio = await caller.test(person, pasted)
        except CallError as exc:
            return failed(exc)
        headers = {**caller.pace(person), "X-Said": quote(test_line(person))}
        return StreamingResponse(audio, media_type="audio/mpeg", headers=headers)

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
            {**caller.key_status(), **({"unchecked": unchecked} if unchecked else {})},
            background=BackgroundTask(caller.prepare),
        )

    @api.delete("/fish-key")
    def remove_key() -> Response:
        try:
            caller.remove_key()
        except CallError as exc:
            return failed(exc)
        return JSONResponse(caller.key_status())

    return api
