"""The site's MCP server: one server for every app, at `/mcp` (mcp.alanbignon.com).

Built on the official `mcp` SDK, stateless Streamable HTTP with JSON answers.
See features.md "MCP" and decisions.md "MCP server".

- Auth: `BearerAuth` checks the personal token (`core/mcp_tokens.py`) on every
  HTTP request, before the SDK sees it, and leaves a `Caller` (user id and
  scopes ∩ current grants) on the request's state. No token, a bad one, or a
  user without MCP access: 401.
- Tools: each app registers its own (`domains/<app>/mcp_tools.py`, imported
  by `app.py`) with `@mcp_tool(name)`. The name must be in
  `core/mcp_catalog.py`, which gives its description and app, so the auth
  app's `/mcp` page always lists exactly what is served.
- Scopes: `_scope_tools` hides from `tools/list`, and refuses on
  `tools/call`, every tool the caller's access doesn't reach: a read tool
  needs read or write access to its app, a write tool write access.
"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass

from fastapi.concurrency import run_in_threadpool
from mcp.server.context import CallNext, HandlerResult, ServerRequestContext
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp.shared.exceptions import MCPError
from mcp.types import INVALID_PARAMS, ListToolsResult, ToolAnnotations
from sqlalchemy.orm import Session
from starlette.responses import JSONResponse
from starlette.types import Receive, Scope, Send

from core import mcp_tokens
from core.database import SessionLocal
from core.mcp_catalog import TOOLS, Access, McpTool
from core.models import User

_STATE_KEY = "mcp_caller"
_CATALOG: dict[str, McpTool] = {tool.name: tool for tool in TOOLS}


@dataclass(frozen=True, slots=True, kw_only=True)
class Caller:
    """Who an MCP request acts for: plain values, usable outside the session."""

    user_id: int
    scopes: dict[str, Access]

    def can(self, app: str, access: Access) -> bool:
        """Write access includes read."""
        level = self.scopes.get(app)
        return level == "write" or (level == "read" and access == "read")


def _authenticate(token: str) -> Caller | None:
    with SessionLocal() as db:
        access = mcp_tokens.authenticate(db, token)
        if access is None:
            return None
        return Caller(user_id=access.user.id, scopes=access.scopes)


class BearerAuth:
    """ASGI wrapper: 401 unless `Authorization: Bearer <token>` is valid."""

    def __init__(self, app: Callable[[Scope, Receive, Send], object]) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        headers = dict(scope.get("headers") or [])
        scheme, _, token = headers.get(b"authorization", b"").decode().partition(" ")
        caller = (
            await run_in_threadpool(_authenticate, token.strip())
            if scheme.lower() == "bearer"
            else None
        )
        if caller is None:
            response = JSONResponse(
                {"detail": "Invalid or expired token"},
                status_code=401,
                headers={"WWW-Authenticate": "Bearer"},
            )
            await response(scope, receive, send)
            return
        scope.setdefault("state", {})[_STATE_KEY] = caller
        await self.app(scope, receive, send)


def _caller_of(ctx: ServerRequestContext) -> Caller | None:
    request = ctx.request
    state = getattr(request, "scope", {}).get("state", {}) if request else {}
    return state.get(_STATE_KEY)


def _allowed(caller: Caller | None, tool_name: str) -> bool:
    tool = _CATALOG.get(tool_name)
    return caller is not None and tool is not None and caller.can(tool.app, tool.access)


async def _scope_tools(ctx: ServerRequestContext, call_next: CallNext) -> HandlerResult:
    caller = _caller_of(ctx)
    if ctx.method == "tools/call":
        name = str((ctx.params or {}).get("name", ""))
        if not _allowed(caller, name):
            # Same answer as an unknown tool: no hint of what other scopes see.
            raise MCPError(INVALID_PARAMS, f"Unknown tool: {name}")
    result = await call_next(ctx)
    if ctx.method != "tools/list":
        return result
    # The runner hands middleware the serialized result (a dict); a model is
    # handled too in case a later SDK version passes it unserialized.
    if isinstance(result, ListToolsResult):
        tools = [tool for tool in result.tools if _allowed(caller, tool.name)]
        return result.model_copy(update={"tools": tools})
    if isinstance(result, dict) and isinstance(result.get("tools"), list):
        tools = [tool for tool in result["tools"] if _allowed(caller, tool["name"])]
        return {**result, "tools": tools}
    # Unknown shape: list nothing rather than leak tools.
    return {"tools": []}


server = MCPServer(
    "alanbignon.com",
    instructions=(
        "Your data on alanbignon.com: media library, Pokémon card collection. "
        "Every tool reads or changes only the data of the user whose token is "
        "used. Ids come from the list and search tools. A title or name may also "
        "have a French version (title_fr, name_fr). A field with no value is left "
        "out of an answer."
    ),
    middleware=[_scope_tools],
)


def mcp_tool[F: Callable[..., object]](name: str) -> Callable[[F], F]:
    """Registers a tool declared in `core/mcp_catalog.py` under that name."""
    entry = _CATALOG.get(name)
    if entry is None:
        raise ValueError(f"MCP tool {name!r} is not in core/mcp_catalog.py")

    def decorator(fn: F) -> F:
        server.add_tool(
            fn,
            name=name,
            description=entry.description,
            annotations=ToolAnnotations(
                read_only_hint=entry.access == "read",
                # The user's own data, unless the tool searches a source.
                open_world_hint=entry.open_world,
            ),
        )
        return fn

    return decorator


@contextmanager
def tool_user(
    ctx: Context, app: str, access: Access = "read"
) -> Iterator[tuple[Session, User]]:
    """A DB session and the calling user, for a tool of `app` that needs
    `access` (the middleware already checked it: this is a second lock)."""
    caller = _caller_of(ctx.request_context)
    if caller is None or not caller.can(app, access):
        raise ToolError(f"No access to {app}")
    with SessionLocal() as db:
        user = db.get(User, caller.user_id)
        if user is None:
            raise ToolError("Unknown user")
        yield db, user


def new_session_manager() -> StreamableHTTPSessionManager:
    """A fresh session manager (each one can run only once: per app start)."""
    server.streamable_http_app(
        stateless_http=True,
        json_response=True,
        # The SDK's DNS-rebinding check guards unauthenticated local servers;
        # every request here needs a bearer token a rebinding page can't have.
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=False
        ),
    )
    return server.session_manager


async def _serve(scope: Scope, receive: Receive, send: Send) -> None:
    await server.session_manager.handle_request(scope, receive, send)


# A class instance, not a function, so Starlette's Route hands it the raw ASGI
# call (the SDK writes its own responses).
endpoint = BearerAuth(_serve)
