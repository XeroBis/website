"""The MCP server (`/mcp`): bearer auth, tools per scope, the catalogue."""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import delete, update

from core.database import SessionLocal
from core.mcp_catalog import TOOLS
from core.mcp_server import mcp_tool, server
from core.models import McpToken, UserApp
from tests.conftest import csrf, login, make_user

HEADERS = {"Accept": "application/json, text/event-stream"}
LIST = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}


def call(name: str) -> dict:
    return {
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {"name": name, "arguments": {}},
    }


@pytest.fixture
def token(client) -> str:
    make_user(apps=("media", "mcp"))
    login(client)
    r = client.post(
        "/api/auth/mcp/tokens",
        json={"label": "t", "scopes": {"media": "read"}},
        headers=csrf(client),
    )
    client.cookies.clear()
    return r.json()["token"]


def post(client, body: dict, token: str | None):
    headers = HEADERS | ({"Authorization": f"Bearer {token}"} if token else {})
    return client.post("/mcp", json=body, headers=headers)


def remove_grant(app: str) -> None:
    with SessionLocal() as session:
        session.execute(delete(UserApp).where(UserApp.app == app))
        session.commit()


def test_every_catalogue_tool_is_served_and_nothing_else():
    served = asyncio.run(server.list_tools())
    assert sorted(t.name for t in served) == sorted(t.name for t in TOOLS)
    by_name = {t.name: t for t in TOOLS}
    for tool in served:
        assert tool.description == by_name[tool.name].description
        assert tool.annotations.read_only_hint == (by_name[tool.name].access == "read")


def test_a_tool_must_be_in_the_catalogue():
    with pytest.raises(ValueError, match="not in core/mcp_catalog.py"):
        mcp_tool("media_delete_everything")


@pytest.mark.parametrize("bearer", [None, "abm_unknown", "not-a-token"])
def test_missing_or_unknown_token_is_401(client, bearer):
    r = post(client, LIST, bearer)
    assert r.status_code == 401
    assert r.headers["www-authenticate"] == "Bearer"


def test_revoked_token_is_401(client, token):
    with SessionLocal() as session:
        session.execute(update(McpToken).values(revoked_at=datetime.now(UTC)))
        session.commit()
    assert post(client, LIST, token).status_code == 401


def test_expired_token_is_401(client, token):
    with SessionLocal() as session:
        session.execute(
            update(McpToken).values(expires_at=datetime.now(UTC) - timedelta(seconds=1))
        )
        session.commit()
    assert post(client, LIST, token).status_code == 401


def test_losing_the_mcp_grant_is_401(client, token):
    remove_grant("mcp")
    assert post(client, LIST, token).status_code == 401


def test_without_the_media_grant_no_media_tool(client, token):
    remove_grant("media")
    r = post(client, LIST, token)
    assert r.status_code == 200
    assert r.json()["result"]["tools"] == []
    error = post(client, call("media_list_library"), token).json()["error"]
    assert error["message"] == "Unknown tool: media_list_library"


def test_unknown_tool_is_refused(client, token):
    error = post(client, call("cards_list"), token).json()["error"]
    assert error["message"] == "Unknown tool: cards_list"


def test_a_call_updates_last_used(client, token):
    post(client, LIST, token)
    with SessionLocal() as session:
        assert session.query(McpToken).one().last_used_at is not None
