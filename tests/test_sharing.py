"""Pictures and documents, against stand-in services."""

import base64
import io
import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from companion.config import Files, Route, Settings
from companion.keys import CLOUDFLARE_ACCOUNT, CLOUDFLARE_TOKEN, NVIDIA
from companion.making import KINDS, make, safe_formula, tidy_name
from companion.reading import Unreadable, read_words
from companion.server import create_app

REAL = httpx.AsyncClient
JPEG = b"\xff\xd8\xff" + b"0" * 50
PEOPLE = (Path(__file__).parents[1] / "personalities",)
WORDS = "# Trip to Goa\n\nAt *seven*.\n\n- Beach\n\n| What | Cost |\n|---|---|\n| Bus | 900 |\n"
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
        image = base64.b64encode(JPEG).decode()
        return answer or httpx.Response(200, json={"result": {"image": image}})


@pytest.fixture
def app(monkeypatch, tmp_path):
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
            settings, dict(env), (*PEOPLE, tmp_path / "personalities"),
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
    problem = {"code": 4006, "message": "daily free allocation of 10,000 neurons"}
    full = httpx.Response(429, json={"errors": [problem]})
    made = httpx.Response(200, json={"artifacts": [{"base64": base64.b64encode(JPEG).decode()}]})
    both = Services(FINE, cloudflare=full, nvidia=made)
    page = app(both, {**KEYS, NVIDIA: "n"})
    assert page.post("/api/make/picture", json={"about": "x"}).content == JPEG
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


# ---- Pictures for Status ----


def drawing():
    out = io.BytesIO()
    Image.new("RGB", (900, 700), "teal").save(out, "JPEG")
    return out.getvalue()


def save_picture(page, person):
    data = base64.b64encode(drawing()).decode()
    return page.post(f"/api/library/{person}", json={"picture": data, "face": data}).json()["id"]


def post_picture(page, person):
    new = {"personality": person, "text": "The lift knew I was coming."}
    return page.post("/api/make/status-picture", json=new)


def test_a_character_is_drawn_after_a_saved_drawing_in_a_new_scene(app):
    yes = json.dumps({"drawing": True, "suggestive": False})
    services = Services(yes, FINE, FINE)
    page = app(services)
    id = save_picture(page, "sheldon")
    assert post_picture(page, "nobody").status_code == 404
    model = f"/api/library-model/sheldon/{id}"
    assert page.put(model, json={"yes": True}).json() == {"model": True}
    made = post_picture(page, "sheldon").json()
    assert base64.b64decode(made["data"]) == JPEG and "not a photo" in made["shows"]
    assert b"input_image_0" in services.painted[0].content
    system = services.asked[1]["messages"][0]["content"]
    assert "image 0" in system and "new pose" in system
    page.put(model, json={"yes": False})
    post_picture(page, "sheldon")
    assert b"input_image_0" not in services.painted[1].content


def test_a_photo_is_never_worked_from(app):
    for said in ('{"drawing": false, "suggestive": false}', "Looks fine!", '{"drawing": true}'):
        page = app(Services(said))
        id = save_picture(page, "sheldon")
        answer = page.put(f"/api/library-model/sheldon/{id}", json={"yes": True})
        assert answer.status_code == 502 and "does not look like" in answer.json()["reason"]
        shelf = page.get("/api/personalities").json()["personalities"]
        saved = next(p for p in shelf if p["id"] == "sheldon")["library"]["pictures"]
        assert not any(p["model"] for p in saved)


def test_saved_drawings_are_found_by_themselves_and_photos_only_once_looked_at(app):
    drawn = json.dumps({"drawing": True, "suggestive": False})
    photo = json.dumps({"drawing": False, "suggestive": False})
    services = Services(photo, FINE, FINE, drawn, FINE)
    page = app(services)
    save_picture(page, "sheldon")
    assert post_picture(page, "sheldon").status_code == 200
    assert b"input_image_0" not in services.painted[0].content
    post_picture(page, "sheldon")  # the photo is not sent again
    assert len(services.asked) == 3
    save_picture(page, "sheldon")
    post_picture(page, "sheldon")
    assert b"input_image_0" in services.painted[2].content


def test_a_picture_for_the_profile_only_or_switched_off_is_not_looked_at(app):
    services = Services(FINE)
    page = app(services)
    one, two = save_picture(page, "sheldon"), save_picture(page, "sheldon")
    page.put(f"/api/library/sheldon/{one}", json={"use": "profile"})
    page.put(f"/api/library-model/sheldon/{two}", json={"yes": False})
    assert post_picture(page, "sheldon").status_code == 200
    assert len(services.asked) == 1


def test_real_people_only_get_scenes_with_nobody_in_them(app, tmp_path):
    services = Services(FINE)
    page = app(services)
    id = save_picture(page, "sadie")
    assert page.put(f"/api/library-model/sadie/{id}", json={"yes": True}).status_code == 502
    assert not services.asked
    # Even a list that was changed by hand does not get around it.
    note = tmp_path / "pictures" / "sadie" / "library.json"
    note.write_text(note.read_text().replace('"model": false', '"model": true'))
    assert post_picture(page, "sadie").status_code == 200
    assert "show no person at all" in services.asked[0]["messages"][0]["content"]
    assert b"No people and no faces." in services.painted[0].content
    assert b"input_image_0" not in services.painted[0].content


# ---- Chats ----


def ask(page, **more):
    body = {"messages": [{"role": "user", "content": "hi"}], "personality": "sheldon", **more}
    assert page.post("/api/chat", json=body).status_code == 200


def test_people_know_what_they_can_send_and_what_you_shared(app):
    services = Services("ok", "ok", "ok", "ok", "ok")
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
    assert "can't send pictures yet" in services.asked[-1]["messages"][0]["content"]


def test_a_meeting_can_use_a_shared_document(app):
    services = Services("SAY: Then we ask for it back.")
    turn = {
        "kind": "meeting",
        "topic": "The flat",
        "who": ["sheldon", "penny"],
        "act": "talk",
        "by": "penny",
        "files": [{"name": "rent.pdf", "text": "The deposit is 45000"}],
    }
    said = app(services).post("/api/meeting/turn", json=turn)
    assert said.json()["text"] == "Then we ask for it back."
    assert "The deposit is 45000" in services.asked[0]["messages"][0]["content"]


def stream(text):
    data = json.dumps({"choices": [{"delta": {"content": text}}]})
    return httpx.Response(200, text=f"data: {data}\n\ndata: [DONE]\n\n")


def looking(monkeypatch, *replies):
    """Asks two services in turn what a picture shows."""
    asked = []

    def services(request):
        asked.append(request.url.host)
        reply = replies[len(asked) - 1]
        return reply if isinstance(reply, httpx.Response) else stream(reply)

    monkeypatch.setattr(
        "companion.server.httpx.AsyncClient",
        lambda **kwargs: REAL(transport=httpx.MockTransport(services), **kwargs),
    )
    routes = [
        Route(id=i, label=i, base_url=f"http://{i}.test/v1", model="m", picture_model="sees",
              key_env="A_KEY") for i in ("a", "b")
    ]  # fmt: skip
    page = TestClient(
        create_app(Settings(tuple(routes), "be kind"), dict(KEYS), PEOPLE),
        base_url="http://127.0.0.1",
    )
    answer = page.post("/api/see", content=JPEG, headers={"content-type": "image/jpeg"})
    return answer, asked


@pytest.mark.parametrize(
    "first",
    [
        "I'm sorry, but I can't help with identifying people in this image.",
        "I cannot see any image. Please upload it again.",
        "I don't see a picture attached.",
        "Unfortunately, I am unable to view images.",
        "  ",
        httpx.Response(429),
    ],
)
def test_a_model_that_does_not_look_is_followed_by_the_next(monkeypatch, first):
    answer, asked = looking(monkeypatch, first, "Someone smiling, in a blue shirt.")
    assert answer.json() == {"seen": "Someone smiling, in a blue shirt."}
    assert asked == ["a.test", "b.test"]


@pytest.mark.parametrize(
    "seen",
    [
        "A selfie of someone smiling at the camera. I can't tell where it is.",
        "I see a dog on a beach.",
        "A sign that says 'Sorry, we cannot help you'.",
    ],
)
def test_a_real_description_is_kept(monkeypatch, seen):
    answer, asked = looking(monkeypatch, seen)
    assert answer.json() == {"seen": seen} and len(asked) == 1


def test_a_picture_nobody_can_describe_has_a_reason(monkeypatch):
    answer, asked = looking(monkeypatch, "I can't see the image.", "I can't view pictures.")
    assert answer.status_code == 502 and answer.json()["reason"] and len(asked) == 2


def test_a_picture_is_made_small_before_it_is_looked_at(app):
    from random import Random

    noise = Image.frombytes("RGB", (1600, 1200), Random(1).randbytes(1600 * 1200 * 3))
    out = io.BytesIO()
    noise.resize((400, 300)).resize((1600, 1200)).save(out, "JPEG", quality=95)
    services = Services("Noise.")
    app(services).post("/api/see", content=out.getvalue(), headers={"content-type": "image/jpeg"})
    sent = services.asked[0]["messages"][-1]["content"][1]["image_url"]["url"].split(",")[1]
    small = base64.b64decode(sent)
    assert len(small) < len(out.getvalue()) / 3 and max(Image.open(io.BytesIO(small)).size) <= 1280


# ---- Keys of the services ----


def keyed(monkeypatch, good):
    """Two services that take only the key `good`, and a page to change them."""

    def services(request):
        if request.headers["authorization"] != f"Bearer {good}":
            return httpx.Response(401, json={"error": {"message": "Invalid API Key"}})
        return stream("A cat.")

    monkeypatch.setattr(
        "companion.server.httpx.AsyncClient",
        lambda **kwargs: REAL(transport=httpx.MockTransport(services), **kwargs),
    )
    routes = [
        Route(id=i, label=i.upper(), base_url=f"http://{i}.test/v1", model="m",
              picture_model=["one", "two"], key_env=f"{i}_KEY") for i in ("a", "b")
    ]  # fmt: skip
    kept = {}
    made = create_app(
        Settings(tuple(routes), "be kind"), {"a_KEY": "x" * 30, "b_KEY": "y" * 30}, PEOPLE,
        keep_key=lambda name, value: kept.update({name: value}) or True,
    )  # fmt: skip
    return TestClient(made, base_url="http://127.0.0.1"), kept


def test_a_refused_key_is_named_and_can_be_replaced(monkeypatch):
    good = "g" * 26 + "wxyz"
    page, kept = keyed(monkeypatch, good)
    photo = {"content": JPEG, "headers": {"content-type": "image/jpeg"}}
    reason = page.post("/api/see", **photo).json()["reason"]
    assert "A and B refused their keys. Put in new ones in Settings, under Replies" in reason
    assert page.post("/api/route-keys/a/check", json={}).json() == {"problem": "key was refused"}
    assert page.put("/api/route-keys/a", json={"key": "wrong-key-here"}).status_code == 422
    assert not kept
    saved = page.put("/api/route-keys/a", json={"key": f" {good} "})
    assert saved.json()["ends"] == "wxyz" and good not in saved.text
    assert kept == {"a_KEY": good}
    assert page.post("/api/see", **photo).json() == {"seen": "A cat."}  # no rest with the new key
    listed = page.get("/api/route-keys")
    assert [k["saved"] for k in listed.json()] == [True, True] and good not in listed.text
