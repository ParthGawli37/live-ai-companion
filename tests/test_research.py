"""Filling in a new contact."""

import base64
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from companion import server
from companion.config import Route, Settings
from companion.mind import PLACES
from companion.research import read_answer, short

GOOD = {
    "summary": "A navigator who loves money",
    "speech": "Quick and teasing. " * 200,
    "thinking": ["- Checks the weather first.", "Counts what it costs."],
    "accent": ["bright", "casual"],
    "texting": "short",
    "posts": "always",
    "voice": "female",
    "sound": "young, bright",
    "mind": {name: "x " * 200 for name in PLACES},
}
PERSON = {"name": "Nami", "kind": "character", "source": "One Piece"}
JPEG = base64.b64encode(b"\xff\xd8\xff picture").decode()
CREDIT = {"title": "T", "author": "A", "license": "CC BY 4.0", "link": "https://c.test/x"}


@pytest.fixture
def app(monkeypatch, tmp_path):
    state = {"sent": [], "says": ["no JSON here", "Sure:\n" + json.dumps(GOOD)]}

    def handle(request):
        state["sent"].append(json.loads(request.content)["messages"][-1]["content"])
        text = json.dumps({"choices": [{"delta": {"content": state["says"].pop(0)}}]})
        return httpx.Response(200, text=f"data: {text}\n\ndata: [DONE]\n\n")

    real = httpx.AsyncClient
    monkeypatch.setattr(
        server.httpx, "AsyncClient", lambda **_: real(transport=httpx.MockTransport(handle))
    )
    routes = tuple(Route(id=i, label=i, base_url="http://a.test/v1", model="m") for i in "ab")
    folders = (Path(__file__).parents[1] / "personalities", tmp_path / "own")
    (tmp_path / "own").mkdir()
    made = server.create_app(Settings(routes, "shared"), {}, folders)
    with TestClient(made, base_url="http://127.0.0.1") as client:
        state["client"], state["own"] = client, tmp_path / "own"
        yield state


def test_every_box_is_filled_within_its_room_and_a_bad_answer_goes_to_the_next_service(app):
    notes = [{"title": "Wikipedia", "text": "She draws maps."}]
    answer = app["client"].post("/api/personalities/research", json={**PERSON, "notes": notes})
    assert answer.status_code == 200, answer.text
    got = answer.json()
    assert len(app["sent"]) == 2 and "She draws maps." in app["sent"][0]
    assert got["thinking"] == ["Checks the weather first.", "Counts what it costs."]
    assert got["accent"] == "bright, casual" and got["posts"] == "sometimes"
    draft = {k: v for k, v in got.items() if k != "sound"} | {
        "name": "Nami 2", "based_on": "character", "inspired_by": "Nami",
        "character_from": "One Piece",
    }
    assert app["client"].post("/api/personalities", json=draft).status_code == 201


def test_no_usable_answer_is_said(app):
    app["says"] = ["hm", '{"speech": "only this"}']
    assert app["client"].post("/api/personalities/research", json=PERSON).status_code == 503


def test_someone_real_is_asked_about_without_private_matters(app):
    app["says"] = [json.dumps(GOOD)]
    person = {"name": "Ann Example", "kind": "person"}
    app["client"].post("/api/personalities/research", json=person)
    assert "religion, politics or any private matter" in app["sent"][0]


def test_a_character_needs_where_it_is_from(app):
    answer = app["client"].post("/api/personalities/research", json={**PERSON, "source": ""})
    assert answer.status_code == 422


def test_the_credit_of_a_photo_is_kept_until_the_photo_changes(app):
    api = app["client"]
    draft = {"name": "Zed", "speech": "s", "picture": JPEG, "picture_credit": CREDIT}
    id = api.post("/api/personalities", json=draft).json()["id"]

    def credit():
        everyone = api.get("/api/personalities").json()["personalities"]
        return next(p for p in everyone if p["id"] == id)["picture_credit"]

    assert credit()["author"] == "A"
    api.put(f"/api/personalities/{id}", json={"name": "Zed", "speech": "t"})
    assert credit()["author"] == "A"
    api.put(f"/api/personalities/{id}", json={"name": "Zed", "speech": "t", "picture": JPEG})
    assert credit() is None
    saved = {"picture": JPEG, "face": JPEG, "credit": CREDIT}
    assert api.post(f"/api/library/{id}/several", json={"pictures": [saved]}).status_code == 201
    everyone = api.get("/api/personalities").json()["personalities"]
    library = next(p for p in everyone if p["id"] == id)["library"]
    assert library["pictures"][0]["credit"]["license"] == "CC BY 4.0"
    bad = {**saved, "credit": {**CREDIT, "link": "javascript:alert(1)"}}
    assert api.post(f"/api/library/{id}", json=bad).status_code == 422


def test_a_picture_without_a_key_says_what_to_do(app):
    answer = app["client"].post("/api/personalities/draw", json=PERSON)
    assert answer.status_code == 503 and "free key" in answer.json()["detail"]


def test_long_text_is_cut_after_a_sentence():
    assert short("One two. Three four five.", 12) == "One two."
    with pytest.raises(ValueError):
        read_answer("{}")
