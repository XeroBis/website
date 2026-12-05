"""Transfer: files and texts, quota, scoping, orphan sweep."""

import uuid

import pytest
from fastapi.testclient import TestClient

import app
from core import database
from core.config import settings
from core.security import CSRF_COOKIE
from domains.tools import transfer, transfer_storage
from domains.tools.models import TransferFile
from tests.conftest import login, make_user

URL = "/api/tools/transfer"


@pytest.fixture(autouse=True)
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "tools_data_dir", str(tmp_path))
    return tmp_path


def _client(email: str, apps=("tools",)) -> TestClient:
    make_user(email=email, apps=apps)
    c = TestClient(app.app)
    c.__enter__()
    assert login(c, email=email).status_code == 200
    c.headers["x-csrf-token"] = c.cookies.get(CSRF_COOKIE)
    return c


@pytest.fixture
def client():
    c = _client("alice@example.com")
    yield c
    c.__exit__(None, None, None)


@pytest.fixture
def other():
    c = _client("bob@example.com")
    yield c
    c.__exit__(None, None, None)


def _upload(c, name="notes.txt", body=b"hello", content_type="text/plain"):
    return c.post(
        f"{URL}/files",
        params={"name": name},
        content=body,
        headers={"content-type": content_type},
    )


def _disk(data_dir):
    return sorted(
        p.relative_to(data_dir).as_posix() for p in data_dir.rglob("*") if p.is_file()
    )


def test_needs_the_tools_app():
    c = _client("carol@example.com", apps=("media",))
    try:
        assert c.get(URL).status_code == 403
        assert _upload(c).status_code == 403
    finally:
        c.__exit__(None, None, None)
    with TestClient(app.app) as anon:
        assert anon.get(URL).status_code == 401


def test_upload_list_download_delete(client, data_dir):
    r = _upload(client, name="C:\\Users\\me\\Résumé final.pdf", body=b"%PDF-1")
    assert r.status_code == 201, r.text
    f = r.json()
    assert (f["kind"], f["name"], f["size"], f["content_type"]) == (
        "file",
        "Résumé final.pdf",
        6,
        "text/plain",
    )
    files = _disk(data_dir)
    assert len(files) == 1 and files[0].startswith("transfer/")

    listing = client.get(URL).json()
    assert listing["used"] == 6
    assert listing["quota"] == 5 * 1024**3
    assert [i["id"] for i in listing["items"]] == [f["id"]]

    r = client.get(f"{URL}/files/{f['id']}")
    assert r.status_code == 200
    assert r.content == b"%PDF-1"
    assert r.headers["content-type"] == "application/octet-stream"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["content-disposition"].startswith("attachment; filename*=utf-8''")

    assert client.delete(f"{URL}/files/{f['id']}").status_code == 204
    assert client.get(f"{URL}/files/{f['id']}").status_code == 404
    assert _disk(data_dir) == []
    assert client.get(URL).json()["used"] == 0


def test_html_is_never_served_inline(client):
    f = _upload(
        client, name="x.html", body=b"<script>1</script>", content_type="text/html"
    ).json()
    r = client.get(f"{URL}/files/{f['id']}")
    assert r.headers["content-type"] == "application/octet-stream"
    assert r.headers["content-disposition"] == 'attachment; filename="x.html"'


def test_missing_type_defaults(client):
    r = client.post(f"{URL}/files", params={"name": "a.bin"}, content=b"\x00")
    assert r.json()["content_type"] == "application/octet-stream"


@pytest.mark.parametrize("name", ["", "   ", "dir/", "..", "\x00\x07"])
def test_name_needed(client, name):
    assert _upload(client, name=name).status_code == 400


def test_long_name_keeps_its_extension():
    name = transfer_storage.clean_name("a" * 300 + ".jpeg")
    assert len(name) == 255 and name.endswith(".jpeg")


def test_empty_file_refused(client, data_dir):
    assert _upload(client, body=b"").status_code == 400
    assert _disk(data_dir) == []


def test_size_limit(client, data_dir, monkeypatch):
    monkeypatch.setattr(transfer, "MAX_FILE", 4)
    assert _upload(client, body=b"12345").status_code == 413
    assert _upload(client, body=b"1234").status_code == 201
    assert client.get(URL).json()["used"] == 4
    assert len(_disk(data_dir)) == 1


def test_quota(client, other, data_dir, monkeypatch):
    monkeypatch.setattr(transfer, "QUOTA", 10)
    assert _upload(client, body=b"x" * 8).status_code == 201
    r = _upload(client, body=b"x" * 3)
    assert r.status_code == 409
    assert _upload(client, body=b"x" * 2).status_code == 201
    # Per user: bob still has room.
    assert _upload(other, body=b"x" * 10).status_code == 201
    assert len(_disk(data_dir)) == 3


def test_snippets(client):
    assert client.post(f"{URL}/snippets", json={"text": "   "}).status_code == 422
    assert (
        client.post(f"{URL}/snippets", json={"text": "x" * 20_001}).status_code == 422
    )
    r = client.post(f"{URL}/snippets", json={"text": "  https://example.com\n"})
    assert r.status_code == 201, r.text
    s = r.json()
    assert (s["kind"], s["text"]) == ("snippet", "  https://example.com\n")
    f = _upload(client).json()
    # Newest first, both kinds together.
    assert [(i["kind"], i["id"]) for i in client.get(URL).json()["items"]] == [
        ("file", f["id"]),
        ("snippet", s["id"]),
    ]
    assert client.delete(f"{URL}/snippets/{s['id']}").status_code == 204
    assert client.delete(f"{URL}/snippets/{s['id']}").status_code == 404


def test_only_own_rows(client, other):
    f = _upload(client).json()
    s = client.post(f"{URL}/snippets", json={"text": "hi"}).json()
    assert other.get(URL).json()["items"] == []
    assert other.get(f"{URL}/files/{f['id']}").status_code == 404
    assert other.delete(f"{URL}/files/{f['id']}").status_code == 404
    assert other.delete(f"{URL}/snippets/{s['id']}").status_code == 404
    assert client.get(f"{URL}/files/{f['id']}").status_code == 200


def test_needs_csrf(client):
    del client.headers["x-csrf-token"]
    assert _upload(client).status_code == 403
    assert client.post(f"{URL}/snippets", json={"text": "hi"}).status_code == 403


def test_missing_file_on_disk_is_404(client, data_dir):
    f = _upload(client).json()
    for p in data_dir.rglob("*"):
        if p.is_file():
            p.unlink()
    assert client.get(f"{URL}/files/{f['id']}").status_code == 404


def test_sweep_removes_orphans_and_partials(client, data_dir):
    f = _upload(client).json()
    kept = _disk(data_dir)
    user_folder = (data_dir / kept[0]).parent
    (user_folder / ".upload-abc").write_bytes(b"partial")
    (user_folder / str(uuid.uuid4())).write_bytes(b"orphan")
    gone = data_dir / "transfer" / "999"
    gone.mkdir()
    (gone / str(uuid.uuid4())).write_bytes(b"deleted account")

    assert transfer_storage.sweep_orphans() == 3
    assert _disk(data_dir) == kept
    assert not gone.exists()
    with database.SessionLocal() as db:
        assert db.get(TransferFile, f["id"]) is not None


def test_sweep_without_folder(data_dir):
    assert transfer_storage.sweep_orphans() == 0
