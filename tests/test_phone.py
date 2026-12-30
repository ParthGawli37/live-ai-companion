"""The app that runs everything on the phone, and the backup file's half on the server."""

import json
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from companion import backup, phone
from companion.files import allowed_file


@pytest.fixture
def client(tmp_path):
    kept = {}
    keep = lambda name, value: kept.update({name: value}) or True  # noqa: E731
    app = phone.make_app(tmp_path, "secret", {}, keep)
    with TestClient(app, base_url="http://127.0.0.1:18420") as client:
        yield client


def test_only_the_app_itself_gets_in(client):
    for path in ("/", "/api/personalities", "/api/backup"):
        assert client.get(path).status_code == 403
        assert client.get(path, headers={"cookie": "talkverse-app=guess"}).status_code == 403
        assert client.get(path, headers={"cookie": "talkverse-app=secret"}).status_code == 200


def test_there_is_no_model_on_the_phone_and_the_page_keeps_the_chats(client):
    client.cookies.set("talkverse-app", "secret")
    assert not any(route["local"] for route in client.get("/api/routes").json())
    assert client.post("/api/saved", json={}).json() == {"local": True}


def test_a_backup_brings_contacts_and_pictures_to_another_phone(client):
    client.cookies.set("talkverse-app", "secret")

    def put(name, content):
        return client.put("/api/backup/file", params={"name": name}, content=content)

    assert put("personalities/zed.toml", b'name = "Zed"').json() == {"added": True}
    assert put("personalities/zed.toml", b'name = "Other"').json() == {"added": False}
    assert put("pictures/zed/a.jpg", b"\xff\xd8\xff").json() == {"added": True}
    assert put("pictures/zed/library.json", b"{}").json() == {"added": True}
    names = client.get("/api/backup").json()
    assert names[-1] == "pictures/zed/library.json" and "personalities/zed.toml" in names
    found = client.get("/api/backup/file", params={"name": "personalities/zed.toml"})
    assert found.content == b'name = "Zed"'


@pytest.mark.parametrize(
    "name",
    [
        "../x.toml",
        "personalities/../../x.toml",
        "/etc/passwd",
        "keys/a.toml",
        "personalities/a.exe",
        "personalities/.env",
        "pictures/a\\b.jpg",
        "x.toml",
    ],
)
def test_a_backup_cannot_write_anywhere_else(client, name):
    client.cookies.set("talkverse-app", "secret")
    assert not allowed_file(name)
    answer = client.put("/api/backup/file", params={"name": name}, content=b"x")
    assert answer.status_code == 422
    assert client.get("/api/backup/file", params={"name": name}).status_code == 404


def test_the_lists_of_pictures_become_one(tmp_path):
    def shelf(*ids):
        return json.dumps({"pictures": [{"id": id} for id in ids]}).encode()

    path = tmp_path / "library.json"
    path.write_bytes(shelf("a", "b"))
    assert backup._bring(path, "pictures/zed/library.json", shelf("b", "c"))
    assert [p["id"] for p in json.loads(path.read_bytes())["pictures"]] == ["a", "b", "c"]


class NoKeys:
    def names(self):
        return []


def test_a_start_that_took_too_long_can_be_tried_again(tmp_path):
    with pytest.raises(RuntimeError):
        phone.start(str(tmp_path), NoKeys(), wait=0)
    time.sleep(1)
    password = phone.start(str(tmp_path), NoKeys())
    page = httpx.get(
        "http://127.0.0.1:18420/", cookies={"talkverse-app": password}, trust_env=False
    )
    assert page.status_code == 200
