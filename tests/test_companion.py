"""Runs the real app and router against stand-in APIs, so no keys or network are needed."""

import asyncio
import base64
import json
import re
import subprocess
import sys
import sysconfig
import time
import tomllib
from pathlib import Path
from random import Random

import httpx
import pytest
from fastapi.testclient import TestClient

from companion import NAME, ollama
from companion.config import ConfigError, Route, Settings, find_places, load
from companion.groups import choose_speakers
from companion.keys import from_sentinel, gather
from companion.launcher import COMMANDS, install, update_commands
from companion.library import STAYS, Choice, Library, NewSaved
from companion.personalities import (
    card_pictures,
    conversation,
    group_prompt,
    pictures,
    read_all,
)
from companion.router import Router, recent
from companion.server import create_app
from companion.status import read_posts, status_messages

ROOT = Path(__file__).parents[1]
HI = [{"role": "user", "content": "hi"}]
ENV = {"A_KEY": "a", "B_KEY": "b"}


def route(id, **kw):
    kw.setdefault("key_env", None if kw.get("local") else f"{id.upper()}_KEY")
    return Route(id=id, label=id.upper(), base_url=f"http://{id}.test/v1", model="m", **kw)


def sse(*texts, done=True):
    lines = [f"data: {json.dumps({'choices': [{'delta': {'content': t}}]})}\n\n" for t in texts]
    return "".join(lines) + ("data: [DONE]\n\n" if done else "")


def ok(*texts):
    return lambda request: httpx.Response(200, text=sse(*texts))


def status(code, **headers):
    return lambda request: httpx.Response(code, headers=headers)


class Harness:
    def __init__(self, routes, handlers, env=ENV, **settings):
        self.now = 0.0
        self.calls = []
        self.bodies = []

        async def handle(request):
            id = request.url.host.split(".")[0]
            self.calls.append(id)
            self.bodies.append(json.loads(request.content))
            result = handlers[id](request)
            return await result if asyncio.iscoroutine(result) else result

        self.handlers = handlers
        client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        self.router = Router(
            Settings(tuple(routes), "be kind", **settings), client, env, lambda: self.now
        )

    def ask(self, messages=HI, choice=None):
        async def run():
            return [e async for e in self.router.reply(messages, choice)]

        return asyncio.run(run())


def said(events):
    return "".join(e["text"] for e in events if e["type"] == "token")


def test_streams_from_the_first_route():
    h = Harness([route("a"), route("b")], {"a": ok("Hel", "lo"), "b": ok("no")})
    events = h.ask()
    assert [e["type"] for e in events] == ["start", "token", "token", "done"]
    assert said(events) == "Hello"
    assert h.calls == ["a"]
    assert h.bodies[0]["messages"][0] == {"role": "system", "content": "be kind"}


@pytest.mark.parametrize(
    ("handler", "reason"),
    [
        (status(429), "free limit reached"),
        (status(401), "key was refused"),
        (status(503), "service is having trouble"),
        (status(400), "request was rejected (400)"),
        (
            lambda r: httpx.Response(400, json=[{"error": {"message": "API key not valid. Pass"}}]),
            "key was refused",
        ),
        (
            lambda r: httpx.Response(
                403, json={"error": {"message": "Access denied for gsk_abcdefghijklmnop12. Check"}}
            ),
            "access was refused (403: Access denied for … Check)",
        ),
        (ok(), "sent an empty reply"),
        (
            lambda r: httpx.Response(200, text="data: nope\n\n"),
            "sent a reply that could not be read",
        ),
        (
            lambda r: httpx.Response(200, text='data: {"error": {"code": 502}}\n\n'),
            "service is having trouble",
        ),
    ],
)
def test_switches_when_a_route_fails(handler, reason):
    h = Harness([route("a"), route("b")], {"a": handler, "b": ok("B here")})
    events = h.ask()
    assert events[0] == {"type": "switch", "route": "a", "label": "A", "reason": reason}
    assert said(events) == "B here"


def test_switches_when_a_route_is_slow():
    async def slow(request):
        await asyncio.sleep(5)

    h = Harness([route("a", first_token_timeout=0.05), route("b")], {"a": slow, "b": ok("quick")})
    events = h.ask()
    assert events[0]["reason"] == "too slow to start"
    assert said(events) == "quick"


def test_failed_route_rests_for_retry_after_then_returns():
    h = Harness(
        [route("a"), route("b")], {"a": status(429, **{"retry-after": "120"}), "b": ok("b")}
    )
    h.ask()
    h.handlers["a"] = ok("a")
    h.now = 119
    assert said(h.ask()) == "b"
    h.now = 121
    assert said(h.ask()) == "a"
    assert h.calls == ["a", "b", "b", "a"]


def test_does_not_switch_models_mid_sentence():
    class Broken(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield sse("Half a", done=False).encode()
            raise httpx.ReadError("gone")

    h = Harness(
        [route("a"), route("b")],
        {"a": lambda r: httpx.Response(200, stream=Broken()), "b": ok("b")},
    )
    events = h.ask()
    assert said(events) == "Half a"
    assert events[-1]["type"] == "error"
    assert h.calls == ["a"]
    assert said(h.ask()) == "b"


def test_missing_key_is_skipped_and_never_called():
    h = Harness([route("a"), route("b")], {"b": ok("b")}, env={"B_KEY": "b", "A_KEY": " "})
    assert said(h.ask()) == "b"
    assert h.calls == ["b"]


def test_chosen_route_goes_first_with_the_rest_as_backup():
    h = Harness([route("a"), route("b")], {"a": ok("a"), "b": ok("b")})
    assert said(h.ask(choice="b")) == "b"
    h.handlers["b"] = status(500)
    assert said(h.ask(choice="b")) == "a"


def test_choosing_local_never_reaches_a_cloud_route():
    def refuse(request):
        raise httpx.ConnectError("refused")

    h = Harness([route("a"), route("home", local=True)], {"a": ok("cloud"), "home": refuse})
    events = h.ask(choice="home")
    assert h.calls == ["home"]
    assert events[-1]["type"] == "error"
    assert "Ollama is not running" in events[-1]["message"]


def test_no_keys_says_what_to_do():
    events = Harness([route("a")], {}, env={}).ask()
    assert [e["type"] for e in events] == ["error"]
    assert ".env" in events[0]["message"]


def test_recent_keeps_newest_and_starts_with_the_person():
    chat = [
        {"role": "user", "content": "x" * 50},
        {"role": "assistant", "content": "y" * 10},
        {"role": "user", "content": "z" * 10},
    ]
    assert recent(chat, 1000) == chat
    assert recent(chat, 25) == chat[2:]
    assert recent(chat, 1) == chat[2:]


def test_shipped_config_loads_and_ends_with_the_local_model():
    settings = load(ROOT / "config.toml")
    assert settings.routes[-1].local
    example = (ROOT / ".env.example").read_text(encoding="utf-8")
    for r in settings.routes:
        assert r.key_env is None or f"{r.key_env}=" in example


def test_config_mistakes_are_explained(tmp_path):
    bad = tmp_path / "config.toml"
    bad.write_text('[chat]\nsystem_prompt="x"\n[[routes]]\nid="a"\nlable="A"\n', encoding="utf-8")
    with pytest.raises(ConfigError, match="lable"):
        load(bad)


def test_server_page_routes_and_host_check():
    app = create_app(Settings((route("a"),), "x"), {})
    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert "<title>" in client.get("/").text
        assert client.get("/app.js").headers["cache-control"] == "no-cache"
        listed = client.get("/api/routes").json()
        assert listed[0]["configured"] is False
        reply = client.post("/api/chat", json={"messages": HI})
        assert json.loads(reply.text)["type"] == "error"
        assert client.post("/api/chat", json={"messages": []}).status_code == 422
        assert client.get("/", headers={"host": "evil.example"}).status_code == 400


def test_keys_come_from_dotenv_then_sentinel_then_environment():
    settings = Settings((route("a", sentinel_key="nim"), route("b", sentinel_key="b")), "x")
    environ = {"A_KEY": "env-a", "B_KEY": "env-b"}
    saved = {"nim": "saved-a"}
    keys, sources = gather(settings, {"A_KEY": "", "B_KEY": None}, environ, saved.get)
    assert keys == {"A_KEY": "saved-a", "B_KEY": "env-b"}
    assert sources == {"A": "Sentinel", "B": "environment variable"}
    keys, sources = gather(settings, {"A_KEY": "mine"}, environ, saved.get)
    assert keys["A_KEY"] == "mine"
    assert sources["A"] == ".env"


def test_reads_the_entry_sentinel_writes(monkeypatch):
    import keyring
    from keyring.errors import NoKeyringError

    store = {("sentinel", "nim"): "saved"}
    monkeypatch.setattr(keyring, "get_password", lambda service, name: store.get((service, name)))
    assert from_sentinel("nim") == "saved"
    assert from_sentinel("groq") is None

    def missing(service, name):
        raise NoKeyringError

    monkeypatch.setattr(keyring, "get_password", missing)
    assert from_sentinel("nim") is None


def test_shipped_config_uses_sentinels_names():
    names = {r.key_env: r.sentinel_key for r in load(ROOT / "config.toml").routes if r.key_env}
    assert names["NVIDIA_API_KEY"] == "nim"
    assert names["GROQ_API_KEY"] == "groq"
    assert names["OPENROUTER_API_KEY"] == "openrouter"


def test_settings_location_ignores_the_current_folder(tmp_path, monkeypatch):
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (elsewhere / "config.toml").write_text("not ours")
    monkeypatch.chdir(elsewhere)
    home = tmp_path / "home"

    here = find_places(ROOT / "src" / "companion", home)
    assert here.config == ROOT / "config.toml"
    assert here.env == ROOT / ".env"
    assert here.personalities[-1] == home / ".companion" / "personalities"

    installed = tmp_path / "site-packages" / "companion"
    own = home / ".companion"
    places = find_places(installed, home)
    assert places.config == installed / "default_config.toml"
    assert places.personalities == (installed / "personalities", own / "personalities")
    own.mkdir(parents=True)
    (own / "config.toml").touch()
    assert find_places(installed, home).config == own / "config.toml"


GOOD = 'name="{n}"\nsummary="s"\nthinking=["t"]\nspeech="sp"\n'


def test_shipped_personalities_are_all_readable_and_honest():
    people, problems = read_all([ROOT / "personalities"])
    assert problems == []
    assert load(ROOT / "config.toml").personality in people
    inspired = [p for p in people.values() if p.inspired_by]
    assert len(inspired) >= 4
    for p in inspired:
        prompt = p.prompt("rules")
        if p.character_from:
            assert f"{p.inspired_by}, a fictional character from {p.character_from}" in prompt
        else:
            assert f"you are an AI, not {p.inspired_by}" in prompt


def test_template_is_hidden_but_valid_once_copied(tmp_path):
    template = ROOT / "personalities" / "_template.toml"
    assert "_template" not in read_all([ROOT / "personalities"])[0]
    text = template.read_text(encoding="utf-8")
    (tmp_path / "plain.toml").write_text(text, encoding="utf-8")
    # Every optional setting it describes must work when its # is removed.
    options = ("inspired_by", "character_from", "accent", "texting", "voice", "temperature")
    options += ("[[ex", "them", "you", "How they would", "Each line is sent")
    full = "\n".join(
        line[2:] if line[2:].startswith(options) else line for line in text.splitlines()
    )
    (tmp_path / "full.toml").write_text(full, encoding="utf-8")
    people, problems = read_all([tmp_path])
    assert problems == []
    assert people["full"].character_from == "Title"
    assert len(people["full"].examples) == 1


def test_prompt_carries_thinking_speech_and_accent(tmp_path):
    text = GOOD.format(n="Zed") + 'accent="Scottish"\n[[examples]]\nthem="hi"\nyou="aye"\n'
    (tmp_path / "zed.toml").write_text(text, encoding="utf-8")
    prompt = read_all([tmp_path])[0]["zed"].prompt("SHARED")
    for part in ("Zed", "SHARED", "- t", "sp", "Scottish", "You:\naye"):
        assert part in prompt
    assert "inspired by" not in prompt


def test_broken_personality_is_reported_and_own_files_replace_shipped(tmp_path):
    shipped, own = tmp_path / "a", tmp_path / "b"
    shipped.mkdir()
    own.mkdir()
    (shipped / "x.toml").write_text(GOOD.format(n="Old"))
    (own / "x.toml").write_text(GOOD.format(n="New"))
    (own / "typo.toml").write_text(GOOD.format(n="T") + 'acent="x"')
    (own / "string.toml").write_text(GOOD.format(n="T").replace('["t"]', '"t"'))
    (own / "empty.toml").write_text("")
    people, problems = read_all([shipped, own, tmp_path / "missing"])
    assert {id: p.name for id, p in people.items()} == {"x": "New"}
    assert len(problems) == 3
    assert any("typo.toml" in p and "acent" in p for p in problems)


def test_every_shipped_photo_belongs_to_someone_and_has_a_credit():
    folder = ROOT / "personalities"
    found = pictures([folder])
    assert found and set(found) <= set(read_all([folder])[0])
    for picture in found.values():
        if picture.path.suffix != ".svg":
            assert {"title", "author", "license", "link"} <= set(picture.credit)


def test_own_picture_replaces_a_shipped_one_and_its_credit(tmp_path):
    shipped, own = tmp_path / "a", tmp_path / "b"
    shipped.mkdir()
    own.mkdir()
    (shipped / "zed.toml").write_text(GOOD.format(n="Zed"))
    (shipped / "zed.jpg").write_bytes(b"shipped")
    (shipped / "_pictures.toml").write_text("[zed]\ntitle='T'")
    (shipped / "plain.toml").write_text(GOOD.format(n="Plain"))
    app = create_app(Settings((route("a"),), "shared"), ENV, (shipped, own))
    with TestClient(app, base_url="http://127.0.0.1") as client:

        def people():
            return {p["id"]: p for p in client.get("/api/personalities").json()["personalities"]}

        before = people()
        assert before["plain"]["picture"] is None
        assert before["zed"]["picture_credit"] == {"title": "T"}
        assert client.get(before["zed"]["picture"]).content == b"shipped"
        (own / "zed.PNG").write_bytes(b"own")
        after = people()
        assert after["zed"]["picture_credit"] is None
        assert after["zed"]["picture"] != before["zed"]["picture"]
        reply = client.get(after["zed"]["picture"])
        assert reply.content == b"own"
        assert reply.headers["content-type"] == "image/png"
        assert client.get("/api/pictures/plain").status_code == 404
        assert client.get("/api/pictures/..%2Fzed").status_code == 404


JPEG = b"\xff\xd8\xff" + b"x" * 20


@pytest.fixture
def cast(tmp_path):
    """A client for an app with two built-in people, and the person's own folder."""
    shipped, own = tmp_path / "shipped", tmp_path / "home" / "own"
    shipped.mkdir()
    (shipped / "zed.toml").write_text(GOOD.format(n="Zed"))
    (shipped / "amy.toml").write_text(GOOD.format(n="Amy"))
    app = create_app(Settings((route("a"),), "shared"), ENV, (shipped, own))
    with TestClient(app, base_url="http://127.0.0.1") as client:
        yield client, own


def names(client, which="personalities"):
    return sorted(p["name"] for p in client.get("/api/personalities").json()[which])


def listed(client, id="zed"):
    found = client.get("/api/personalities").json()
    return {p["id"]: p for p in found["personalities"] + found["deleted"]}[id]


def save_picture(client, mark=b"1", id="zed", **more):
    whole, face = (base64.b64encode(JPEG + mark + kind).decode() for kind in (b"whole", b"face"))
    reply = client.post(f"/api/library/{id}", json={"picture": whole, "face": face, **more})
    assert reply.status_code == 201
    return reply.json()["id"]


def test_saved_pictures_show_on_the_profile_and_the_first_one_can_come_back(cast):
    client, own = cast
    before = listed(client)
    first = save_picture(client, note="  at the beach ")
    now = listed(client)
    assert now["own_picture"] and not now["own"] and now["drawn"] == before["drawn"]
    assert client.get(now["picture"]).content == JPEG + b"1face"
    [saved] = now["library"]["pictures"]
    assert (saved["note"], saved["use"], now["library"]["shown"]) == ("at the beach", "both", first)
    assert client.get(saved["whole"]).content == JPEG + b"1whole"

    second = save_picture(client, b"2", use="profile", show=True)
    assert listed(client)["library"]["shown"] == second
    # Taking a picture off the profile puts another one there, and then the original.
    assert client.put(f"/api/library/zed/{second}", json={"use": "status"}).status_code == 204
    assert listed(client)["library"]["shown"] == first
    assert client.put("/api/library/zed", json={"shown": second}).status_code == 409
    assert client.delete(f"/api/library/zed/{first}").status_code == 204
    assert listed(client)["picture"] is None
    assert client.get(saved["whole"]).status_code == 404

    third = save_picture(client, b"3")
    assert client.delete("/api/personalities/zed/picture").status_code == 204
    library = listed(client)["library"]
    assert (library["shown"], library["switch"], len(library["pictures"])) == ("", False, 2)
    assert third in {p["id"] for p in library["pictures"]}


def test_profile_pictures_take_turns_until_that_is_turned_off(tmp_path):
    library = Library(tmp_path, lambda: ["zed"])
    face = base64.b64encode(JPEG).decode()
    ids = [library.add("zed", NewSaved(picture=face, face=face))["id"] for _ in range(3)]
    library.add("zed", NewSaved(picture=face, face=face, use="status"))
    start = time.time()
    assert library.turn(start) == []  # the first one has only just gone up
    seen, now = set(), start
    for _ in range(40):
        old, now = library.shelf("zed").shown, now + STAYS[1]
        assert library.turn(now) == ["zed"]
        assert library.shelf("zed").shown != old
        seen.add(library.shelf("zed").shown)
    assert seen == set(ids)
    library.choose("zed", Choice(shown=ids[0], switch=False))
    assert library.turn(now * 2) == [] and library.shelf("zed").shown == ids[0]


def test_saved_pictures_outlive_a_damaged_list_and_only_go_with_the_person(cast):
    client, own = cast
    library = own.parent / "pictures"
    id = client.post("/api/personalities", json={"name": "Bo", "speech": "x"}).json()["id"]
    save_picture(client, id=id)
    (library / id / "library.json").write_text("{ not json")
    assert len(listed(client, id)["library"]["pictures"]) == 1
    client.delete(f"/api/personalities/{id}")
    assert len(listed(client, id)["library"]["pictures"]) == 1
    client.delete(f"/api/personalities/{id}/forever")
    assert not (library / id).exists()


def test_pictures_of_unknown_people_and_bad_files_are_refused(cast):
    client, own = cast
    good, bad = base64.b64encode(JPEG).decode(), "bm90IGEgcGljdHVyZQ=="
    assert client.post("/api/library/no", json={"picture": good, "face": good}).status_code == 404
    assert client.post("/api/library/zed", json={"picture": bad, "face": good}).status_code == 422
    assert not client.post("/api/library/..%2Fown", json={"picture": good, "face": good}).is_success
    assert client.get("/api/library/zed/..%2F..%2Fx/whole").status_code == 404
    assert not (own.parent / "pictures").exists()


def test_a_caption_gets_the_note_but_never_the_picture():
    people, _ = read_all([ROOT / "personalities"])
    chosen = [(people["musk"], []), (people["sheldon"], [])]
    _, ask = status_messages(chosen, photos={"musk": "a red\nkite", "sheldon": ""})
    musk, sheldon = (line for line in ask.splitlines() if line.startswith("- "))
    assert "You cannot see the photo" in musk and "“a red kite”" in musk
    assert "You cannot see the photo" in sheldon and "Note about" not in sheldon


def test_someone_can_be_added_changed_and_erased_in_the_app(cast):
    client, own = cast
    draft = {
        "name": 'Zoë "Z" O\\Neil',
        "based_on": "character",
        "inspired_by": "Zoë O'Neil",
        "character_from": "A Show",
        "speech": 'Fast.\nSays "right" a lot. \x7f C:\\new',
        "thinking": ["one", "", "two"],
        "voice": "young female",
        "picture": base64.b64encode(JPEG).decode(),
    }
    id = client.post("/api/personalities", json=draft).json()["id"]
    assert id == "zoe-z-o-neil"
    person = read_all([own])[0][id]
    assert (person.name, person.speech) == (draft["name"], draft["speech"])
    assert person.thinking == ("one", "two")
    assert (person.character_from, person.voice) == ("A Show", "young female")
    listed = {p["id"]: p for p in client.get("/api/personalities").json()["personalities"]}
    assert listed[id]["own"] and not listed["zed"]["own"]
    assert client.get(listed[id]["picture"]).content == JPEG

    # What was written by hand and is not on the form stays.
    with (own / f"{id}.toml").open("a") as file:
        file.write('temperature = 0.4\nexamples = [{ them = "a", you = """b\nc""" }]\n')
    changed = {"name": "Zoë", "speech": "Slow.", "picture": ""}
    assert client.put(f"/api/personalities/{id}", json=changed).status_code == 204
    person = read_all([own])[0][id]
    assert (person.name, person.speech, person.inspired_by) == ("Zoë", "Slow.", None)
    assert (person.temperature, person.examples[0]["you"]) == (0.4, "b\nc")
    assert pictures([own]) == {}

    assert client.delete(f"/api/personalities/{id}/forever").status_code == 404
    client.delete(f"/api/personalities/{id}")
    assert (names(client), names(client, "deleted")) == (["Amy", "Zed"], ["Zoë"])
    assert client.delete(f"/api/personalities/{id}/forever").status_code == 204
    assert names(client, "deleted") == []
    assert [p.name for p in own.iterdir()] == ["_deleted.txt"]


def test_built_in_people_stay_deleted_and_can_come_back(cast, tmp_path):
    client, own = cast
    assert client.delete("/api/personalities/zed").status_code == 204
    assert names(client) == ["Amy"]
    # The folder of the app is only read, and a new version of it changes nothing.
    assert (tmp_path / "shipped" / "zed.toml").exists()
    assert "zed" not in read_all((tmp_path / "shipped", own))[0]
    assert client.delete("/api/personalities/zed/forever").status_code == 404
    last = client.delete("/api/personalities/amy")
    assert last.status_code == 409 and "last one" in last.json()["detail"]
    taken = client.post("/api/personalities", json={"name": "zed", "speech": "s"})
    assert taken.json() == {"id": "zed-2"}
    assert client.put("/api/personalities/zed/back").status_code == 409
    client.delete("/api/personalities/zed-2")
    assert client.put("/api/personalities/zed/back").status_code == 204
    assert names(client) == ["Amy", "Zed"]


@pytest.mark.parametrize(
    "wrong",
    [
        {"name": "  "},
        {"name": "A: B"},
        {"name": "AMY"},
        {"speech": " "},
        {"based_on": "person"},
        {"based_on": "character", "inspired_by": "X"},
        {"picture": base64.b64encode(b"<svg onload=x>").decode()},
        {"picture": "%%%"},
    ],
)
def test_a_person_with_a_mistake_is_not_saved(cast, wrong):
    client, own = cast
    draft = {"name": "New", "speech": "s", **wrong}
    assert client.post("/api/personalities", json=draft).status_code in (409, 422)
    assert not own.exists()


def test_built_in_files_paths_and_other_websites_cannot_be_used_to_change_people(cast):
    client, own = cast
    draft = {"name": "New", "speech": "s"}
    assert client.put("/api/personalities/zed", json=draft).status_code == 404
    away = client.put("/api/personalities/..%2Fshipped%2Fzed", json=draft)
    assert away.status_code in (404, 405)
    # A form on another website can only send a body that is not marked as JSON.
    plain = {"Content-Type": "text/plain"}
    sent = client.post("/api/personalities", content=json.dumps(draft), headers=plain)
    assert sent.status_code == 422
    assert client.post("/api/personalities", json={**draft, "name": "con"}).json()["id"] == "con-2"
    assert (
        client.post("/api/personalities", json={**draft, "name": "मीरा"}).json()["id"] == "person"
    )


def test_conversation_always_alternates_and_starts_with_the_person():
    chat = [
        {"role": "assistant", "content": "hey"},
        {"role": "assistant", "content": "you up?"},
        {"role": "user", "content": "yes"},
        {"role": "user", "content": "why"},
    ]
    assert conversation(chat) == [
        {"role": "user", "content": "(You texted first.)"},
        {"role": "assistant", "content": "hey\nyou up?"},
        {"role": "user", "content": "yes\nwhy"},
    ]


def test_chosen_personality_reaches_the_model(tmp_path):
    (tmp_path / "zed.toml").write_text(GOOD.format(n="Zed") + "temperature=0.1\ntexting='all caps'")
    sent = []

    def handle(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, text=sse("ok"))

    real = httpx.AsyncClient
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            "companion.server.httpx.AsyncClient",
            lambda **kw: real(transport=httpx.MockTransport(handle)),
        )
        app = create_app(Settings((route("a"),), "shared"), ENV, (tmp_path,))
    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert client.get("/api/personalities").json()["personalities"][0]["name"] == "Zed"
        client.post("/api/chat", json={"messages": HI, "personality": "zed"})
        client.post("/api/chat", json={"messages": HI, "personality": "gone"})
        client.post("/api/chat", json={"messages": [], "personality": "zed", "nudge": "open"})
        said_hey = [{"role": "assistant", "content": "hey"}]
        client.post("/api/chat", json={"messages": said_hey, "nudge": "quiet"})
    assert "Zed" in sent[0]["messages"][0]["content"]
    assert sent[0]["temperature"] == 0.1
    assert "all caps" in sent[0]["messages"][0]["content"]
    assert sent[1]["messages"][0]["content"].startswith("shared")
    assert "opened your chat" in sent[2]["messages"][-1]["content"]
    assert [m["role"] for m in sent[3]["messages"]] == ["system", "user", "assistant", "user"]
    assert "quiet" in sent[3]["messages"][-1]["content"]


def test_a_group_answers_together_in_one_request(tmp_path):
    for name in ("Zed", "Ann"):
        (tmp_path / f"{name.lower()}.toml").write_text(GOOD.format(n=name) + "texting='caps'")
    sent = []

    def handle(request):
        sent.append(json.loads(request.content))
        return httpx.Response(200, text=sse("Zed: hi\nAnn: hey"))

    real = httpx.AsyncClient
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            "companion.server.httpx.AsyncClient",
            lambda **kw: real(transport=httpx.MockTransport(handle)),
        )
        app = create_app(Settings((route("a"),), "shared"), ENV, (tmp_path,))
    group = {"group": ["zed", "ann", "gone"], "group_name": "The\nGang"}
    with TestClient(app, base_url="http://127.0.0.1") as client:
        client.post("/api/chat", json={"messages": HI, **group})
        client.post("/api/chat", json={"messages": [], "nudge": "open", **group})
        client.post("/api/chat", json={"messages": HI, "call": True, **group})
        last = {"role": "assistant", "content": "Zed: actually, i know\nAnn: [voice] hm"}
        said = [*HI, last, *HI]
        client.post("/api/chat", json={"messages": said, "calm": True, **group})
        client.post("/api/chat", json={"messages": HI, "help": True, **group})
        client.post("/api/chat", json={"messages": HI, "help": True, "personality": "zed"})
        too_many = client.post("/api/chat", json={"messages": HI, "group": ["zed"] * 21})
    assert len(sent) == 6
    typed, nudged, spoken, calm, helped, alone = (body["messages"] for body in sent)
    assert typed[0]["content"].startswith("shared")
    for part in ('"The Gang"', "Zed and Ann", "## Zed", "## Ann", "caps"):
        assert part in typed[0]["content"]
    assert "opened the group" in nudged[-1]["content"]
    # The newest message ends with what models otherwise forget: only a few answer.
    assert typed[-1]["content"].startswith("hi\n")
    assert "at most three" in typed[-1]["content"]
    assert "slow down" not in typed[-1]["content"]
    assert "real help" not in typed[-1]["content"]
    assert "work it out together" in helped[-1]["content"]
    assert "at most three" not in helped[-1]["content"]
    assert "real help" in alone[-1]["content"]
    assert "slow down" in calm[-1]["content"]
    assert 'Zed: "actually, i"' in calm[-1]["content"]
    assert "group call" in spoken[0]["content"]
    assert "caps" not in spoken[0]["content"]
    assert too_many.status_code == 422


def test_statuses_differ_by_person_and_real_people_get_no_made_up_news():
    people, _ = read_all([ROOT / "personalities"])
    assert {p.posts for p in people.values()} == {"often", "sometimes", "rarely"}
    subjects = [subject for p in people.values() for subject in p.posts_about]
    assert len(subjects) == len(set(subjects)) and all(p.posts_about for p in people.values())
    system, ask = status_messages(
        [(people["musk"], ["old post"]), (people["sheldon"], [])], pick=lambda subjects: subjects[0]
    )
    assert "Never make up news" in system
    assert people["musk"].posts_about[0] in ask and people["sheldon"].posts_about[0] in ask
    assert "old post" in ask


def test_only_people_who_were_asked_get_a_status():
    people, _ = read_all([ROOT / "personalities"])
    text = '**Musk:** "lol: gravity"\nNami: not asked\n- Sheldon: One rule.\nSheldon: Another.\nhm'
    assert read_posts(text, [people["musk"], people["sheldon"]]) == [
        {"by": "musk", "text": "lol: gravity"},
        {"by": "sheldon", "text": "One rule."},
    ]


def test_statuses_take_one_request_and_their_author_remembers_them():
    sent = []

    def handle(request):
        sent.append(json.loads(request.content)["messages"][0]["content"])
        return httpx.Response(200, text=sse("Musk: lol\nSheldon: No."))

    real = httpx.AsyncClient
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            "companion.server.httpx.AsyncClient",
            lambda **kw: real(transport=httpx.MockTransport(handle)),
        )
        app = create_app(Settings((route("a"),), "shared"), ENV, (ROOT / "personalities",))
    with TestClient(app, base_url="http://127.0.0.1") as client:
        posters = [{"id": "musk"}, {"id": "sheldon"}, {"id": "gone"}]
        posts = client.post("/api/status", json={"posters": posters}).json()["posts"]
        chat = {"messages": HI, "personality": "musk", "posted": ["lol"], "your_name": "Dana\nX"}
        client.post("/api/chat", json=chat)
    assert posts == [{"by": "musk", "text": "lol"}, {"by": "sheldon", "text": "No."}]
    assert len(sent) == 2
    assert 'Your status updates showing now, which they can see: "lol"' in sent[1]
    assert "called Dana X." in sent[1]


def test_a_big_group_takes_turns():
    people, _ = read_all([ROOT / "personalities"])
    members = sorted(people.values(), key=lambda p: p.id)[:20]

    def chosen(*messages, seed=1):
        chat = [{"role": role, "content": text} for role, text in messages]
        return [p.name for p in choose_speakers(members, chat, Random(seed))]

    small = members[:4]
    assert choose_speakers(small, [{"role": "user", "content": "hi"}]) == small

    asked = [members[12].name, members[17].name]
    assert set(chosen(("user", f"{asked[0].lower()} and {asked[1]}, thoughts?"))[:2]) == set(asked)

    a, b = (p.name for p in members[3:5])
    after = chosen(("user", "hi"), ("assistant", f"{a}: hey\n{a} > {b}: you?"), ("user", "lol"))
    assert {a, b} <= set(after)
    assert len(after) == len(set(after)) == 4

    # Whatever is said, everyone gets a turn before long.
    chat, seen = [], set()
    for turn in range(20):
        chat.append(("user", "what's up"))
        now = chosen(*chat, seed=turn)
        seen.update(now)
        chat.append(("assistant", "\n".join(f"{name}: hey" for name in now[:3])))
    assert seen == {p.name for p in members}


def test_shipped_groups_leave_room_for_the_chat():
    people, _ = read_all([ROOT / "personalities"])
    longest = sorted(people.values(), key=lambda p: -len(p.part(texting=True)))[:20]
    settings = load(ROOT / "config.toml")
    rules = settings.system_prompt + settings.texting
    # About 4 characters a token. Groq's free limit is 8000 tokens a minute.
    assert len(group_prompt("G", longest[:6], rules, others=longest[6:], texting=True)) < 14_000


def test_install_writes_the_command_for_windows(tmp_path):
    paths = install({"LOCALAPPDATA": str(tmp_path)}, "win32")
    folder = tmp_path / "Microsoft" / "WindowsApps"
    assert paths == [folder / "talk.cmd", folder / "companion.cmd"]
    for path in paths:
        raw = path.read_bytes()
        assert raw.count(b"\n") == raw.count(b"\r\n") > 5
        assert "\\\\" not in raw.decode()


def test_the_name_is_the_same_everywhere():
    scripts = tomllib.loads((ROOT / "pyproject.toml").read_text("utf-8"))["project"]["scripts"]
    assert set(scripts) == set(COMMANDS)
    assert f"<title>{NAME}</title>" in (ROOT / "src/companion/static/index.html").read_text("utf-8")


def test_a_command_that_belongs_to_another_program_is_left_alone(tmp_path):
    env = {"HOME": str(tmp_path / "home"), "PATH": str(tmp_path / "other")}
    theirs = tmp_path / "other" / "talk"
    theirs.parent.mkdir()
    theirs.write_text("#!/bin/sh\n")
    theirs.chmod(0o755)
    assert [path.name for path in install(env, "linux")] == ["companion"]
    assert theirs.read_text() == "#!/bin/sh\n"


def test_the_apps_own_environment_is_not_another_program(tmp_path):
    env = {"HOME": str(tmp_path), "PATH": sysconfig.get_path("scripts")}
    assert [path.name for path in install(env, "linux")] == ["talk", "companion"]


@pytest.mark.parametrize("old", ["companion", "kin"])
def test_an_earlier_setup_gets_the_new_command_on_the_next_start(tmp_path, old):
    env = {"LOCALAPPDATA": str(tmp_path)}
    assert update_commands(env, "win32") == []
    talk, companion = install(env, "win32")
    talk.unlink()
    earlier = companion.rename(companion.with_name(f"{old}.cmd"))
    before = earlier.stat().st_mtime_ns
    assert talk in update_commands(env, "win32")
    assert update_commands(env, "win32") == []
    assert sorted(path.name for path in talk.parent.iterdir()) == ["companion.cmd", "talk.cmd"]
    if old == "companion":
        assert earlier.stat().st_mtime_ns == before


def test_removing_kin_never_touches_another_program_or_the_only_command(tmp_path):
    env = {"HOME": str(tmp_path)}
    talk, companion = install(env, "linux")
    kin = talk.with_name("kin")
    kin.write_text("someone else's program")
    install(env, "linux")
    assert kin.exists()
    kin.write_bytes(talk.read_bytes())
    for path in (talk, companion):
        path.write_text("someone else's program")
    assert update_commands(env, "linux") == []
    assert kin.exists()


@pytest.mark.skipif(sys.platform == "win32", reason="runs the shell version of the command")
def test_command_updates_keeps_working_offline_and_survives_a_bad_update(tmp_path):
    command = install({"HOME": str(tmp_path)}, "linux")[0]
    tools = tmp_path / "tools"
    tools.mkdir()
    # Stand-ins: git reports $LATEST, and uvx fails for a version named "broken".
    (tools / "git").write_text('#!/bin/sh\n[ -n "$LATEST" ] && printf "$LATEST\\tref\\n"\n')
    (tools / "uvx").write_text(
        '#!/bin/sh\ncase "$3" in *broken) exit 1;; esac\necho "ran ${3##*@} $5"\n'
    )
    for tool in tools.iterdir():
        tool.chmod(0o755)

    def run(latest, *args):
        env = {"HOME": str(tmp_path), "PATH": f"{tools}:/usr/bin:/bin", "LATEST": latest}
        done = subprocess.run([command, *args], env=env, capture_output=True, text=True)
        return done.returncode, done.stdout.splitlines()

    assert run("")[0] == 1
    assert run("one") == (0, ["Getting the newest version...", "ran one "])
    assert run("one") == (0, ["ran one "])
    assert run("") == (0, ["Could not check for updates.", "ran one "])
    assert run("two", "--no-update") == (0, ["ran one --no-update"])
    assert run("broken")[1][-1] == "ran one "
    assert run("two")[1][-1] == "ran two "


@pytest.mark.parametrize(
    ("program", "running", "local", "expected"),
    [
        ("ollama", False, True, 1),
        (None, False, True, 0),
        ("ollama", True, True, 0),
        ("ollama", False, False, 0),
    ],
)
def test_ollama_is_started_only_when_needed(monkeypatch, program, running, local, expected):
    started = []
    monkeypatch.setattr(ollama.shutil, "which", lambda name: program)
    monkeypatch.setattr(ollama, "listening", lambda port: running)
    monkeypatch.setattr(ollama.subprocess, "Popen", lambda args, **kw: started.append(args))
    home = Route("l", "L", "http://127.0.0.1:11434/v1", "m", local=True)
    ollama.start(Settings((home if local else route("a"),), "x"))
    assert len(started) == expected


def test_card_photos_have_credits_and_give_way_to_an_own_picture(tmp_path):
    shipped = Path(__file__).parent.parent / "personalities"
    found = card_pictures([shipped])
    assert found
    for name, shot in found.items():
        assert {"title", "author", "license", "link"} <= set(shot.credit), name
        assert (shipped / f"{name.rsplit('-', 1)[0]}.toml").is_file()

    app = create_app(Settings((route("a"),), "musk"), ENV, (shipped, tmp_path))
    with TestClient(app, base_url="http://127.0.0.1") as client:

        def musk():
            everyone = client.get("/api/personalities").json()["personalities"]
            return next(p for p in everyone if p["id"] == "musk")

        before = musk()
        assert before["drawn"] and before["shots"][0]["credit"]
        photo = client.get(before["shots"][0]["picture"])
        assert photo.content == found["musk-1"].path.read_bytes()
        assert client.get("/api/cards/nobody-1").status_code == 404
        (tmp_path / "musk.jpg").write_bytes(JPEG)
        assert not musk()["drawn"] and musk()["shots"] == []


def test_stylesheets_do_not_restyle_each_others_parts():
    """`.page` in the reward cards once took every settings page out of its panel."""
    owners = {}
    for sheet in (ROOT / "src/companion/static").glob("*.css"):
        text = re.sub(r"/\*.*?\*/", "", sheet.read_text(encoding="utf-8"), flags=re.S)
        text = re.sub(r"\([^()]*\)", "()", text)
        for rule, body in re.findall(r"([^{}]+)\{([^{}]*)\}", text):
            if re.search(r"\b(position|display|inset)\s*:", body):
                for part in rule.split(","):
                    if re.fullmatch(r"\s*\.[\w-]+\s*", part):
                        owners.setdefault(part.strip(), set()).add(sheet.name)
    assert {part: who for part, who in owners.items() if len(who) > 1} == {}
