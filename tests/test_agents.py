"""Every contact is an agent of their own, alone and in a group."""

import json
import tomllib
from pathlib import Path
from random import Random

import httpx
import pytest
from fastapi.testclient import TestClient

from companion import server
from companion.agents import Pen, Said, Scene, agent_prompt, as_seen_by, cast_turns, task
from companion.config import Route, Settings, load
from companion.mind import PLACES, Mind, fill_prompt, read_filled
from companion.personalities import read_all

ROOT = Path(__file__).parents[1]
PEOPLE = read_all([ROOT / "personalities"])[0]
FILE = 'name="{n}"\nsummary="s"\nthinking=["{n} habit"]\nspeech="{n} speech"\ntexting="caps"\n'
MIND = '[mind]\nnotices="{n} notices"\n'


def user(text):
    return {"role": "user", "content": text}


def scene(ids, *messages, **about):
    return Scene("G", [PEOPLE[id] for id in ids], [*messages], "rules", "Dana", **about)


@pytest.fixture
def app(monkeypatch, tmp_path):
    """The app with Zed and Ann, whose model says what `says` returns for each request."""
    state = {"sent": [], "says": lambda n: "hm"}

    def handle(request):
        state["sent"].append(json.loads(request.content)["messages"])
        said = state["says"](len(state["sent"]))
        if said is None:
            return httpx.Response(429, text="slow down")
        text = json.dumps({"choices": [{"delta": {"content": said}}]})
        return httpx.Response(200, text=f"data: {text}\n\ndata: [DONE]\n\n")

    for name in ("Zed", "Ann"):
        path = tmp_path / "own" / f"{name.lower()}.toml"
        path.parent.mkdir(exist_ok=True)
        path.write_text((FILE + MIND).format(n=name))
    (tmp_path / "shipped").mkdir()
    real = httpx.AsyncClient
    monkeypatch.setattr(
        server.httpx, "AsyncClient", lambda **_: real(transport=httpx.MockTransport(handle))
    )
    route = Route(id="a", label="A", base_url="http://a.test/v1", model="m")
    folders = (tmp_path / "shipped", tmp_path / "own")
    made = server.create_app(Settings((route,), "shared"), {}, folders)
    with TestClient(made, base_url="http://127.0.0.1") as client:
        state["client"] = client
        state["own"] = tmp_path / "own"

        def group(text="everyone, hi", **more):
            body = {"messages": [user(text)], "group": ["zed", "ann"], "group_name": "Gang", **more}
            reply = client.post("/api/chat", json=body)
            assert reply.status_code == 200, reply.text
            events = [json.loads(line) for line in reply.text.splitlines()]
            return events, "".join(e.get("text", "") for e in events)

        state["group"] = group
        yield state


def test_everyone_built_in_has_a_whole_mind_that_nobody_shares():
    template = tomllib.loads(
        "\n".join(
            line.removeprefix("# ")
            for line in (ROOT / "personalities/_template.toml").read_text("utf-8").splitlines()
            if line.startswith(("# [mind]", *(f"# {name} =" for name in PLACES)))
        )
    )
    assert set(template["mind"]) == set(PLACES)
    for place in PLACES:
        texts = [getattr(p.mind, place) for p in PEOPLE.values()]
        assert all(texts) and len(set(texts)) == len(texts)
    assert Mind().prompt() == ""
    for person in PEOPLE.values():
        assert person.mind.debates in person.prompt("")


def test_each_one_in_a_group_is_asked_alone_with_only_their_own_mind(app):
    app["says"] = lambda n: "hello\n[bond ok | trust 1]\n[remember likes tea]\n[plan ask more]"
    bonds = {"zed": {"level": 5, "notes": ["zed secret"]}, "ann": {"level": 1, "plan": "ann plan"}}
    events, _ = app["group"](bonds=bonds)
    assert len(app["sent"]) == 2
    systems = [messages[0]["content"] for messages in app["sent"]]
    zed, ann = sorted(systems, key=lambda s: "You are Zed and only Zed" not in s)
    for mine, other, text in (("Zed", "Ann", zed), ("Ann", "Zed", ann)):
        for part in ("notices", "habit", "speech"):
            assert f"{mine} {part}" in text and f"{other} {part}" not in text
    assert "zed secret" in zed and "zed secret" not in ann
    assert "ann plan" in ann and "ann plan" not in zed
    assert [e["type"] for e in events].count("start") == 1 and events[-1] == {"type": "done"}


def test_hidden_lines_are_signed_and_the_second_has_read_the_first(app):
    app["says"] = lambda n: (
        "hello there\n[bond ok | trust 1]" if n == 1 else "nope\n[remember likes tea]"
    )
    _, text = app["group"]()
    first, second = ("Zed", "Ann") if text.startswith("Zed") else ("Ann", "Zed")
    assert text == (
        f"{first}: hello there\n[bond {first}: ok | trust 1]\n"
        f"{second} > You: nope\n[remember {second}: likes tea]\n"
    )
    assert f"{first}: hello there" in app["sent"][1][-1]["content"]


def test_nobody_writes_for_another_and_quiet_stays_quiet(app):
    app["says"] = lambda n: "Zed: mine\nAnn: hers\nDana: yours" if n == 1 else "[quiet]"
    _, text = app["group"]("Zed and Ann?", your_name="Dana")
    assert text.count("\n") == 1 and "yours" not in text


def test_what_was_written_stands_when_the_next_one_cannot_answer(app):
    app["says"] = lambda n: "hello" if n == 1 else None
    events, text = app["group"]()
    assert text.endswith(": hello\n") and events[-1]["type"] == "done"
    app["says"] = lambda n: None
    assert app["group"]()[0][-1]["type"] == "error"


def test_what_the_person_asked_for_reaches_each_one(app):
    app["group"](calm=True)
    assert len(app["sent"]) == 1 and "slow down" in app["sent"][0][-1]["content"]
    app["group"](help=True)
    first, second = (m[-1]["content"] for m in app["sent"][1:])
    assert "at most seven steps" in first and "check it from your own way" in second
    app["group"]("debate this: tea or coffee", help=True)
    assert "you open it" in app["sent"][3][-1]["content"]
    assert "Argue against it" in app["sent"][4][-1]["content"]
    app["sent"].clear()
    app["group"](call=True)
    assert "group call" in app["sent"][0][-1]["content"]
    assert "caps" not in str(app["sent"])
    body = {"messages": [user("debate me: tea or coffee")], "personality": "zed", "help": True}
    app["client"].post("/api/chat", json=body)
    assert "want to debate with you" in app["sent"][-1][-1]["content"]
    too_many = app["client"].post("/api/chat", json={**body, "group": ["zed"] * 21})
    assert too_many.status_code == 422


def test_in_a_debate_nobody_forgets_their_own_side():
    now = scene(["tony", "penny"], user("debate: tea or coffee"))
    said = [Said(PEOPLE["tony"], "Tea {always}."), Said(PEOPLE["penny"], "Coffee.")]
    assert 'opened with this: "Tea {always}." Stay' in task(now, PEOPLE["tony"], said)
    assert "opened with this" not in task(now, PEOPLE["penny"], said[:1])


def test_only_a_few_speak():
    ids = ["musk", "sheldon", "penny", "tony", "nami", "bruce", "robin"]
    for seed in range(40):
        now = cast_turns(scene(ids, user("long day")), Random(seed))
        assert 1 <= len(now) <= 2 and len({p.id for p in now}) == len(now)
        assert cast_turns(scene(ids, user("penny, you up?")), Random(seed))[0].id == "penny"
        assert len(cast_turns(scene(ids, user("long day"), calm=True), Random(seed))) == 1
        a, *_, last = cast_turns(scene(ids, user("debate: cats or dogs")), Random(seed))
        assert last == a
    assert len(cast_turns(scene(ids, user("everyone, hi")), Random(1))) == 4
    # Asking for no debate is not asking for one.
    assert len(cast_turns(scene(ids, user("don't argue about it")), Random(1))) <= 2


def test_they_see_the_chat_through_their_own_eyes():
    chat = [
        user("hi"),
        {"role": "assistant", "content": "Tony: hey\nPenny > Tony: ugh\n- Day 1: go"},
    ]
    seen = as_seen_by(PEOPLE["penny"], chat, {"tony", "penny"}, "Dana")
    assert seen == [
        user("Dana: hi"),
        user("Tony: hey"),
        {"role": "assistant", "content": "ugh"},
        {"role": "assistant", "content": "- Day 1: go"},
    ]


def test_a_plan_keeps_its_lines_and_copied_lines_are_dropped():
    group = scene(["tony", "penny"], user("x"))
    pen = Pen(group, PEOPLE["tony"], [], "", whole=True)
    assert pen.take("Here it is") == "Tony: Here it is\n"
    assert pen.take("- Day 1: train to the beach") == "- Day 1: train to the beach\n"
    said = [Said(PEOPLE["tony"], "take the early train to the beach")]
    copy = Pen(group, PEOPLE["penny"], said, " > Tony", whole=False)
    assert copy.take("take the early train to that beach") == ""
    assert copy.take("[react 😂]") == "Penny > Tony: [react 😂]\n"


def test_hidden_lines_with_a_spoiled_form_are_still_hidden():
    pen = Pen(scene(["tony", "penny"], user("x")), PEOPLE["tony"], [], "", whole=False)
    assert pen.take("**bond ok | trust 1 respect 0**") == "[bond Tony: ok | trust 1 respect 0]\n"
    assert pen.take("[remember] likes tea") == "[remember Tony: likes tea]\n"
    assert pen.take("[plan]") == "[plan Tony: ]\n" and not pen.lines


def test_a_lecture_becomes_a_quick_text():
    now = scene(["sheldon", "penny"], user("x"))
    pen = Pen(now, PEOPLE["sheldon"], [], "", whole=False)
    assert pen.take("One fact. " + "Another long fact " * 12 + ". End.") == "Sheldon: One fact.\n"
    assert "at most 25 words" in task(now, PEOPLE["sheldon"], [])
    helping = scene(["sheldon", "penny"], user("x"), help=True)
    assert "at most 25 words" not in task(helping, PEOPLE["sheldon"], [])


def test_one_agent_leaves_room_for_the_chat():
    settings = load(ROOT / "config.toml")
    rules = settings.system_prompt + settings.texting
    everyone = list(PEOPLE)[:20]
    for id in everyone:
        now = Scene("G", [PEOPLE[i] for i in everyone], [user("hi")], rules, "Dana")
        size = len(agent_prompt(now, PEOPLE[id])) + len(task(now, PEOPLE[id], []))
        assert size < 11_000  # about 4 characters a token, and Groq gives 8000 tokens a minute


def test_a_new_contact_starts_from_the_empty_template_and_becomes_their_own(app):
    client, own = app["client"], app["own"]
    draft = {"name": "Cap", "speech": "Slow", "mind": {"notices": "the wind", "wants": ""}}
    id = client.post("/api/personalities", json=draft).json()["id"]
    assert tomllib.loads((own / f"{id}.toml").read_text())["mind"] == {"notices": "the wind"}

    lines = [f"{name.upper()}: their {name}." for name in PLACES]
    app["says"] = lambda n: "\n".join(lines)
    mind = client.post(f"/api/personalities/{id}/mind", json={}).json()["mind"]
    assert mind == {"notices": "the wind", **{n: f"their {n}" for n in PLACES if n != "notices"}}
    asked = len(app["sent"])
    client.post(f"/api/personalities/{id}/mind", json={})
    assert len(app["sent"]) == asked  # nothing left to work out

    # A change that says nothing about the mind keeps it.
    client.put(f"/api/personalities/{id}", json={"name": "Cap", "speech": "Slower"})
    cast = client.get("/api/personalities").json()
    assert next(p for p in cast["personalities"] if p["id"] == id)["mind"] == mind
    assert set(cast["places"]) == set(PLACES)
    wrong = client.post("/api/personalities", json={**draft, "name": "D", "mind": {"x": "y"}})
    assert wrong.status_code == 422


def test_a_mind_that_could_not_be_worked_out_changes_nothing(app):
    before = (app["own"] / "zed.toml").read_text()
    app["says"] = lambda n: "Sure! Here you go."
    assert app["client"].post("/api/personalities/zed/mind", json={}).status_code == 503
    assert (app["own"] / "zed.toml").read_text() == before


def test_the_form_copied_back_does_not_count():
    ask = fill_prompt(PEOPLE["musk"])
    assert "real person" in ask
    copied = f"NOTICES: {PLACES['notices'][1]}\n**REASONS:** from the price down."
    assert read_filled(copied, Mind()) == Mind(reasons="from the price down")
