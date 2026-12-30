import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.concurrency import run_in_threadpool
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from starlette.routing import Route

from core import mcp_server
from core.config import settings
from core.rate_limit import limiter
from domains.auth import mcp as auth_mcp
from domains.auth import router as auth
from domains.cards import mcp_tools as cards_mcp_tools  # noqa: F401 (registers tools)
from domains.cards import router as cards
from domains.health import router as health
from domains.media import mcp_tools as media_mcp_tools  # noqa: F401 (registers tools)
from domains.media import router as media
from domains.portfolio import router as portfolio
from domains.tools import rooms, transfer, transfer_storage
from domains.tools import router as tools
from domains.workout import router as workout

logging.basicConfig(
    level=settings.log_level, format="%(asctime)s - %(levelname)s - %(message)s"
)

# Schema is managed by Alembic migrations (run via `alembic upgrade head`
# before the app starts, see Dockerfile / docker-compose.prod.yml) rather
# than created here.
#
# No CORS middleware: every host serves its frontend and proxies `/api` to
# this backend, so browsers only ever make same-origin calls (see
# documentation/decisions.md "API exposed as /api on every host").


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Transfer's files left without a row (deleted accounts, interrupted
    # uploads, a restored `tools` schema). Never blocks startup.
    try:
        await run_in_threadpool(transfer_storage.sweep_orphans)
    except Exception:
        logging.exception("Transfer: orphan sweep failed")
    async with mcp_server.new_session_manager().run():
        yield


app = FastAPI(title="alanbignon.com", lifespan=lifespan)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(auth_mcp.router)
app.include_router(portfolio.router)
app.include_router(media.router)
app.include_router(workout.router)
app.include_router(cards.router)
app.include_router(tools.router)
app.include_router(transfer.router)
app.include_router(rooms.router)

# The MCP server (core/mcp_server.py), outside /api: the edge serves it at
# https://mcp.alanbignon.com/ (infra/nginx/nginx.conf), dev at localhost:8400/mcp.
app.router.routes.append(
    Route("/mcp", mcp_server.endpoint, methods=["GET", "POST", "DELETE"])
)
