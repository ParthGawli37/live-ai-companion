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


def test_a_pinned_voice_skips_the_search(call):
    page, sent = call({"/v1/tts": mp3}, 'voice_id="mine"')
    page.post("/api/speak", json=SAY)
    assert json.loads(sent[0].content)["reference_id"] == "mine"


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
