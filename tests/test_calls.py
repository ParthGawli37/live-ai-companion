"""The live call: listening, speaking and voices, against stand-in services."""

import json
import shutil
import subprocess
from pathlib import Path
from urllib.parse import unquote

import httpx
import pytest
from fastapi.testclient import TestClient

from companion.calls import VOICE_ID
from companion.config import Route, Settings, Voice, load
from companion.keys import gather
from companion.personalities import read_all
from companion.server import create_app
from companion.voices import AGES, read_profiles

ROOT = Path(__file__).parents[1]
KEYS = {"FISH_API_KEY": "fish", "GROQ_API_KEY": "groq", "A_KEY": "a"}
PERSON = 'name="Zed"\nsummary="s"\nthinking=["t"]\nspeech="sp"\n'
WAV = {"content-type": "audio/wav"}


def voice(id, title, tags=(), description=""):
    return {"_id": id, "title": title, "tags": list(tags), "description": description}


@pytest.fixture
def call(tmp_path):
    """Starts the app with stand-in services. Returns the page's client and the requests sent."""
    clients = []

    def start(handlers, person="", keys=KEYS, **voice_settings):
        (tmp_path / "zed.toml").write_text(PERSON + person, encoding="utf-8")
        sent = []

        def handle(request):
            if request.url.host == "en.wikipedia.org":
                name = unquote(request.url.path.rsplit("/", 1)[1]).replace("_", " ")
                about = handlers.get("wikipedia", {}).get(name)
                return httpx.Response(200, json=about) if about else httpx.Response(404)
            sent.append(request)
            return handlers[request.url.path](request)

        real = httpx.AsyncClient
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(
                "companion.server.httpx.AsyncClient",
                lambda **kw: real(transport=httpx.MockTransport(handle)),
            )
            route = Route("a", "A", "http://a.test/v1", "m", key_env="A_KEY")
            settings = Settings((route,), "shared", voice=Voice(**voice_settings))
            client = TestClient(
                create_app(settings, keys, (tmp_path,)), base_url="http://127.0.0.1"
            )
        clients.append(client)
        return client, sent

    yield start
    for client in clients:
        client.close()


def heard(*segments):
    body = {"segments": [{"text": t, "no_speech_prob": p} for t, p in segments]}
    return lambda request: httpx.Response(200, json=body)


LISTEN = "/openai/v1/audio/transcriptions"


def test_listening_returns_words_and_ignores_noise(call):
    page, sent = call({LISTEN: heard((" Hello there.", 0.01), (" Thank you.", 0.9))})
    reply = page.post("/api/listen", content=b"RIFF", headers=WAV)
    assert reply.json() == {"text": "Hello there."}
    assert sent[0].headers["authorization"] == "Bearer groq"
    assert b"whisper-large-v3-turbo" in sent[0].content


def test_a_recorded_message_is_sent_on_in_its_own_format(call):
    page, sent = call({LISTEN: heard(("hi", 0))})
    for kind, name in (("audio/webm;codecs=opus", b"turn.webm"), ("audio/mp4", b"turn.mp4")):
        reply = page.post("/api/listen", content=b"x", headers={"content-type": kind})
        assert reply.json() == {"text": "hi"}
        assert name in sent[-1].content


def test_listening_moves_to_the_second_model_when_the_first_is_used_up(call):
    def handler(request):
        if b"turbo" in request.content:
            return httpx.Response(429)
        return heard(("hi", 0))(request)

    page, sent = call({LISTEN: handler})
    assert page.post("/api/listen", content=b"RIFF", headers=WAV).json() == {"text": "hi"}
    assert len(sent) == 2


def test_listening_explains_what_is_wrong(call):
    page, _ = call({LISTEN: lambda r: httpx.Response(429)})
    reply = page.post("/api/listen", content=b"RIFF", headers=WAV)
    assert (reply.status_code, reply.json()["reason"]) == (502, "Groq: free limit reached")
    page, sent = call({}, keys={})
    assert page.get("/api/call?personality=zed").json()["listening"] is False
    assert "GROQ_API_KEY" in page.post("/api/listen", content=b"R", headers=WAV).json()["reason"]
    # Other websites can only send a few simple content types without asking first.
    assert page.post("/api/listen", content=b"R").status_code == 415
    assert sent == []


def library(*voices):
    return lambda request: httpx.Response(200, json={"items": list(voices)})


def mp3(request):
    return httpx.Response(200, content=b"mp3 bytes")


SAY = {"text": "Hello.", "personality": "zed"}


def test_speaking_uses_the_free_model_and_a_designed_voice_that_fits(call):
    page, sent = call(
        {
            "/model": library(
                voice("w", "Asha", ["indian", "female"]),
                voice("m", "Plain", ["male"]),
                voice("fit", "Ravi", ["Indian", "Male"]),
            ),
            "/v1/tts": mp3,
        },
        'voice="indian male"',
    )
    reply = page.post("/api/speak", json=SAY)
    assert reply.content == b"mp3 bytes"
    assert reply.headers["content-type"] == "audio/mpeg"
    page.post("/api/speak", json=SAY)
    lookups = [r for r in sent if r.url.path == "/model"]
    assert [r.url.params["title"] for r in lookups] == ["indian male", "indian", "male"]
    assert len(sent) == 5  # looked up once for both sentences
    # Only voices made from a written description, never a recording of someone.
    assert all(r.url.params["source"] == "voice_design" for r in lookups)
    assert sent[-1].headers["model"] == "s3-pro-free"
    assert sent[-1].headers["authorization"] == "Bearer fish"
    assert json.loads(sent[-1].content)["reference_id"] == "fit"


def test_picking_up_finds_the_voice_or_says_what_is_missing(call):
    page, sent = call({"/model": library(voice("m", "Ravi", ["male"]))}, 'voice="male"')
    status = page.get("/api/call", params={"personality": "zed"}).json()
    assert status == {
        "listening": True,
        "voices": {"zed": "m"},
        "problem": "",
        "lasting": False,
        "pause_ms": 700,
    }
    page, _ = call({}, 'voice="male"', keys={})
    status = page.get("/api/call", params={"personality": "zed"}).json()
    assert status["listening"] is False
    assert status["voices"] == {"zed": None}
    assert "FISH_API_KEY" in status["problem"]


def test_a_voice_named_after_the_person_is_never_used(call):
    page, sent = call(
        {
            "/model": library(
                voice("copy", "Musk style", ["american", "male"]),
                voice("fine", "Dan", ["male"]),
            ),
            "/v1/tts": mp3,
        },
        'inspired_by="Elon Musk"\nvoice="american male"',
    )
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[-1].content)["reference_id"] == "fine"


MINE = "0123456789abcdef0123456789abcdef"
COPY = "f" * 32


def one(title, source="voice_design", id=MINE):
    return lambda request: httpx.Response(200, json={**voice(id, title), "source": source})


def test_a_voice_in_the_file_is_used_only_if_it_is_a_designed_one(call):
    person = f'voice="male"\nvoice_id="{MINE}"'
    page, sent = call({f"/model/{MINE}": one("Deep"), "/v1/tts": mp3}, person)
    page.post("/api/speak", json=SAY)
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[-1].content)["reference_id"] == MINE
    assert len(sent) == 3  # checked once
    found = library(voice("auto", "Plain", ["male"]))
    page, sent = call(
        {f"/model/{MINE}": one("Deep", None), "/model": found, "/v1/tts": mp3}, person
    )
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[-1].content)["reference_id"] == "auto"


def test_a_voice_can_be_chosen_for_someone_and_taken_back(call):
    handlers = {
        f"/model/{MINE}": one("Deep"),
        "/model": library(voice("auto", "Plain", ["male"])),
        "/v1/tts": mp3,
    }
    page, sent = call(handlers, 'voice="male"')
    assert page.get("/api/voices/zed").json()["title"] is None
    # The address of the voice's page works as well as the bare id.
    link = {"voice": f" https://fish.audio/m/{MINE}/ "}
    assert page.put("/api/voices/zed", json=link).json() == {"title": "Deep"}
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[-1].content)["reference_id"] == MINE
    page, sent = call(handlers, 'voice="male"')  # after a restart
    assert page.get("/api/voices/zed").json()["title"] == "Deep"
    assert page.get("/api/call?personality=zed").json()["voices"] == {"zed": MINE}
    assert page.delete("/api/voices/zed").status_code == 204
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[-1].content)["reference_id"] == "auto"
    assert page.put("/api/voices/gone", json=link).status_code == 404


def test_a_voice_can_be_heard_before_it_is_saved(call):
    handlers = {
        f"/model/{MINE}": one("Deep"),
        f"/model/{COPY}": one("Someone", None),
        "/model": library(voice("auto", "Plain", ["male"])),
        "/v1/tts": mp3,
    }
    page, sent = call(handlers, 'voice="male"')
    heard = page.post("/api/voices/zed/test", json={"voice": MINE})
    assert heard.content == b"mp3 bytes"
    spoken = json.loads(sent[-1].content)
    assert (spoken["reference_id"], "Zed" in spoken["text"]) == (MINE, True)
    assert page.get("/api/voices/zed").json()["title"] is None
    page.post("/api/voices/zed/test", json={"voice": ""})  # the voice they have now
    assert json.loads(sent[-1].content)["reference_id"] == "auto"
    before = len([r for r in sent if r.url.path == "/v1/tts"])
    refused = page.post("/api/voices/zed/test", json={"voice": COPY})  # nothing said about it
    assert "not marked as a designed voice" in refused.json()["reason"]
    assert len([r for r in sent if r.url.path == "/v1/tts"]) == before


def test_the_test_line_is_in_their_own_words(call):
    example = '[[examples]]\nthem="q"\nyou="""\noh *no* 😭\nis it the talking?\nthird"""\n'
    page, sent = call(
        {"/model": library(voice("m", "M", ["male"])), "/v1/tts": mp3}, f'voice="male"\n{example}'
    )
    page.post("/api/voices/zed/test", json={"voice": ""})
    assert json.loads(sent[-1].content)["text"] == "Hey, it's Zed. oh no. is it the talking?"


@pytest.mark.parametrize(
    ("pasted", "answer", "reason"),
    [
        ("hello", None, "not a voice ID"),
        ("a" * 32, None, "your API key"),
        (MINE, lambda r: httpx.Response(404), "no voice with that ID"),
        (MINE, one("Someone", None), "is based on a real person"),
        (MINE, one("Elon style"), "points to Elon Musk"),
        (MINE, lambda r: httpx.Response(401), "key was refused"),
    ],
)
def test_a_voice_that_cannot_be_used_leaves_the_present_one(call, pasted, answer, reason):
    keys = {**KEYS, "FISH_API_KEY": "a" * 32}
    good = {f"/model/{COPY}": one("Good", id=COPY), f"/model/{MINE}": answer}
    page, _ = call(good, 'inspired_by="Elon Musk"\nvoice="male"', keys)
    assert page.put("/api/voices/zed", json={"voice": COPY}).status_code == 200
    refused = page.put("/api/voices/zed", json={"voice": pasted})
    assert refused.status_code == 502
    assert reason in refused.json()["reason"]
    assert page.get("/api/voices/zed").json()["title"] == "Good"


@pytest.fixture
def vault(monkeypatch):
    import keyring

    saved = {}
    monkeypatch.setattr(keyring, "get_password", lambda s, n: saved.get((s, n)))
    monkeypatch.setattr(keyring, "set_password", lambda s, n, v: saved.update({(s, n): v}))
    monkeypatch.setattr(keyring, "delete_password", lambda s, n: saved.pop((s, n)))
    return saved


def test_the_fish_key_can_be_saved_in_the_app_and_works_at_once(call, vault):
    page, sent = call(
        {"/model": library(voice("m", "M", ["male"])), "/v1/tts": mp3}, 'voice="male"', {}
    )
    assert page.get("/api/fish-key").json() == {"saved": False, "source": None}
    reply = page.put("/api/fish-key", json={"key": f" {MINE} "})
    assert reply.json() == {"saved": True, "source": "app"}
    assert MINE not in reply.text + page.get("/api/fish-key").text
    assert vault == {("talkverse", "FISH_API_KEY"): MINE}
    page.post("/api/speak", json=SAY)
    assert sent[-1].headers["authorization"] == f"Bearer {MINE}"
    assert gather(Settings((), "x"), {}, {"FISH_API_KEY": "env"}, lambda n: None)[0] == {
        "FISH_API_KEY": MINE
    }
    assert page.delete("/api/fish-key").json() == {"saved": False, "source": None}
    assert vault == {}


def test_a_refused_fish_key_is_not_saved(call, vault):
    page, _ = call({"/model": lambda r: httpx.Response(401)}, keys={"FISH_API_KEY": "old"})
    reply = page.put("/api/fish-key", json={"key": MINE})
    assert "key was refused" in reply.json()["reason"]
    assert vault == {}
    assert page.get("/api/fish-key").json()["saved"] is True
    assert page.put("/api/fish-key", json={"key": "two words"}).status_code == 502


@pytest.mark.parametrize("status", [402, 429, 500])
def test_a_fish_key_is_kept_when_fish_cannot_check_it_now(call, vault, status):
    page, _ = call({"/model": lambda r: httpx.Response(status)}, keys={})
    reply = page.put("/api/fish-key", json={"key": MINE}).json()
    assert reply["saved"] is True
    assert reply["unchecked"].startswith("Fish Audio: ")
    assert vault == {("talkverse", "FISH_API_KEY"): MINE}


def test_a_password_store_that_fails_is_reported(call, vault, monkeypatch):
    import keyring

    def broken(*_):
        raise OSError(1312, "CredWrite", "no session")  # not one of keyring's own errors

    page, _ = call({"/model": library()}, keys={})
    monkeypatch.setattr(keyring, "set_password", broken)
    reply = page.put("/api/fish-key", json={"key": MINE})
    assert "could not store the key" in reply.json()["reason"]
    # One that says it saved the key but didn't.
    monkeypatch.setattr(keyring, "set_password", lambda *_: None)
    assert page.put("/api/fish-key", json={"key": MINE}).status_code == 502
    assert page.get("/api/fish-key").json()["saved"] is False


def test_a_big_group_call_does_not_repeat_a_failed_search(call, tmp_path, monkeypatch):
    monkeypatch.setattr("companion.calls.WAITS", (None,))
    ids = [f"p{i}" for i in range(20)]
    for id in ids:
        (tmp_path / f"{id}.toml").write_text(PERSON + 'voice="male"')
    page, sent = call({"/model": lambda r: httpx.Response(429)})
    status = page.get("/api/call", params={"personality": ids}).json()
    assert set(status["voices"]) == set(ids) and not any(status["voices"].values())
    assert "free limit" in status["problem"]
    assert len(sent) == 1
    assert page.get("/api/call", params={"personality": [*ids, "zed"]}).status_code == 422


def test_a_group_call_gives_each_person_a_voice_of_their_own(call, tmp_path):
    (tmp_path / "ann.toml").write_text(PERSON.replace("Zed", "Ann") + 'voice="old male"')
    voices = library(voice("best", "Old Tom", ["male"]), voice("next", "Dan", ["male"]))
    page, sent = call({"/model": voices, "/v1/tts": mp3}, 'voice="old male"')
    group = {"personality": ["zed", "ann", "gone"]}
    status = page.get("/api/call", params=group).json()
    assert sorted(status["voices"].values()) == ["best", "next"]
    # They sound the same alone, in a voice message and in a test, whatever the page asks for.
    for id, theirs in status["voices"].items():
        alone = page.get("/api/call", params={"personality": id}).json()
        assert alone["voices"] == {id: theirs}
        page.post("/api/speak", json={"text": "hi", "personality": id, "voice_id": "other"})
        assert json.loads(sent[-1].content)["reference_id"] == theirs
        page.post(f"/api/voices/{id}/test", json={"voice": ""})
        assert json.loads(sent[-1].content)["reference_id"] == theirs


def spoken_by(page, sent, id="zed"):
    assert page.post("/api/speak", json={**SAY, "personality": id}).status_code == 200
    return json.loads(sent[-1].content)["reference_id"]


def test_everyone_keeps_their_voice_after_a_restart_and_when_others_join(call, tmp_path):
    handlers = {"/model": library(voice("a", "A", ["male", "old"]), voice("b", "B", ["male"]))}
    page, sent = call({**handlers, "/v1/tts": mp3}, 'voice="male"')
    first = spoken_by(page, sent)
    (tmp_path / "ann.toml").write_text(PERSON.replace("Zed", "Ann") + 'voice="old male"')
    page, sent = call({**handlers, "/v1/tts": mp3}, 'voice="male"')
    assert {spoken_by(page, sent, "ann"), first} == {"a", "b"}
    assert spoken_by(page, sent) == first
    # Another description of someone you added means another voice.
    page, sent = call(
        {"/model": library(voice("w", "W", ["female"])), "/v1/tts": mp3}, 'voice="female"'
    )
    assert spoken_by(page, sent) == "w"


def test_a_voice_chosen_for_one_is_no_longer_given_to_another(call, tmp_path):
    (tmp_path / "ann.toml").write_text(PERSON.replace("Zed", "Ann") + 'voice="male"')
    voices = library(
        voice(MINE, "One", ["male"]), voice("b", "B", ["male"]), voice("c", "C", ["male"])
    )
    page, sent = call(
        {"/model": voices, f"/model/{MINE}": one("One"), "/v1/tts": mp3}, 'voice="male"'
    )
    had = next(id for id in ("zed", "ann") if spoken_by(page, sent, id) == MINE)
    other = {"zed": "ann", "ann": "zed"}[had]
    page.put(f"/api/voices/{other}", json={"voice": MINE})
    assert spoken_by(page, sent, other) == MINE
    assert spoken_by(page, sent, had) in ("b", "c")


def test_someone_whose_voice_is_gone_gets_another(call):
    gone = {"on": False}

    def speech(request):
        lost = gone["on"] and json.loads(request.content)["reference_id"] == "a"
        return httpx.Response(400) if lost else mp3(request)

    handlers = {
        "/model": library(voice("a", "A", ["male", "old"]), voice("b", "B", ["male"])),
        "/model/a": lambda r: httpx.Response(404),
        "/v1/tts": speech,
    }
    page, sent = call(handlers, 'voice="old male"')
    assert spoken_by(page, sent) == "a"
    gone["on"] = True
    assert spoken_by(page, sent) == "b"


def test_a_chosen_voice_comes_back_when_it_is_available_again(call):
    speech = {"/v1/tts": mp3, "/model": library(voice("auto", "Plain", ["male"]))}
    page, sent = call({**speech, f"/model/{MINE}": one("Deep")}, 'voice="male"')
    page.put("/api/voices/zed", json={"voice": MINE})
    page, sent = call({**speech, f"/model/{MINE}": lambda r: httpx.Response(404)}, 'voice="male"')
    assert spoken_by(page, sent) == "auto"
    assert page.get("/api/voices/zed").json() == {"title": "Deep", "given": "Plain"}
    assert page.get("/api/voices").json()["people"][0]["unavailable"] == "Deep"
    page, sent = call({**speech, f"/model/{MINE}": one("Deep")}, 'voice="male"')
    assert spoken_by(page, sent) == MINE


def test_the_registry_decides_the_voice_and_the_way_of_speaking(call, tmp_path):
    (tmp_path / "_voices.toml").write_text(
        '[zed]\nabout="Sly"\ngender="male"\naccent="british"\nstyle="sly and slow"\nspeed=0.9\n'
        'avoid=["Jim Star"]\n'
    )
    found = library(
        voice("us", "Sam", ["male", "american"]),
        voice("actor", "Jim Star style", ["male", "british"]),
        {**voice("copy", "Tim", ["male", "british"]), "source": "normal"},
        voice("uk", "Tim", ["male", "british"]),
    )
    page, sent = call({"/model": found, "/v1/tts": mp3}, 'voice="american male"')
    assert spoken_by(page, sent) == "uk"
    said = json.loads(sent[-1].content)
    assert said["text"] == "[sly and slow] Hello."
    assert "prosody" not in said  # the free model refuses any other speed
    page, sent = call({"/model": found, "/v1/tts": mp3}, fish_model="s3-pro")
    spoken_by(page, sent)
    assert json.loads(sent[-1].content)["prosody"] == {"speed": 0.9}
    row = page.get("/api/voices").json()["people"][0]
    assert row["voice"] == {"id": "uk", "title": "Tim"}
    assert (row["about"], row["accent"], row["heard"], row["chosen"]) == (
        "Sly",
        "british",
        True,
        False,
    )


def test_someone_added_without_a_voice_gets_one(call):
    page, sent = call({"/model": library(voice("a", "A", ["male"])), "/v1/tts": mp3})
    assert spoken_by(page, sent) == "a"


def test_the_report_makes_no_speech_and_works_without_a_key(call):
    page, sent = call({"/model": library(voice("a", "A", ["male"]))}, 'voice="male"')
    report = page.get("/api/voices").json()
    assert report["people"][0]["voice"] == {"id": "a", "title": "A"}
    assert report["people"][0]["heard"] is False
    assert {r.url.path for r in sent} == {"/model"}
    page, _ = call({}, 'voice="male"', keys={})
    assert page.get("/api/voices").json()["key"] is False


OWN = {"voice": MINE, "rights": "own"}
LICENCE = {"voice": MINE, "rights": "licence", "source": "Bought from a voice shop"}


def usual(title="Calm Reader", description="A calm voice reading slow stories", tags=()):
    details = {**voice(MINE, title, tags, description), "source": "normal"}
    return {
        f"/model/{MINE}": lambda r: httpx.Response(200, json=details),
        "/model": library(voice("auto", "Plain", ["male"])),
        "/v1/tts": mp3,
    }


def test_a_voice_you_have_the_right_to_use_works_for_a_character(call):
    page, sent = call(usual(), 'voice="male"')
    for path, ask in ((page.put, "/api/voices/zed"), (page.post, "/api/voices/zed/test")):
        asked = path(ask, json={"voice": MINE}).json()
        assert (asked["ask_rights"], asked["ask_source"]) == (True, False)
        assert "Say why" in asked["reason"]
    assert page.put("/api/voices/zed", json={**LICENCE, "source": ""}).json()["ask_source"] is True
    assert page.put("/api/voices/zed", json=LICENCE).json() == {"title": "Calm Reader"}
    page, sent = call(usual(), 'voice="male"')  # after a restart
    assert spoken_by(page, sent) == MINE
    row = page.get("/api/voices").json()["people"][0]
    assert (row["rights"], row["source"]) == ("you have a licence", LICENCE["source"])
    # Someone based on a real person cannot keep it.
    page, sent = call(usual(), 'voice="male"\ninspired_by="Ann Real"')
    assert spoken_by(page, sent) == "auto"


def test_a_voice_that_says_too_little_needs_its_source(call):
    page, _ = call(usual(description=""), 'voice="male"')
    asked = page.put("/api/voices/zed", json=OWN).json()
    assert asked["ask_source"] is True and "Write whose it is" in asked["reason"]
    said = {**OWN, "source": "Me, recorded at home"}
    assert page.put("/api/voices/zed", json=said).status_code == 200


ACTOR = {"type": "standard", "description": "American actress (born 2002)"}
HERO = {"type": "standard", "description": "Fictional character from a manga"}


@pytest.mark.parametrize(
    ("details", "source", "wikipedia", "who"),
    [
        ({"title": "Sadie Sink"}, "", {"Sadie Sink": ACTOR}, "Sadie Sink"),
        ({"title": "sadie sink voice"}, "", {"Sadie Sink": ACTOR}, "sadie sink"),
        ({"title": "Reader", "tags": ["Goku"]}, "", {"Goku": HERO}, "Goku"),
        ({"description": "Sounds just like Sadie Sink on stage"}, "", {"Sadie Sink": ACTOR}, "Sad"),
        ({"tags": ["anime"]}, "", {}, "anime"),
        ({}, "Clips of Sadie Sink", {"Sadie Sink": ACTOR}, "Sadie Sink"),
        ({"title": "Jo Actor reads"}, "", {}, "Jo Actor"),
        ({"title": "From The Big Show"}, "", {}, "The Big Show"),
    ],
)
def test_a_copy_of_someone_known_is_refused_whatever_right_is_claimed(
    call, tmp_path, details, source, wikipedia, who
):
    (tmp_path / "_voices.toml").write_text('[ann]\navoid=["Jo Actor"]')
    (tmp_path / "ann.toml").write_text(
        PERSON.replace("Zed", "Ann") + 'inspired_by="Ann"\ncharacter_from="The Big Show"'
    )
    page, _ = call({**usual(**details), "wikipedia": wikipedia}, 'voice="male"')
    wish = {**LICENCE, "source": source or LICENCE["source"]}
    for reply in (
        page.put("/api/voices/zed", json=wish),
        page.post("/api/voices/zed/test", json=wish),
    ):
        assert reply.status_code == 502
        assert (
            f"points to {who}" in reply.json()["reason"]
            or f'"{who}"' in reply.json()["reason"]
            or who == "Sad"
        )
        assert "also not with a permission" in reply.json()["reason"]
        assert "ask_rights" not in reply.json()


@pytest.mark.parametrize(
    ("handlers", "keys", "reason"),
    [
        ({}, {}, "FISH_API_KEY"),
        ({"/model": library()}, KEYS, "no matching voice"),
        ({"/model": lambda r: httpx.Response(401)}, KEYS, "key was refused"),
        (
            {
                "/model": library(voice("m", "M", ["male"])),
                "/v1/tts": lambda r: httpx.Response(402),
            },
            KEYS,
            "credit",
        ),
    ],
)
def test_speaking_explains_why_it_cannot(call, handlers, keys, reason):
    page, _ = call(handlers, 'voice="male"', keys)
    reply = page.post("/api/speak", json=SAY)
    assert reply.status_code == 502
    assert reason in reply.json()["reason"]


def test_a_call_asks_for_spoken_replies(call):
    done = 'data: {"choices": [{"delta": {"content": "hey"}}]}\n\ndata: [DONE]\n\n'
    page, sent = call({"/v1/chat/completions": lambda r: httpx.Response(200, text=done)})
    body = {"messages": [{"role": "user", "content": "hi"}], "personality": "zed"}
    page.post("/api/chat", json=body)
    page.post("/api/chat", json={**body, "call": True})
    typed, spoken = (json.loads(r.content)["messages"][0]["content"] for r in sent)
    assert "voice call" in spoken
    assert "voice call" not in typed


def test_the_personality_starts_the_call(call, tmp_path):
    (tmp_path / "ann.toml").write_text(PERSON.replace("Zed", "Ann"))
    done = 'data: {"choices": [{"delta": {"content": "hey"}}]}\n\ndata: [DONE]\n\n'
    page, sent = call({"/v1/chat/completions": lambda r: httpx.Response(200, text=done)})
    body = {"messages": [], "call": True, "nudge": "call", "bonds": {"zed": {"level": 2}}}
    for who in ({"personality": "zed"}, {"group": ["zed", "ann"]}):
        before = len(sent)
        assert page.post("/api/chat", json={**body, **who}).status_code == 200
        told = json.loads(sent[before].content)["messages"][-1]["content"]
        assert "call has just connected" in told and "speak first" in told
        assert "score" not in told  # they have not said anything yet


def test_personalities_send_voice_messages_only_when_the_page_allows_it(call):
    done = 'data: {"choices": [{"delta": {"content": "hey"}}]}\n\ndata: [DONE]\n\n'
    page, sent = call({"/v1/chat/completions": lambda r: httpx.Response(200, text=done)})
    body = {"messages": [{"role": "user", "content": "hi"}], "personality": "zed"}
    for extra in ({}, {"voice": True}, {"voice": True, "call": True}):
        page.post("/api/chat", json={**body, **extra})
    prompts = [json.loads(r.content)["messages"][0]["content"] for r in sent]
    assert ["[voice]" in p for p in prompts] == [False, True, False]


def test_fish_and_groq_keys_are_found_without_a_route():
    keys, sources = gather(Settings((), "x"), {"FISH_API_KEY": "f"}, {}, {"groq": "g"}.get)
    assert keys == {"FISH_API_KEY": "f", "GROQ_API_KEY": "g"}
    assert sources == {"Fish Audio": ".env", "Groq": "Sentinel"}


def test_shipped_settings_are_free_and_every_personality_has_a_voice():
    assert load(ROOT / "config.toml").voice.fish_model.endswith("-free")
    assert "FISH_API_KEY=" in (ROOT / ".env.example").read_text(encoding="utf-8")
    people, _ = read_all([ROOT / "personalities"])
    for p in people.values():
        assert p.voice and p.voice.split()[-1] in ("male", "female"), p.id
    registry = read_profiles([ROOT / "personalities"])
    assert set(registry) == set(people)
    for id, wanted in registry.items():
        assert wanted.about and wanted.style and wanted.accent and wanted.language, id
        assert wanted.gender == people[id].voice.split()[-1], id  # levels go by the file
        assert wanted.age in AGES and wanted.pitch in ("low", "medium", "high"), id
        assert 0.5 <= wanted.speed <= 2 and len(wanted.style) < 60, id
        assert not wanted.voice_id or VOICE_ID.fullmatch(wanted.voice_id), id
    assert len({w.style for w in registry.values()}) == len(registry)


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
@pytest.mark.parametrize("name", ["bonds", "call", "files", "manners", "voice", "voices"])
def test_page_logic(name):
    done = subprocess.run(
        ["node", "--test", ROOT / "tests" / f"{name}.test.mjs"], capture_output=True, text=True
    )
    assert done.returncode == 0, done.stdout


def test_the_page_is_told_how_fast_each_person_talks(call):
    page, _ = call({"/model": library(voice("a", "Asha", ["female"])), "/v1/tts": mp3})
    assert page.post("/api/speak", json=SAY).headers["x-pace"] == "1"
    tried = page.post("/api/voices/zed/test", json={"voice": ""})
    assert tried.headers["x-said"].startswith("Hey%2C%20it%27s%20")


@pytest.mark.parametrize(
    ("status", "lasting"), [(429, False), (500, False), (401, True), (402, True)]
)
def test_the_page_is_told_whether_to_try_a_voice_again(call, status, lasting):
    voices = library(voice("a", "Asha", ["female"]))
    page, _ = call({"/model": voices, "/v1/tts": lambda r: httpx.Response(status)})
    reply = page.post("/api/speak", json=SAY)
    assert (reply.status_code, reply.json()["lasting"]) == (502, lasting)


def test_a_line_is_said_with_an_accent_and_its_own_feeling(call):
    voices = library(voice("a", "Asha", ["indian", "female"]))
    page, sent = call({"/model": voices, "/v1/tts": mp3}, 'voice="indian female"')

    def said(text):
        page.post("/api/speak", json={"text": text, "personality": "zed"})
        return json.loads(sent[-1].content)["text"]

    natural = "natural and unscripted, like talking to a friend"
    assert said("[angry] No!") == f"[indian accent, {natural}] [angry] No!"
    usual = said("[laughs] Sure.")
    assert usual.endswith(f"{natural}] [laughs] Sure.") and "indian accent" in usual
    assert len(usual) < 180  # a long direction gets acted out or read


def test_a_voice_message_is_only_made_once(call):
    voices = library(voice("a", "Asha", ["female"]))
    page, sent = call({"/model": voices, "/v1/tts": mp3})
    mine = {**SAY, "id": "12345678-1234-1234-1234-123456789abc"}
    assert [page.post("/api/speak", json=mine).content for _ in range(3)] == [b"mp3 bytes"] * 3
    assert [r.url.path for r in sent].count("/v1/tts") == 1
    assert page.get(f"/api/voice-files/{mine['id']}").content == b"mp3 bytes"
