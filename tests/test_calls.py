"""The live call: listening, speaking and voices, against stand-in services."""

import json
import shutil
import subprocess
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from companion.config import Route, Settings, Voice, load
from companion.keys import gather
from companion.personalities import read_all
from companion.server import create_app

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
    assert status == {"listening": True, "voices": {"zed": "m"}, "problem": "", "pause_ms": 700}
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
    assert page.get("/api/voices/zed").json() == {"title": None}
    # The address of the voice's page works as well as the bare id.
    link = {"voice": f" https://fish.audio/m/{MINE}/ "}
    assert page.put("/api/voices/zed", json=link).json() == {"title": "Deep"}
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[-1].content)["reference_id"] == MINE
    page, sent = call(handlers, 'voice="male"')  # after a restart
    assert page.get("/api/voices/zed").json() == {"title": "Deep"}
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
    assert page.get("/api/voices/zed").json() == {"title": None}
    page.post("/api/voices/zed/test", json={"voice": ""})  # the voice they have now
    assert json.loads(sent[-1].content)["reference_id"] == "auto"
    before = len([r for r in sent if r.url.path == "/v1/tts"])
    refused = page.post("/api/voices/zed/test", json={"voice": COPY})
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
        (MINE, one("Someone", None), "not marked as a designed voice"),
        (MINE, one("Elon style"), "mentions Elon Musk"),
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
    assert page.get("/api/voices/zed").json() == {"title": "Good"}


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


def test_a_big_group_call_does_not_repeat_a_failed_search(call, tmp_path):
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
    assert status["voices"] == {"zed": "best", "ann": "next"}
    page.post("/api/speak", json={"text": "hi", "personality": "ann", "voice_id": "next"})
    assert json.loads(sent[-1].content)["reference_id"] == "next"
    # Called alone, each keeps the voice that suits them best.
    assert page.get("/api/call", params={"personality": "ann"}).json()["voices"] == {"ann": "best"}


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


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
@pytest.mark.parametrize("name", ["bonds", "call", "voice"])
def test_page_logic(name):
    done = subprocess.run(
        ["node", "--test", ROOT / "tests" / f"{name}.test.mjs"], capture_output=True, text=True
    )
    assert done.returncode == 0, done.stdout
