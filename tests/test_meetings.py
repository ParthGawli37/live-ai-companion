import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from companion.config import Route, Settings
from companion.meetings import (
    Occasion,
    Turn,
    read_minds,
    read_turn,
    repeats,
    transcript,
    turn_prompt,
    without_life,
)
from companion.personalities import read_all
from companion.server import create_app

ROOT = Path(__file__).parents[1]
PEOPLE, _ = read_all([ROOT / "personalities"])
WHO = ["musk", "sheldon", "sadie"]
BASE = {"kind": "discussion", "topic": "Is it ever right to lie?", "who": WHO, "your_name": "Dana"}
MINDS = {
    "musk": {"stance": "Lies are technical debt", "thought": "sheldon bluffs"},
    "sheldon": {"stance": "Lying is forbidden", "thought": "I lied about the cat"},
}
TURN = """THINK: he is bluffing
**TO:** Sheldon
SAY: "That breaks at the first surprise party."
STANCE: small lies are fine
FIRM: 4/5
NEXT: anyone"""


def turn(**more):
    return Turn(**{**BASE, "act": "talk", "by": "musk", "minds": MINDS, **more})


def test_a_turn_is_told_only_the_mind_of_the_one_who_speaks():
    said = [{"by": "sheldon", "to": "musk", "text": "One does not lie."}, {"text": "why not?"}]
    system, ask = turn_prompt(turn(said=said), PEOPLE)
    assert "You are only Musk" in system and "never a quote" in system
    assert "Lies are technical debt" in ask and "sheldon bluffs" in ask
    assert "Lying is forbidden" not in system + ask and "about the cat" not in system + ask
    assert "Sheldon (to Musk): One does not lie.\nDana: why not?" in ask
    assert "Dana just spoke" in ask


def test_reads_what_someone_says_thinks_and_wants():
    got = read_turn(TURN, turn(said=[{"by": "sheldon", "text": "No."}]), PEOPLE, "Dana")
    assert got == {
        "text": "That breaks at the first surprise party.",
        "to": "sheldon",
        "next": None,
        "thought": "he is bluffing",
        "stance": "small lies are fine",
        "firm": 4,
    }


def test_a_turn_without_the_form_is_what_was_said_and_an_empty_one_is_nothing():
    got = read_turn("Musk: lol no", turn(), PEOPLE, "Dana")
    assert got["text"] == "lol no" and got["stance"] == "Lies are technical debt"
    assert read_turn("THINK: hm\nFIRM: 2", turn(), PEOPLE, "Dana") is None


def test_notices_when_someone_repeats_themselves():
    before = turn(said=[{"by": "musk", "text": "Every surprise party runs on weeks of lying."}])
    assert repeats("every surprise party runs on weeks of lying, though", before)
    assert not repeats("Then tell me what you do about a bad haircut.", before)


def test_someone_real_gets_no_made_up_life():
    text = "Picture a rocket. I once lost one. My friend’s idea.\n\nSay it breaks. I’ve seen that."
    assert without_life(text) == "Picture a rocket.\n\nSay it breaks."
    fine = "I was wrong about that. I think I'd keep it. Your friend built it."
    assert without_life(fine) == fine


def test_a_talk_keeps_its_paragraphs():
    text = "THINK: go\nSAY: One.\n\nTwo.\n\nThree.\nSTANCE: x"
    assert read_turn(text, turn(act="speech"), PEOPLE, "Dana")["text"] == "One.\n\nTwo.\n\nThree."


def test_everyone_gets_a_mind_even_if_the_model_forgot_them():
    text = """**NAME:** Musk
THINKS: Yes
WHY: speed
FIRM: 5 (will not move)
CLASH: Sheldon (always)

NAME: Nobody
THINKS: x

NAME: Sheldon
THINKS: No
FIRM: 9
CLASH: Sheldon"""
    minds = read_minds(text, Occasion(**BASE), PEOPLE)
    assert list(minds) == WHO
    assert minds["musk"]["clash"] == "sheldon" and minds["musk"]["firm"] == 5
    assert minds["sheldon"]["clash"] is None and minds["sheldon"]["firm"] == 3
    assert minds["sadie"]["stance"] == ""


def test_a_long_session_sends_the_newest():
    said = turn(said=[{"by": "musk", "text": f"{i} " + "x" * 90} for i in range(50)]).said
    text = transcript(said, PEOPLE, "Dana", 1000)
    assert text.startswith("(earlier parts left out)") and "Musk: 49 " in text and len(text) < 1200


def test_the_three_requests_work_over_http():
    sent = []

    def handle(request):
        ask = json.loads(request.content)["messages"][-1]["content"]
        sent.append(ask)
        if "Work out in advance" in ask and "the 2 real blocks" in ask:
            text = "NAME: Sheldon\nTHINKS: No\n\nNAME: Sadie\nTHINKS: Maybe"
        elif "Work out in advance" in ask:
            text = "NAME: Musk\nTHINKS: Yes\nTALK: Delete it"
        elif "Write the notes" in ask:
            text = "*Decided*\n- nothing"
        else:
            # Forgets to speak the first time.
            text = "THINK: hm" if len(sent) == 3 else TURN
        token = json.dumps({"choices": [{"delta": {"content": text}}]})
        return httpx.Response(200, text=f"data: {token}\n\ndata: [DONE]\n\n")

    real = httpx.AsyncClient
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            "companion.server.httpx.AsyncClient",
            lambda **kw: real(transport=httpx.MockTransport(handle)),
        )
        route = Route("a", "A", "https://a.test/v1", "m", key_env="KEY")
        app = create_app(Settings((route,), "shared"), {"KEY": "k"}, (ROOT / "personalities",))
    with TestClient(app, base_url="http://127.0.0.1") as client:
        minds = client.post("/api/meeting/prepare", json=BASE).json()["minds"]
        body = {**BASE, "act": "talk", "by": "musk"}
        said = client.post("/api/meeting/turn", json=body).json()
        lines = [{"by": "musk", "text": said["text"]}]
        notes = client.post("/api/meeting/notes", json={**BASE, "said": lines}).json()
        assert client.post("/api/meeting/turn", json={**body, "by": "holmes"}).status_code == 422
        gone = {**body, "who": ["musk", "gone"]}
        assert client.post("/api/meeting/turn", json=gone).status_code == 404
    assert minds["musk"]["title"] == "Delete it"
    assert said["text"].startswith("That breaks")
    assert notes == {"text": "*Decided*\n- nothing"}
    assert minds["sadie"]["stance"] == "Maybe"
    assert len(sent) == 5
