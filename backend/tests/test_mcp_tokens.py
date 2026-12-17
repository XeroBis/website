"""MCP access: the admin grant, personal tokens (/api/auth/mcp), bearer auth."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete

from core.database import SessionLocal
from core.deps import require_mcp_token
from core.mcp_catalog import TOOLS
from core.mcp_tokens import MAX_ACTIVE_TOKENS, McpAccess, hash_token
from core.models import McpToken, UserApp
from tests.conftest import csrf, login, make_user

TOKENS = "/api/auth/mcp/tokens"
TOOLS_URL = "/api/auth/mcp/tools"


@pytest.fixture
def mcp_user(client):
    """Logged in, with the MCP grant and the media app."""
    user = make_user(apps=("media", "mcp"))
    login(client)
    return user


def create(client, label="Laptop", scopes=None):
    return client.post(
        TOKENS,
        json={"label": label, "scopes": scopes or {"media": "read"}},
        headers=csrf(client),
    )


def stored_token(token_id: int) -> McpToken:
    with SessionLocal() as session:
        return session.get(McpToken, token_id)


def set_token(token_id: int, **values) -> None:
    with SessionLocal() as session:
        row = session.get(McpToken, token_id)
        for name, value in values.items():
            setattr(row, name, value)
        session.commit()


# ── the grant ────────────────────────────────────────────────────────────────


@pytest.fixture
def admin(client):
    make_user(email="admin@example.com", pseudo="Boss", is_admin=True)
    login(client, email="admin@example.com")
    return client


def set_mcp(client, user_id, enabled):
    return client.put(
        f"/api/auth/users/{user_id}/mcp",
        json={"enabled": enabled},
        headers=csrf(client),
    )


def test_me_says_whether_the_user_has_mcp(client, user):
    login(client)
    assert client.get("/api/auth/me").json()["mcp"] is False


def test_admins_always_have_mcp(admin):
    assert admin.get("/api/auth/me").json()["mcp"] is True


def test_admin_grants_and_removes_mcp(admin, user):
    r = set_mcp(admin, user.id, True)
    assert r.status_code == 200
    assert r.json()["mcp"] is True
    assert r.json()["apps"] == []
    assert set_mcp(admin, user.id, False).json()["mcp"] is False


def test_setting_apps_keeps_the_mcp_grant(admin, user):
    set_mcp(admin, user.id, True)
    r = admin.put(
        f"/api/auth/users/{user.id}/apps",
        json={"apps": ["media"]},
        headers=csrf(admin),
    )
    assert r.json()["apps"] == ["media"]
    assert r.json()["mcp"] is True


def test_setting_mcp_keeps_the_app_grants(admin):
    user = make_user(apps=("cards",))
    assert set_mcp(admin, user.id, True).json()["apps"] == ["cards"]


def test_apps_cannot_grant_mcp(admin, user):
    r = admin.put(
        f"/api/auth/users/{user.id}/apps",
        json={"apps": ["mcp"]},
        headers=csrf(admin),
    )
    assert r.status_code == 422


def test_only_admins_set_mcp(client, user):
    login(client)
    assert set_mcp(client, user.id, True).status_code == 403


def test_set_mcp_unknown_user_is_404(admin):
    assert set_mcp(admin, 999999, True).status_code == 404


# ── token API access ─────────────────────────────────────────────────────────


@pytest.mark.parametrize("url", [TOKENS, TOOLS_URL])
def test_token_api_anonymous_is_401(client, url):
    assert client.get(url).status_code == 401


@pytest.mark.parametrize("url", [TOKENS, TOOLS_URL])
def test_token_api_without_mcp_grant_is_403(client, url):
    make_user(apps=("media",))
    login(client)
    assert client.get(url).status_code == 403


def test_create_without_csrf_is_403(client, mcp_user):
    r = client.post(TOKENS, json={"label": "x", "scopes": {"media": "read"}})
    assert r.status_code == 403


# ── creating, listing, revoking ──────────────────────────────────────────────


def test_create_returns_the_token_once_and_stores_its_hash(client, mcp_user):
    r = create(client, label="  Work laptop  ")
    assert r.status_code == 201
    body = r.json()
    token = body["token"]
    assert token.startswith("abm_")
    assert body["label"] == "Work laptop"
    assert body["scopes"] == {"media": "read"}
    assert body["last_used_at"] is None
    expires = datetime.fromisoformat(body["expires_at"])
    created = datetime.fromisoformat(body["created_at"])
    assert (
        timedelta(days=29, hours=23) < expires - created < timedelta(days=30, seconds=5)
    )

    row = stored_token(body["id"])
    assert row.token_hash == hash_token(token)
    assert token not in row.token_hash
    listed = client.get(TOKENS).json()
    assert [t["id"] for t in listed] == [body["id"]]
    assert "token" not in listed[0]
    assert "token_hash" not in listed[0]


def test_list_is_newest_first_and_only_mine(client, mcp_user):
    first = create(client, label="one").json()["id"]
    second = create(client, label="two").json()["id"]
    other = make_user(email="other@example.com", apps=("media", "mcp"))
    with SessionLocal() as session:
        session.add(
            McpToken(
                user_id=other.id,
                label="theirs",
                token_hash="x",
                scopes={"media": "read"},
                expires_at=datetime.now(UTC) + timedelta(days=1),
            )
        )
        session.commit()
    assert [t["id"] for t in client.get(TOKENS).json()] == [second, first]


@pytest.mark.parametrize("label", ["", "   ", "x" * 51])
def test_label_is_1_to_50_chars(client, mcp_user, label):
    assert create(client, label=label).status_code == 422


def test_at_least_one_scope(client, mcp_user):
    r = client.post(TOKENS, json={"label": "x", "scopes": {}}, headers=csrf(client))
    assert r.status_code == 422


@pytest.mark.parametrize(
    "scopes",
    [
        {"cards": "read"},  # no grant (and no tools)
        {"workout": "read"},  # no grant
        {"auth": "read"},  # not an app
        {"media": "admin"},  # not a level
    ],
)
def test_scopes_outside_grants_and_catalogue_are_refused(client, mcp_user, scopes):
    assert create(client, scopes=scopes).status_code == 422


def test_a_media_write_token_can_be_created(client, mcp_user):
    r = create(client, scopes={"media": "write"})
    assert r.status_code == 201, r.text
    assert r.json()["scopes"] == {"media": "write"}


def test_sixth_active_token_is_refused(client, mcp_user):
    ids = [create(client, label=f"t{i}").json()["id"] for i in range(5)]
    r = create(client, label="t6")
    assert r.status_code == 409
    assert r.json()["detail"] == (
        f"You already have {MAX_ACTIVE_TOKENS} active tokens: revoke one first"
    )
    # Revoking frees a slot, and so does expiry.
    client.delete(f"{TOKENS}/{ids[0]}", headers=csrf(client))
    assert create(client, label="t6").status_code == 201
    set_token(ids[1], expires_at=datetime.now(UTC) - timedelta(seconds=1))
    assert create(client, label="t7").status_code == 201


def test_creation_is_rate_limited(client, mcp_user):
    for i in range(10):
        r = create(client, label=f"t{i}")
        if r.status_code == 201:
            client.delete(f"{TOKENS}/{r.json()['id']}", headers=csrf(client))
    assert create(client).status_code == 429


def test_revoke(client, mcp_user):
    token_id = create(client).json()["id"]
    r = client.delete(f"{TOKENS}/{token_id}", headers=csrf(client))
    assert r.status_code == 204
    assert stored_token(token_id).revoked_at is not None
    assert client.get(TOKENS).json() == []
    assert (
        client.delete(f"{TOKENS}/{token_id}", headers=csrf(client)).status_code == 404
    )


def test_revoke_without_csrf_is_403(client, mcp_user):
    token_id = create(client).json()["id"]
    assert client.delete(f"{TOKENS}/{token_id}").status_code == 403


def test_cannot_revoke_another_users_token(client, mcp_user):
    token_id = create(client).json()["id"]
    client.cookies.clear()
    make_user(email="other@example.com", apps=("media", "mcp"))
    login(client, email="other@example.com")
    assert (
        client.delete(f"{TOKENS}/{token_id}", headers=csrf(client)).status_code == 404
    )
    assert stored_token(token_id).revoked_at is None


def test_expired_tokens_are_not_listed(client, mcp_user):
    token_id = create(client).json()["id"]
    set_token(token_id, expires_at=datetime.now(UTC) - timedelta(seconds=1))
    assert client.get(TOKENS).json() == []


# ── catalogue ────────────────────────────────────────────────────────────────


def test_tools_are_those_of_the_users_apps(client, mcp_user):
    r = client.get(TOOLS_URL)
    assert r.status_code == 200
    media = [t for t in TOOLS if t.app == "media"]
    assert r.json() == [
        {
            "name": t.name,
            "app": t.app,
            "access": t.access,
            "description": t.description,
        }
        for t in media
    ]


def test_no_tools_without_the_apps_grant(client):
    make_user(apps=("mcp",))
    login(client)
    assert client.get(TOOLS_URL).json() == []


# ── bearer dependency ────────────────────────────────────────────────────────

probe = FastAPI()


@probe.get("/probe")
@probe.post("/probe")
def probe_route(access: McpAccess = Depends(require_mcp_token)):
    return {"user": access.user.email, "scopes": access.scopes}


@pytest.fixture
def bearer():
    with TestClient(probe) as c:
        yield c


def call(bearer, token):
    return bearer.get("/probe", headers={"Authorization": f"Bearer {token}"})


@pytest.fixture
def token(client, mcp_user):
    body = create(client).json()
    return body["token"], body["id"]


def test_bearer_gives_the_tokens_scopes(bearer, token):
    raw, token_id = token
    r = call(bearer, raw)
    assert r.status_code == 200
    assert r.json() == {"user": "user@example.com", "scopes": {"media": "read"}}
    assert stored_token(token_id).last_used_at is not None


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer"},
        {"Authorization": "Bearer abm_unknown"},
        {"Authorization": "Bearer not-even-prefixed"},
        {"Authorization": "Basic dXNlcjpwYXNz"},
    ],
)
def test_bearer_missing_or_unknown_is_401(bearer, headers):
    r = bearer.get("/probe", headers=headers)
    assert r.status_code == 401
    assert r.headers["www-authenticate"] == "Bearer"


def test_bearer_expired_is_401(bearer, token):
    raw, token_id = token
    set_token(token_id, expires_at=datetime.now(UTC) - timedelta(seconds=1))
    assert call(bearer, raw).status_code == 401


def test_bearer_revoked_is_401(bearer, client, token):
    raw, token_id = token
    client.delete(f"{TOKENS}/{token_id}", headers=csrf(client))
    assert call(bearer, raw).status_code == 401


def remove_grant(app: str) -> None:
    with SessionLocal() as session:
        session.execute(delete(UserApp).where(UserApp.app == app))
        session.commit()


def test_bearer_after_losing_the_mcp_grant_is_401(bearer, token):
    raw, _ = token
    remove_grant("mcp")
    assert call(bearer, raw).status_code == 401


def test_bearer_scopes_follow_the_current_grants(bearer, token):
    raw, _ = token
    remove_grant("media")
    r = call(bearer, raw)
    assert r.status_code == 200
    assert r.json()["scopes"] == {}


def test_bearer_needs_no_csrf(bearer, token):
    raw, _ = token
    r = bearer.post("/probe", headers={"Authorization": f"Bearer {raw}"})
    assert r.status_code == 200
