"""The online copy against a real Postgres. Set TALKVERSE_TEST_DB to an empty database to run it."""

import asyncio
import base64
import json
import os
import re
import time

import httpx
import pytest
from fastapi.testclient import TestClient

from companion import clock
from companion.move import Destination, Mover, tidy

pytest.importorskip("psycopg", reason="only installed where the online copy runs")
import psycopg  # noqa: E402

from companion.online import COOKIE, PASSWORD, STAYS, Lock, Shelf, allowed_file, make_app  # noqa: E402
from companion.vault import Vault  # noqa: E402

DB = os.environ.get("TALKVERSE_TEST_DB")
SECRET = "correct horse battery"
JPEG = b"\xff\xd8\xff" + b"0" * 50
SHARED = "0b0f7a52-6d6a-4c43-9d0b-3c1d5a1f7e10"
needs_db = pytest.mark.skipif(not DB, reason="TALKVERSE_TEST_DB is not set")


@pytest.fixture
def empty():
    with psycopg.connect(DB, autocommit=True) as db:
        db.execute("drop table if exists talkverse, talkverse_tries")


def serve(folder, password=SECRET, **more):
    app = make_app({PASSWORD: password, "DATABASE_URL": DB, **more}, folder)
    return TestClient(app, base_url="https://talk.test", follow_redirects=False)


def signed_in(folder):
    client = serve(folder)
    assert client.post("/api/login", json={"password": SECRET}).status_code == 200
    return client


@needs_db
def test_nothing_is_served_without_the_password(empty, tmp_path):
    client = serve(tmp_path)
    routes = set(client.app.openapi()["paths"])
    assert len(routes) > 20
    for path in routes | {"/", "/app.js", "/sync.js", "/index.html", "/sw.js", "/login.html"}:
        if path in ("/login", "/api/login"):
            continue
        path = re.sub(r"\{[^}]*\}", "x", path)
        for method in ("GET", "POST", "PUT", "DELETE"):
            answer = client.request(method, path)
            assert answer.status_code == (401 if path.startswith("/api/") else 303), (method, path)
    assert client.get("/login").status_code == 200
    assert client.get("/manifest.webmanifest").status_code == 200
    assert client.get("//app.js").status_code == 303
    client.cookies.set(COOKIE, f"{int(time.time()) + 99}.{'0' * 64}")
    assert client.get("/api/routes").status_code == 401


@needs_db
def test_signing_in_and_out(empty, tmp_path):
    client = serve(tmp_path)
    assert client.post("/api/login", json={"password": "wrong"}).status_code == 403
    answer = client.post("/api/login", json={"password": SECRET})
    for part in ("HttpOnly", "Secure", "SameSite=Lax", "Path=/"):
        assert part in answer.headers["set-cookie"]
    assert client.get("/").status_code == 200
    assert client.get("/").headers["x-frame-options"] == "DENY"
    client.post("/api/logout")
    assert client.get("/").status_code == 303


@needs_db
def test_guessing_is_stopped_even_with_the_right_password(empty, tmp_path):
    client = serve(tmp_path)
    here = {"x-forwarded-for": "1.2.3.4"}
    for _ in range(8):
        client.post("/api/login", json={"password": "wrong"}, headers=here)
    assert client.post("/api/login", json={"password": SECRET}, headers=here).status_code == 429
    there = {"x-forwarded-for": "5.6.7.8"}
    assert client.post("/api/login", json={"password": SECRET}, headers=there).status_code == 200


@needs_db
def test_other_websites_cannot_use_the_login(empty, tmp_path):
    client = signed_in(tmp_path)
    for headers in (
        {"Origin": "https://evil.test"},
        {"Origin": "null"},
        {"Sec-Fetch-Site": "cross-site"},
    ):
        assert client.post("/api/saved", json={}, headers=headers).status_code == 403
    assert (
        client.post("/api/saved", json={}, headers={"Origin": "https://talk.test"}).status_code
        == 200
    )


def test_a_login_ends_and_cannot_be_changed():
    lock = Lock(SECRET)
    token = lock.pass_for(1000)
    assert lock.until(token, 1000) == 1000 + STAYS
    assert lock.until(token, 1001 + STAYS) is None
    assert lock.until("9" + token, 1000) is None
    assert Lock("another password").until(token, 1000) is None
    for bad in ("", ".", "x.y", "é.é", "1" * 5000):
        assert lock.until(bad, 0) is None


def test_keys_are_closed_with_the_password():
    closed = Lock(SECRET).close("A", "sk-secret")
    assert b"sk-secret" not in closed
    assert Lock(SECRET).open("A", closed) == "sk-secret"
    assert Lock(SECRET).open("B", closed) is None
    assert Lock("another password").open("A", closed) is None


@pytest.mark.parametrize("password, url", [("", "x"), ("short", "x"), (SECRET, "")])
def test_an_unfinished_setup_opens_nothing(tmp_path, password, url):
    client = TestClient(make_app({PASSWORD: password, "DATABASE_URL": url}, tmp_path))
    for path in ("/", "/login", "/api/routes", "/openapi.json"):
        answer = client.get(path)
        assert answer.status_code == 503 and "almost ready" in answer.text


@needs_db
def test_saved_things_are_traded(empty, tmp_path):
    client = signed_in(tmp_path)

    def trade(since=0, *items):
        return client.post("/api/saved", json={"since": since, "items": items}).json()

    first = trade(
        0, {"name": "chats/a", "value": '{"log":["é"]}'}, {"name": "theme", "value": "dark"}
    )
    assert first["written"] == {"chats/a": 1, "theme": 2} and not first["items"]
    assert [i["value"] for i in trade()["items"]] == ['{"log":["é"]}', "dark"]
    # Based on an old one, so it is left alone and the present one comes back.
    trade(2, {"name": "theme", "value": "light", "base": 2})
    lost = trade(3, {"name": "theme", "value": "blue", "base": 2})
    assert lost["written"] == {}
    assert [(i["name"], i["value"], i["rev"]) for i in lost["items"]] == [("theme", "light", 3)]
    trade(3, {"name": "chats/a", "value": None, "base": 1})
    assert trade(3)["items"] == [{"name": "chats/a", "value": None, "rev": 4}]
    bad = {"items": [{"name": "synced", "value": "1"}]}
    assert client.post("/api/saved", json=bad).status_code == 422


@needs_db
def test_a_device_notices_another_database(empty, tmp_path):
    client = signed_in(tmp_path)
    item = {"name": "theme", "value": "dark"}
    answer = client.post("/api/saved", json={"since": 900, "items": [item], "id": ""}).json()
    assert list(answer) == ["other"] and len(answer["other"]) == 36
    body = {"since": 0, "items": [item], "id": answer["other"]}
    assert client.post("/api/saved", json=body).json()["written"] == {"theme": 1}
    assert signed_in(tmp_path / "two").post("/api/saved", json=body).json()["rev"] == 1


@needs_db
def test_much_news_comes_in_pages(empty, tmp_path):
    client = signed_in(tmp_path)
    for name in "abcd":
        item = {"name": f"chats/{name}", "value": '"' + name * 1_400_000 + '"'}
        client.post("/api/saved", json={"since": 2**61, "items": [item]})
    since, pages, names = 0, 0, []
    while True:
        answer = client.post("/api/saved", json={"since": since})
        assert len(answer.content) < 4_500_000
        news = answer.json()
        names += [i["name"] for i in news["items"]]
        since, pages = news["rev"], pages + 1
        if not news["more"]:
            break
    assert names == ["chats/a", "chats/b", "chats/c", "chats/d"] and pages == 2


@needs_db
def test_another_server_has_the_same_contacts_pictures_and_keys(empty, tmp_path):
    one = signed_in(tmp_path / "one")
    new = one.post("/api/personalities", json={"name": "Zed", "speech": "Short."})
    assert new.status_code == 201
    assert (
        one.put("/api/moved/keys", json={"keys": {"GROQ_API_KEY": "gsk_123456789"}}).status_code
        == 204
    )
    two = signed_in(tmp_path / "two")
    people = {p["id"] for p in two.get("/api/personalities").json()["personalities"]}
    assert "zed" in people
    assert next(r for r in two.get("/api/routes").json() if r["id"] == "groq")["configured"]
    two.delete("/api/personalities/zed")
    two.delete("/api/personalities/zed/forever")
    one.put("/api/personalities/nami/back")  # any change looks at the database first
    people = one.get("/api/personalities").json()
    assert "zed" not in {p["id"] for p in people["personalities"] + people["deleted"]}
    assert not (tmp_path / "one/.companion/personalities/zed.toml").exists()
    with psycopg.connect(DB) as db:
        rows = db.execute("select value from talkverse where name like 'key:%'").fetchall()
    assert rows and b"gsk_123456789" not in rows[0][0]


@needs_db
def test_a_new_server_does_not_wait_for_saved_pictures(empty, tmp_path):
    text = base64.b64encode(JPEG).decode()
    new = [{"id": f"{i:012x}", "picture": text, "face": text} for i in range(3)]
    one = signed_in(tmp_path / "one")
    path = "/api/library/nami/several"
    assert one.post(path, json={"pictures": new[:2]}).status_code == 201
    # Sent again after a lost answer, with one more.
    assert one.post(path, json={"pictures": new}).json()["ids"] == [n["id"] for n in new]

    def saved(client):
        people = client.get("/api/personalities").json()["personalities"]
        return next(p for p in people if p["id"] == "nami")["library"]["pictures"]

    two = signed_in(tmp_path / "two")
    assert saved(two) == saved(one) and len(saved(two)) == 3
    here = tmp_path / "two/.companion/pictures/nami/000000000000.jpg"
    assert here.stat().st_size == 0  # it is there, but still only in the database
    answer = two.get(saved(two)[0]["whole"])
    assert answer.content == JPEG and "immutable" in answer.headers["cache-control"]
    assert two.get("/api/library/nami/ffffffffffff/whole").status_code == 404
    assert two.get("/api/library/..%2Fpersonalities/x/whole").status_code == 404

    # A change on the server without the pictures leaves them as they are, also after a restart.
    assert two.put("/api/library/nami/000000000000", json={"note": "hi"}).status_code == 204
    again = signed_in(tmp_path / "two")
    assert again.put("/api/library/nami/000000000001", json={"note": "ho"}).status_code == 204
    assert [one.get(p["whole"]).content for p in saved(one)] == [JPEG] * 3
    vault = Vault(DB)
    keys = {}
    shelf = Shelf(vault, Lock(SECRET), tmp_path / "three", keys)
    shelf.load(True)
    path = tmp_path / "three/pictures/nami/000000000000.jpg"
    shelf.fetch(path)
    before = vault.names("file:"), vault.news("file:", 0).rev
    shelf.save()
    assert path.read_bytes() == JPEG and (vault.names("file:"), vault.news("file:", 0).rev) == before
    assert two.delete("/api/library/nami/000000000000").status_code == 204
    assert one.get("/api/library/nami/000000000000/whole").status_code == 404


@needs_db
def test_a_database_that_refuses_says_why(empty, tmp_path, monkeypatch):
    client = signed_in(tmp_path)

    def failing(text):
        def connect(*_, **__):
            raise psycopg.OperationalError(text)

        monkeypatch.setattr("companion.vault.psycopg.connect", connect)
        monkeypatch.setattr(Vault, "_db", property(lambda _: None, lambda *_: None), raising=False)

    quota = "Your project has exceeded the data transfer quota."
    failing(f"connection to server failed: ERROR:  {quota} - host: 'secret-host', port: None")
    for answer in (
        client.post("/api/library/turn", json={}),
        client.post("/api/saved", json={}),
        client.post("/api/login", json={"password": "wrong"}),
    ):
        assert answer.status_code == 503
        detail = answer.json()["detail"]
        assert quota in detail and "secret-host" not in detail
    failing("connection timeout expired")
    assert "did not answer" in client.post("/api/saved", json={}).json()["detail"]


@needs_db
def test_the_server_has_no_local_model(empty, tmp_path):
    assert not any(r["local"] for r in signed_in(tmp_path).get("/api/routes").json())


@needs_db
def test_sounds(empty, tmp_path):
    client = signed_in(tmp_path)
    path = "/api/sounds/0f8fad5b-d9cb-469f-a165-70867728950e"
    kind = {"Content-Type": "audio/webm;codecs=opus"}
    assert client.put(path, content=b"a\nb", headers=kind).status_code == 204
    answer = client.get(path)
    assert (answer.content, answer.headers["content-type"]) == (b"a\nb", "audio/webm")
    assert (
        client.put(path, content=b"<p>", headers={"Content-Type": "text/html"}).status_code == 422
    )
    client.delete(path)
    assert client.get(path).status_code == 404


@needs_db
def test_a_lost_connection_is_opened_again(empty):
    vault = Vault(DB)
    vault.put({"saved:theme": b"dark"})
    with psycopg.connect(DB, autocommit=True) as db:
        db.execute("select pg_terminate_backend(%s)", (vault._db.info.backend_pid,))
    assert vault.get("saved:theme") == b"dark"


def test_only_files_the_app_makes_are_taken():
    for good in (
        "personalities/zed.toml",
        "pictures/zed/ab-face.jpg",
        "personalities/_voices.json",
    ):
        assert allowed_file(good)
    for bad in ("../x.toml", "personalities/../../x.toml", "/personalities/x.toml", "x.toml", "online.txt",
                "personalities/x.py", "personalities//x.toml", "personalities/a\\b.toml",
                "personalities/_new-x.toml", "a/personalities/x.toml", "personalities/a/b/c.toml"):  # fmt: skip
        assert not allowed_file(bad), bad


def test_the_time_is_the_persons_own():
    clock.ahead.set(330)
    try:
        ahead = clock.now()
        clock.ahead.set(0)
        assert round((ahead - clock.now()).total_seconds() / 60) == 330
    finally:
        clock.ahead.set(None)


# ---- Moving in ----


def mover_to(client, tmp_path):
    folder = tmp_path / "home"
    (folder / "personalities").mkdir(parents=True)
    (folder / "pictures/zed").mkdir(parents=True)
    zed = 'name = "Zed"\nsummary = "New"\nthinking = ["x"]\nspeech = "Short."\n'
    (folder / "personalities/zed.toml").write_text(zed)
    (folder / "pictures/zed/ab-face.jpg").write_bytes(JPEG)
    (folder / "notes.toml").write_text("private")
    mover = Mover(folder / "online.txt", httpx.ASGITransport(client.app))
    mover.has({"GROQ_API_KEY": "gsk_123456789", "FISH_API_KEY": ""}, folder)
    return mover


@needs_db
def test_everything_moves_from_the_computer(empty, tmp_path):
    client = signed_in(tmp_path / "server")
    mover = mover_to(client, tmp_path)

    async def move():
        assert mover.address() is None
        done = await mover.connect(Destination(address="talk.test/x?y", password=SECRET))
        assert done["address"] == "https://talk.test"
        assert done["keys"] == 1
        assert done["first"] == ["personalities/zed.toml"]
        assert done["pictures"] == ["pictures/zed/ab-face.jpg"]
        for name in done["first"] + done["pictures"]:
            await mover.send_file(name)
        with pytest.raises(Exception, match="404"):
            await mover.send_file("notes.toml")
        again = await mover.connect(Destination(address="talk.test", password=SECRET))
        assert again["first"] == again["pictures"] == again["last"] == []
        mover.open_online(True)
        with pytest.raises(Exception, match="not right"):
            await mover.connect(Destination(address="talk.test", password="wrong"))
        await mover.close()

    asyncio.run(move())
    assert mover.address() == "https://talk.test"
    mover.open_online(False)
    assert mover.address() is None
    client.post("/api/library/turn", json={})
    assert "zed" in {p["id"] for p in client.get("/api/personalities").json()["personalities"]}


@needs_db
def test_keys_arrive_unchanged_and_one_typed_in_online_stays(empty, tmp_path):
    client = signed_in(tmp_path / "server")
    sent = {"GROQ_API_KEY": "gsk_from-computer+/=1234", "NVIDIA_API_KEY": "nvapi-from_computer5678"}
    client.put("/api/moved/keys", json={"keys": sent})

    def ends(page):
        return {k["id"]: k["ends"] for k in page.get("/api/route-keys").json() if k["saved"]}

    assert ends(client) == {"groq": "1234", "nvidia": "5678"}
    # There is no way to the service from here, so the key is saved without knowing if it works.
    typed = client.put("/api/route-keys/groq", json={"key": "gsk_typed-in-on-the-phone"}).json()
    assert typed["problem"] and typed["ends"] == "hone"
    client.put("/api/moved/keys", json={"keys": sent})
    assert ends(signed_in(tmp_path / "other")) == {"groq": "hone", "nvidia": "5678"}


@needs_db
def test_pictures_saved_later_on_the_computer_show_online(empty, tmp_path):
    client = signed_in(tmp_path / "server")
    mover = mover_to(client, tmp_path)
    shelf = tmp_path / "home/pictures/zed"

    def save(*ids):
        for id in ids:
            for name in (id, f"{id}-face"):
                (shelf / f"{name}.jpg").write_bytes(JPEG)
        pictures = [{"id": id, "use": "status"} for id in ids]
        (shelf / "library.json").write_text(json.dumps({"pictures": pictures}))

    async def move():
        done = await mover.connect(Destination(address="talk.test", password=SECRET))
        for name in done["first"] + done["pictures"] + done["last"]:
            await mover.send_file(name)
        await mover.close()

    def online():
        client.post("/api/library/turn", json={})
        people = client.get("/api/personalities").json()["personalities"]
        return next(p for p in people if p["id"] == "zed")["library"]["pictures"]

    save("0a")
    asyncio.run(move())
    client.post("/api/library/turn", json={})
    client.put("/api/library/zed/0a", json={"note": "from the phone"})
    save("0a", "0b")
    asyncio.run(move())
    found = online()
    assert [(p["id"], p["note"]) for p in found] == [("0a", "from the phone"), ("0b", "")]
    assert all(client.get(p["whole"]).content == JPEG for p in found)


def test_the_password_only_goes_to_talkverse(tmp_path):
    asked = []

    def other_site(request):
        asked.append(request)
        return httpx.Response(200, text="<title>Something else</title>")

    mover = Mover(tmp_path / "online.txt", httpx.MockTransport(other_site))
    with pytest.raises(Exception, match="not your TalkVerse"):
        asyncio.run(mover.connect(Destination(address="other.test", password=SECRET)))
    assert [r.method for r in asked] == ["GET"]


@pytest.mark.parametrize(
    "bad", ["http://talk.test", "ftp://x", "https://", "https://a@b.test", " "]
)
def test_only_safe_addresses(bad):
    with pytest.raises(Exception, match="address"):
        tidy(bad)


@needs_db
def test_an_old_login_is_renewed_but_not_while_signing_out(empty, tmp_path):
    client = serve(tmp_path)
    old = Lock(SECRET).pass_for(time.time() - 40 * 86_400)
    client.cookies.set(COOKIE, old)
    assert COOKIE in client.get("/").headers["set-cookie"]
    client.cookies.clear()
    client.cookies.set(COOKIE, old)
    assert "Max-Age=0" in client.post("/api/logout").headers["set-cookie"]
    assert len(client.post("/api/logout").headers.get_list("set-cookie")) <= 1


@needs_db
def test_shared_files_are_kept_and_only_download(empty, tmp_path):
    client = signed_in(tmp_path)
    page = b"<script>alert(1)</script>" + b"0" * 4_000_000
    assert client.put(f"/api/files/{SHARED}", content=page).status_code == 204
    assert client.put(f"/api/files/{SHARED}", content=b"0" * 4_300_000).status_code == 413
    answer = serve(tmp_path).get(f"/api/files/{SHARED}")
    assert answer.status_code == 401
    answer = client.get(f"/api/files/{SHARED}")
    assert answer.content == page
    assert answer.headers["content-type"] == "application/octet-stream"
    assert answer.headers["content-disposition"] == "attachment"
    assert client.delete(f"/api/files/{SHARED}").status_code == 204
    assert client.get(f"/api/files/{SHARED}").status_code == 404


@needs_db
def test_a_photo_from_the_phone_reaches_the_look(empty, tmp_path):
    """Without a key for a service it says why. The door must let the picture itself through."""
    page = signed_in(tmp_path)
    photo = {"content": b"\xff\xd8\xff" + b"0" * 900_000, "headers": {"content-type": "image/jpeg"}}
    answer = page.post("/api/see", **photo)
    assert answer.status_code == 502 and "pictures" in answer.json()["reason"]


@needs_db
def test_a_backup_has_pictures_this_server_never_fetched(empty, tmp_path):
    one, text = signed_in(tmp_path / "one"), base64.b64encode(JPEG).decode()
    new = {"id": "0" * 12, "picture": text, "face": text}
    assert one.post("/api/library/nami/several", json={"pictures": [new]}).status_code == 201
    two = signed_in(tmp_path / "two")
    files = {
        name: two.get("/api/backup/file", params={"name": name})
        for name in two.get("/api/backup").json()
    }
    assert f"pictures/nami/{'0' * 12}.jpg" in files
    assert all(answer.status_code == 200 and answer.content for answer in files.values())

    # One that is brought in is also there for the next server.
    with psycopg.connect(DB, autocommit=True) as db:
        db.execute("drop table talkverse, talkverse_tries")
    three = signed_in(tmp_path / "three")
    for name, answer in files.items():
        put = three.put("/api/backup/file", params={"name": name}, content=answer.content)
        assert put.json() == {"added": True}
    four = signed_in(tmp_path / "four")
    assert four.get(f"/api/library/nami/{'0' * 12}/whole").content == JPEG
