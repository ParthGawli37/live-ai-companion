"""Pictures and documents, against stand-in services."""

import base64
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from companion.config import Files, Route, Settings
from companion.keys import CLOUDFLARE_ACCOUNT, CLOUDFLARE_TOKEN, NVIDIA
from companion.making import KINDS, make, safe_formula, tidy_name
from companion.reading import Unreadable, read_words
from companion.server import create_app

REAL = httpx.AsyncClient
JPEG = b"\xff\xd8\xff" + b"0" * 50
PEOPLE = (Path(__file__).parents[1] / "personalities",)
WORDS = "# Trip to Goa\n\nWe leave at *seven*.\n\n- Beach\n- Fort\n\n| What | Cost |\n|---|---|\n| Bus | 900 |\n"
FINE = json.dumps({"allowed": True, "reason": "", "prompt": "A lab bench at night, one blue lamp."})
KEYS = {"A_KEY": "a", CLOUDFLARE_ACCOUNT: "a" * 32, CLOUDFLARE_TOKEN: "t" * 40}


class Services:
    """Answers for a chat service and the picture makers. `says` are the chat model's replies."""

    def __init__(self, *says, cloudflare=None, nvidia=None):
        self.says, self.cloudflare, self.nvidia = list(says), cloudflare, nvidia
        self.asked, self.painted = [], []

    def __call__(self, request):
        host = request.url.host
        if host == "a.test":
            self.asked.append(json.loads(request.content))
            text = json.dumps({"choices": [{"delta": {"content": self.says.pop(0)}}]})
            return httpx.Response(200, text=f"data: {text}\n\ndata: [DONE]\n\n")
        self.painted.append(request)
        answer = self.cloudflare if host == "api.cloudflare.com" else self.nvidia
        return answer or httpx.Response(200, json={"result": {"image": base64.b64encode(JPEG).decode()}})


@pytest.fixture
def app(monkeypatch):
    def build(services, env=KEYS, local=False, **files):
        def client(**kwargs):
            return REAL(transport=httpx.MockTransport(services), **kwargs)

        monkeypatch.setattr("companion.server.httpx.AsyncClient", client)
        route = Route(
            id="a", label="A", base_url="http://a.test/v1", model="m", picture_model="sees",
            key_env=None if local else "A_KEY", local=local,
        )  # fmt: skip
        settings = Settings((route,), "be kind", files=Files(**files))
        kept = {}
        made = create_app(
            settings, dict(env), PEOPLE,
            keep_key=lambda name, value: kept.update({name: value}) or True,
        )  # fmt: skip
        page = TestClient(made, base_url="http://127.0.0.1")
        page.kept = kept
        return page

    return build


# ---- Documents ----


@pytest.mark.parametrize("ending", ["pdf", "docx", "pptx", "xlsx", "csv", "html", "md", "txt"])
def test_every_kind_can_be_made_and_read_again(ending):
    source = "What,Cost\nTrip to Goa,900\n" if ending in ("csv", "xlsx") else WORDS
    words = read_words(f"a.{ending}", make(f"a.{ending}", source))
    assert "Trip to Goa" in words and "900" in words


def test_names_and_formulas_are_kept_safe():
    assert tidy_name("../../etc/pass wd.pdf") == ("etc pass wd.pdf", "pdf")
    assert tidy_name("run.exe")[1] in KINDS
    assert safe_formula("=SUM(B2:B9)")
    assert not safe_formula('=HYPERLINK("http://x.test","a")')
    assert not safe_formula("=cmd|' /C calc'!A0")


def test_a_broken_file_says_so():
    for name in ("a.pdf", "a.docx", "a.xlsx"):
        with pytest.raises(Unreadable):
            read_words(name, b"not really")


def test_a_document_is_read(app):
    page = app(Services())
    data = make("a.docx", WORDS)
    kind = {"content-type": "application/octet-stream"}
    answer = page.post("/api/read?name=a.docx", content=data, headers=kind)
    assert "Trip to Goa" in answer.json()["words"]
    assert page.post("/api/read?name=a.docx", content=data).status_code == 415
    broken = page.post("/api/read?name=a.docx", content=b"zz", headers=kind)
    assert broken.status_code == 502 and broken.json()["reason"].endswith(".")


def test_files_stay_under_the_limit(app):
    page = app(Services(), most_mb=1)
    assert page.get("/api/sharing").json()["most"] == 1_000_000
    kind = {"content-type": "application/octet-stream"}
    answer = page.post("/api/read?name=a.txt", content=b"a" * 1_000_001, headers=kind)
    assert answer.status_code == 413
    assert Files().most_mb * 1_000_000 < 4_500_000  # what Vercel takes in one request


def test_someone_writes_a_document_as_themselves(app):
    services = Services(WORDS)
    page = app(services)
    answer = page.post(
        "/api/make/document",
        json={
            "name": "goa.docx",
            "about": "our plan",
            "personality": "sheldon",
            "messages": [{"role": "user", "content": "we have 5000 rupees"}],
            "files": [{"name": "bus.pdf", "text": "Bus at seven"}],
        },
    ).json()
    assert answer["name"] == "goa.docx"
    assert "Trip to Goa" in read_words("goa.docx", base64.b64decode(answer["data"]))
    asked = json.dumps(services.asked[0])
    for part in ("Sheldon", "we have 5000 rupees", "Bus at seven", "our plan"):
        assert part in asked


# ---- Pictures ----


def test_a_picture_is_looked_at_by_a_model_that_can_see(app):
    services = Services("A dog.")
    answer = app(services).post(
        "/api/see?note=which breed", content=JPEG, headers={"content-type": "image/jpeg"}
    )
    assert answer.json() == {"seen": "A dog."}
    assert services.asked[0]["model"] == "sees"
    content = services.asked[0]["messages"][-1]["content"]
    assert "which breed" in json.dumps(content) and "data:image/jpeg;base64," in json.dumps(content)


def test_a_picture_is_checked_and_then_made(app):
    services = Services(FINE)
    answer = app(services).post("/api/make/picture", json={"about": "my lab"})
    assert answer.content == JPEG and answer.headers["content-type"] == "image/jpeg"
    assert b"one blue lamp" in services.painted[0].content


@pytest.mark.parametrize(
    "said",
    [
        json.dumps({"allowed": False, "reason": "shows a real person", "prompt": ""}),
        "Sure, here is a picture!",
        '{"prompt": "a cat"}',
        json.dumps({"allowed": "true", "prompt": "a cat"}),
        json.dumps({"allowed": True, "prompt": "Elon Musk on a horse"}),
    ],
)
def test_no_picture_without_a_clear_yes(app, said):
    services = Services(said)
    assert app(services).post("/api/make/picture", json={"about": "x"}).status_code == 502
    assert not services.painted


def test_nvidia_steps_in_and_the_free_limit_is_explained(app):
    full = httpx.Response(429, json={"errors": [{"code": 4006, "message": "daily free allocation of 10,000 neurons"}]})
    made = httpx.Response(200, json={"artifacts": [{"base64": base64.b64encode(JPEG).decode()}]})
    both = Services(FINE, cloudflare=full, nvidia=made)
    assert app(both, {**KEYS, NVIDIA: "n"}).post("/api/make/picture", json={"about": "x"}).content == JPEG
    alone = app(Services(FINE, cloudflare=full)).post("/api/make/picture", json={"about": "x"})
    assert "tomorrow" in alone.json()["reason"]


def test_this_computer_only_means_no_pictures_go_out(app):
    services = Services()
    page = app(services, local=True)
    assert page.post("/api/make/picture", json={"about": "x", "route": "a"}).status_code == 502
    assert not services.asked and not services.painted


def test_the_picture_key(app):
    services = Services(cloudflare=httpx.Response(200, json={"result": []}))
    page = app(services, {"A_KEY": "a"})
    assert page.get("/api/sharing").json()["cloudflare"] is False
    assert page.put("/api/picture-key", json={"account": "x", "token": "t" * 40}).status_code == 502
    saved = page.put("/api/picture-key", json={"account": "a" * 32, "token": "t" * 40})
    assert saved.json()["cloudflare"] is True and "t" * 40 not in saved.text
    assert page.kept[CLOUDFLARE_TOKEN] == "t" * 40
    assert page.delete("/api/picture-key").json()["cloudflare"] is False
    refused = app(Services(cloudflare=httpx.Response(403)), {"A_KEY": "a"})
    answer = refused.put("/api/picture-key", json={"account": "a" * 32, "token": "t" * 40})
    assert answer.status_code == 502 and not refused.kept


# ---- Chats ----


def ask(page, **more):
    body = {"messages": [{"role": "user", "content": "hi"}], "personality": "sheldon", **more}
    assert page.post("/api/chat", json=body).status_code == 200


def test_people_know_what_they_can_send_and_what_you_shared(app):
    services = Services("ok", "ok", "ok", "ok")
    page = app(services)
    ask(page, share=True, files=[{"name": "rent.pdf", "text": "The deposit is 45000"}])
    system = services.asked[0]["messages"][0]["content"]
    assert "[picture]" in system and "[file name.ending]" in system
    assert "The deposit is 45000" in system
    ask(page, share=True, call=True)
    assert "[picture]" not in services.asked[1]["messages"][0]["content"]
    ask(page, share=True, personality=None, group=["sheldon", "penny"])
    assert "[file name.ending]" in services.asked[2]["messages"][0]["content"]
    without = app(services, {"A_KEY": "a"})
    ask(without, share=True)
    assert "can't send pictures yet" in services.asked[3]["messages"][0]["content"]
