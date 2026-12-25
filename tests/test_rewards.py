"""Rewards: what each person gives, and reading what a model wrote."""

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from companion.config import Route, Settings
from companion.personalities import Personality, read_all
from companion.rewards import (
    Said,
    Scene,
    read_cards,
    read_place,
    read_rewards,
    read_scene,
    rewards_of,
    story_ask,
)
from companion.server import create_app

FOLDER = Path(__file__).parents[1] / "personalities"
PEOPLE, _ = read_all([FOLDER])
OWN = Personality("me", "Mo", "x", ("Asks why.", "Draws it | twice."), "short")


def test_everyone_who_ships_has_their_own_rewards():
    entries = read_rewards([FOLDER])
    assert set(entries) == set(PEOPLE)
    titles = []
    for id, person in PEOPLE.items():
        found = rewards_of(person, entries[id])
        levels = [i["level"] for kind in ("rooms", "stories", "powers") for i in found[kind]]
        assert sorted(levels) == list(range(1, 11))
        titles += [i["title"] for kind in ("stories", "powers") for i in found[kind]]
    assert len(titles) == len(set(titles)) == 6 * len(PEOPLE)


def test_someone_without_an_entry_gets_rewards_from_how_they_think():
    powers = rewards_of(OWN)["powers"]
    assert "Asks why" in powers[0]["does"] and "Draws it / twice" in powers[1]["does"]
    with pytest.raises(ValueError):
        rewards_of(OWN, {"rooms": ["moon | A | B | C"] * 4})


def test_a_card_only_quotes_a_line_that_they_said():
    chat = [Said(mine=True, text="hi"), Said(mine=False, text="hello"), Said(mine=False, text="no")]
    text = "1 | Mine\n**2** | *First Hello*\n2 | Again\n9 | Made up\nnonsense\n3. | The No"
    assert read_cards(text, chat, 5) == [
        {"at": 1, "title": "First Hello"},
        {"at": 2, "title": "The No"},
    ]
    assert len(read_cards(text, chat, 1)) == 1


def test_scenes_and_endings_are_read():
    scene = read_scene('Dark.\n\n"Go," she says.\n1) Run\n**2.** Hide\n3: *Sing*')
    assert scene["choices"] == ["Run", "Hide", "Sing"]
    assert scene["text"] == 'Dark.\n\n"Go," she says.'
    ending = read_scene("**Ending: The Last Train**\nHome.")
    assert (ending["title"], ending["text"], ending["choices"]) == ("The Last Train", "Home.", [])


def test_the_place_survives_a_messy_answer():
    assert read_place("SAY: Nice.\nADD: 🪑 | a chair") == {
        "say": "Nice.",
        "add": {"emoji": "🪑", "name": "a chair"},
    }
    assert read_place("ADD: 🌱 Small fern.")["add"] == {"emoji": "🌱", "name": "Small fern"}
    assert read_place("I like it") == {"say": "", "add": None}


def test_the_story_ends_after_four_choices():
    story = {"title": "T", "premise": "P"}
    past = [Scene(text="s", choice="c")] * 4
    assert "third scene" in story_ask("Mo", story, past[:2])
    assert "Write the ending" in story_ask("Mo", story, past)


def test_each_reward_takes_one_request_and_real_people_stay_friends():
    sent = []

    def handle(request):
        sent.append(json.loads(request.content)["messages"])
        said = {"choices": [{"delta": {"content": "SAY: ok\nADD: 🪑 | a chair"}}]}
        return httpx.Response(200, text=f"data: {json.dumps(said)}\n\ndata: [DONE]\n\n")

    real = httpx.AsyncClient
    route = Route(id="a", label="A", base_url="http://a.test/v1", model="m", key_env="A_KEY")
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            "companion.server.httpx.AsyncClient",
            lambda **kw: real(transport=httpx.MockTransport(handle)),
        )
        app = create_app(Settings((route,), "shared"), {"A_KEY": "a"}, (FOLDER,))
    with TestClient(app, base_url="http://127.0.0.1") as client:
        assert set(client.get("/api/rewards").json()) == set(PEOPLE)
        body = {"person": "divya", "room": 0, "thing": "a lamp"}
        answer = client.post("/api/rewards/place", json=body).json()
        assert answer["add"]["name"] == "a chair"
        assert client.post("/api/rewards/power", json={"person": "x"}).status_code == 422
        gone = {"person": "x", "power": 0, "text": "hi"}
        assert client.post("/api/rewards/power", json=gone).status_code == 404
        chat = {"messages": [{"role": "user", "content": "hi"}], "personality": "divya"}
        client.post("/api/chat", json={**chat, "together": ["You played\nX"]})
    assert len(sent) == 2
    assert "Nothing romantic" in sent[0][0]["content"]
    assert "never say that a real person wrote this" in sent[0][0]["content"]
    assert "- You played X" in sent[1][0]["content"]
