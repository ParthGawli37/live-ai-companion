import json
import subprocess

import pytest
from fastapi import HTTPException

from companion.github import AGAIN, Copy, GitHub, Item, Public, Shown, Start, Trade, explain, plan, tidy
from companion.github_phone import PhoneCopy
from companion.personalities import read_all

KEY = "gsk_abcdefgh12345678"
ID = "0b0e8f0e-1111-4222-8333-444455556666"
PERSON = 'name = "{}"\nsummary = "A friend"\nthinking = ["x"]\nspeech = "Plain"\nvoice_id = "v1"\n'

MAKE = {}  # the Git of a computer, or what the phone has instead


@pytest.fixture(params=["git", "phone"])
def site(tmp_path, request):
    def repository(name):
        new = ["git", "init", "-q", "-b", "main", "--bare", tmp_path / f"{name}.git"]
        subprocess.run(new, check=True)

    (tmp_path / "me").mkdir()
    repository("me/private")
    repository("me/list")
    MAKE["copy"] = Copy if request.param == "git" else lambda at: PhoneCopy(at, lambda: "")
    return tmp_path


def computer(site, name, public=lambda _: False):
    people = site / name / "personalities"
    people.mkdir(parents=True, exist_ok=True)
    return GitHub((people,), {"GROQ": KEY}, url=str(site / "{}.git"), public=public, **MAKE)


def begin(one):
    return one.start(Start(address="me/private"))["run"]


def show(site, path, name="private"):
    git = ["git", "-C", site / "me" / f"{name}.git", "show", f"HEAD:{path}"]
    return subprocess.run(git, check=True, capture_output=True).stdout


def files(site, name="private"):
    git = ["git", "-C", site / "me" / f"{name}.git", "ls-tree", "-r", "--name-only", "HEAD"]
    return subprocess.run(git, check=True, capture_output=True, text=True).stdout.split()


def test_another_computer_gets_everything(site):
    a, b = computer(site, "a"), computer(site, "b")
    (site / "a/personalities/zed.toml").write_text(PERSON.format("Zed"))
    run = begin(a)
    chat = json.dumps({"log": [{"text": f"my key is {KEY}", "voice": ID}]})
    items = [Item(name="chats/zed", value=chat), Item(name="theme", value="dark")]
    assert a.saved(run, Trade(items=items))["written"] == {"chats/zed": 1, "theme": 2}
    a.keep(run, "sounds", ID, b"sound", "audio/webm")
    a.keep(run, "shared", ID[:-1] + "0", b"nobody uses this")
    a.finish(run)

    assert show(site, "saved/theme.json") == b"dark"
    assert "shared/" + ID[:-1] + "0" not in files(site)
    log = subprocess.run(
        ["git", "-C", site / "me/private.git", "log", "-p", "--all"], capture_output=True
    ).stdout
    assert KEY.encode() not in log and b"[key removed]" in log

    run = begin(b)
    news = {i["name"]: i["value"] for i in b.saved(run, Trade())["items"]}
    assert news["theme"] == "dark"
    done = b.finish(run)
    assert done["arrived"] and done["sounds"] == [ID]
    assert b.one("sounds", ID).media_type == "audio/webm"
    assert read_all((site / "b/personalities",))[0]["zed"].name == "Zed"


def test_deleting_and_changing_travel_both_ways(site):
    a, b = computer(site, "a"), computer(site, "b")
    for id in ("one", "two"):
        (site / f"a/personalities/{id}.toml").write_text(PERSON.format(id))
    for each in (a, b):
        each.finish(begin(each))
    (site / "a/personalities/one.toml").unlink()
    (site / "b/personalities/two.toml").write_text(PERSON.format("new"))
    for each in (a, b, a):
        each.finish(begin(each))
    for name in "ab":
        assert not (site / name / "personalities/one.toml").exists()
        assert "new" in (site / name / "personalities/two.toml").read_text()


def test_nothing_new_makes_no_new_version(site):
    a = computer(site, "a")
    a.finish(begin(a))
    count = ["git", "-C", site / "me/private.git", "rev-list", "--count", "HEAD"]
    a.finish(begin(a))
    assert subprocess.run(count, capture_output=True, text=True).stdout.strip() == "1"


def test_a_faster_computer_makes_this_one_start_over(site):
    a, b = computer(site, "a"), computer(site, "b")
    a.finish(begin(a))
    (site / "a/personalities/one.toml").write_text(PERSON.format("One"))
    slow = begin(a)
    fast = begin(b)
    b.saved(fast, Trade(items=[Item(name="theme", value="dark")]))
    b.finish(fast)
    with pytest.raises(HTTPException) as stopped:
        a.finish(slow)
    assert stopped.value.status_code == AGAIN
    a.finish(begin(a))
    assert {"saved/theme.json", "folder/personalities/one.toml"} <= set(files(site))


def test_only_one_window_syncs(site):
    a = computer(site, "a")
    first = begin(a)
    begin(a)
    with pytest.raises(HTTPException):
        a.finish(first)


def test_a_public_repository_gets_nothing(site):
    a = computer(site, "a", public=lambda _: True)
    with pytest.raises(HTTPException, match="public"):
        begin(a)
    assert not (site / "a/github").exists()


def test_a_repository_with_other_things_is_left_alone(site):
    subprocess.run(["git", "clone", "-q", site / "me/private.git", site / "w"], capture_output=True)
    (site / "w/main.py").write_text("x")
    git = ["git", "-C", site / "w", "-c", "user.name=x", "-c", "user.email=x@x"]
    subprocess.run([*git, "add", "."], check=True)
    subprocess.run([*git, "commit", "-qm", "x"], check=True)
    subprocess.run([*git, "push", "-q", "origin", "HEAD"], check=True)
    with pytest.raises(HTTPException, match="other things"):
        begin(computer(site, "a"))


def test_a_key_in_a_contact_stops_it(site):
    a = computer(site, "a")
    (site / "a/personalities/one.toml").write_text(PERSON.format("One") + f"# {KEY}\n")
    with pytest.raises(HTTPException, match="API keys"):
        a.finish(begin(a))


def test_the_public_list_has_only_what_was_chosen(site):
    a = computer(site, "a", public=lambda name: name == "me/list")
    for id in ("one", "two"):
        (site / f"a/personalities/{id}.toml").write_text(PERSON.format(id.title()))
    a.finish(begin(a))
    done = a.publish(Public(address="me/list", people=[Shown(id="one", level=4)]))
    assert done["people"] == 1 and done["public"]
    assert files(site, "list") == ["README.md", "about.json", "contacts.json"]
    rows = json.loads(show(site, "contacts.json", "list"))
    assert rows == [{"name": "One", "about": "A friend", "level": 4}]
    with pytest.raises(HTTPException, match="private copy"):
        a.publish(Public(address="me/private", people=[Shown(id="one")]))
    with pytest.raises(HTTPException, match="public|private"):
        a.start(Start(address="me/list"))


def test_pictures_saved_on_both_stay():
    here = {"pictures/z/library.json": "a2", "pictures/z/1.jpg": "p"}
    there = {"pictures/z/library.json": "b2"}
    base = {"pictures/z/library.json": "a1", "pictures/z/1.jpg": "p"}
    acts = plan(here, there, base)
    assert acts == {"pictures/z/library.json": "join", "pictures/z/1.jpg": "send"}


@pytest.mark.parametrize("bad", ["", "https://evil.com/a/b", "a", "a/..", "--pack=x/y", "a/b/c"])
def test_only_github_addresses(bad):
    with pytest.raises(HTTPException):
        tidy(bad)
    assert tidy("https://github.com/me/x.git") == tidy("github.com/me/x") == "me/x"


def test_reasons_are_plain():
    said = {
        "remote: Repository not found.\nfatal: repository 'x' not found": "no such repository",
        "unable to access 'x': The requested URL returned error: 403": "may not write",
        "fatal: could not read Username: terminal prompts disabled": "not signed in",
        "unable to access 'x': Could not resolve host: github.com": "did not answer",
    }
    for text, words in said.items():
        assert words in explain(text).detail
