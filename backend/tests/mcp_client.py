"""A bare MCP client for the tests: a token made through the auth API, then
JSON-RPC calls to the real `/mcp` route (stateless: no handshake needed)."""

from fastapi.testclient import TestClient

import app
from core import database
from core.models import User, UserApp
from tests.conftest import csrf


def grant_mcp(email: str) -> None:
    with database.SessionLocal() as db:
        user = db.query(User).filter(User.email == email).one()
        user.app_grants.append(UserApp(app="mcp"))
        db.commit()


def new_token(client: TestClient, email: str, scopes=None) -> str:
    grant_mcp(email)
    r = client.post(
        "/api/auth/mcp/tokens",
        json={"label": "test", "scopes": scopes or {"media": "read"}},
        headers=csrf(client),
    )
    assert r.status_code == 201
    return r.json()["token"]


class Mcp:
    """A bare JSON-RPC client of `/mcp` (stateless: no handshake needed)."""

    def __init__(self, token: str) -> None:
        self.http = TestClient(app.app)
        self.http.__enter__()
        self.headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/json, text/event-stream",
        }

    def rpc(self, method: str, params: dict | None = None) -> dict:
        r = self.http.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            headers=self.headers,
        )
        assert r.status_code == 200, r.text
        return r.json()

    def tool_names(self) -> list[str]:
        return [t["name"] for t in self.rpc("tools/list")["result"]["tools"]]

    def call(self, name: str, /, **arguments) -> dict:
        return self.rpc("tools/call", {"name": name, "arguments": arguments})

    def result(self, name: str, /, **arguments) -> dict:
        answer = self.call(name, **arguments)["result"]
        assert answer["isError"] is False, answer
        return answer["structuredContent"]

    def close(self) -> None:
        self.http.__exit__(None, None, None)


def has_null(value) -> bool:
    if isinstance(value, dict):
        return any(v is None or has_null(v) for v in value.values())
    if isinstance(value, list):
        return any(v is None or has_null(v) for v in value)
    return False
