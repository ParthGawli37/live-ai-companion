"""Sharing over Wi-Fi: only the paired computer gets in, and parcels go both ways."""

import asyncio
import hashlib
import socket

import httpx
import pytest
from fastapi import HTTPException

from companion import phone, wifi
from companion.wifi import Find, Host, Visitor, _sign

SECRET, OTHER = "ab" * 32, "cd" * 32
PARCEL = "0" * 31 + "1"


@pytest.fixture
def port():
    with socket.socket() as line:
        line.bind(("127.0.0.1", 0))
        return line.getsockname()[1]


@pytest.fixture(autouse=True)
def this_computer_is_a_home(monkeypatch):
    real = wifi.at_home
    monkeypatch.setattr(wifi, "at_home", lambda a: a == "127.0.0.1" or real(a))


def both(tmp_path, port, act):
    async def run():
        host = Host(tmp_path / "shelves", lambda: ["127.0.0.1"], port)
        visitor = Visitor(lambda: ["127.0.0.9"], port)
        await host.open(SECRET)
        for _ in range(100):
            if host._server and host._server.started:
                break
            await asyncio.sleep(0.02)
        try:
            await act(host, visitor)
        finally:
            await host.close()

    asyncio.run(run())


def test_only_addresses_at_home():
    good = ["192.168.1.7", "10.0.0.3", "172.20.1.1"]
    bad = ["8.8.8.8", "127.0.0.2", "169.254.1.1", "fe80::1", "0.0.0.0", "evil.example", ""]
    assert all(wifi.at_home(a) for a in good)
    assert not any(wifi.at_home(a) for a in bad)


def test_a_parcel_goes_both_ways(tmp_path, port):
    async def act(host, visitor):
        assert await visitor.find(Find(secret=SECRET, end="0.1")) == "127.0.0.1"
        ask = lambda *a: visitor.ask(*a, "application/octet-stream")  # noqa: E731
        way = f"/shelves/phone/{PARCEL}"
        assert (await ask("PUT", f"{way}/0", b"one")).status_code == 204
        early = await visitor.ask("POST", way, b'{"pieces": 2}', "application/json")
        assert early.status_code == 409 and host.shelves.state()["waiting"] == {}
        await ask("PUT", f"{way}/1", b"two")
        done = await visitor.ask("POST", way, b'{"pieces": 2}', "application/json")
        assert done.status_code == 204
        assert host.shelves.state()["waiting"] == {"phone": {"id": PARCEL, "pieces": 2}}
        assert [host.shelves.get("phone", PARCEL, n) for n in (0, 1)] == [b"one", b"two"]
        host.shelves.take("phone", PARCEL)
        assert (await ask("GET", "/shelves", b"")).json()["taken"] == {"phone": PARCEL}
        assert not list((tmp_path / "shelves").rglob("*-0"))

        host.shelves.put("computer", PARCEL, 0, b"back")
        host.shelves.finish("computer", PARCEL, 1)
        assert (await ask("GET", f"/shelves/computer/{PARCEL}/0", b"")).content == b"back"
        assert (await ask("DELETE", f"/shelves/computer/{PARCEL}", b"")).status_code == 204
        assert host.shelves.state()["waiting"] == {} and host.visited()

    both(tmp_path, port, act)


def test_nobody_else_gets_in(tmp_path, port):
    async def act(host, visitor):
        with pytest.raises(HTTPException):
            await visitor.find(Find(secret=OTHER, end="0.1"))
        host.shelves.put("computer", PARCEL, 0, b"x")
        host.shelves.finish("computer", PARCEL, 1)
        empty = hashlib.sha256(b"").hexdigest()
        async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", trust_env=False) as any_:
            hello = (await any_.get("/hello", params={"ask": "1" * 32})).json()
            assert SECRET not in str(hello)
            path = f"/shelves/computer/{PARCEL}/0"
            wrong = {"x-content": empty, "x-sign": _sign(OTHER, hello["visit"], "GET", path, empty)}
            for headers in ({}, wrong):
                for method in ("GET", "PUT", "DELETE"):
                    answer = await any_.request(method, path, headers=headers)
                    assert answer.status_code == 401 and b"x" != answer.content
            # A signed request is only good for exactly what was signed.
            right = {
                "x-content": empty,
                "x-sign": _sign(SECRET, hello["visit"], "GET", path, empty),
            }
            assert (await any_.get(path, headers=right)).content == b"x"
            assert (await any_.delete(path[:-2], headers=right)).status_code == 401
            changed = {
                "x-content": empty,
                "x-sign": _sign(SECRET, hello["visit"], "PUT", path, empty),
            }
            assert (await any_.put(path, headers=changed, content=b"y")).status_code == 401
            await host.close()
            await host.open(SECRET)
            await asyncio.sleep(0.3)
            assert (await any_.get(path, headers=right)).status_code == 401  # another visit

    both(tmp_path, port, act)


def test_the_computer_finds_its_way_back_and_notices_when_the_phone_leaves(tmp_path, port):
    async def act(host, visitor):
        await visitor.find(Find(secret=SECRET, address="127.0.0.1"))
        await host.close()
        with pytest.raises(HTTPException, match="does not answer"):
            await visitor.ask("GET", "/shelves", b"", "application/json")
        await host.open(SECRET)
        await asyncio.sleep(0.3)
        assert (await visitor.ask("GET", "/shelves", b"", "application/json")).status_code == 200

    both(tmp_path, port, act)


def test_the_whole_home_is_asked_when_the_phone_has_another_address(tmp_path, port):
    async def act(host, visitor):
        elsewhere = {"secret": SECRET, "address": "192.168.77.5"}
        with pytest.raises(HTTPException):
            await visitor.find(Find(**elsewhere, wide=False))
        assert await visitor.find(Find(**elsewhere)) == "127.0.0.1"

    both(tmp_path, port, act)


def test_no_wifi_is_said_plainly(tmp_path):
    host = Host(tmp_path / "shelves", lambda: ["100.70.1.2", "8.8.8.8"])
    with pytest.raises(HTTPException, match="not on Wi-Fi"):
        asyncio.run(host.open(SECRET))


def test_the_phone_still_finds_its_address_when_java_does_not_help(monkeypatch):
    monkeypatch.setattr(phone, "own_addresses", lambda: ["192.168.1.9"])
    assert phone.home_addresses() == ["192.168.1.9"]  # there is no Java here at all
    monkeypatch.setattr(phone, "wifi_addresses", lambda: ["192.168.43.1"])
    assert phone.home_addresses() == ["192.168.43.1"]
    monkeypatch.setattr(phone, "wifi_addresses", list)
    assert phone.home_addresses() == []  # no Wi-Fi, and mobile data does not count
