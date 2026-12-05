---
paths:
  - "backend/app.py"
  - "backend/core/**/*.py"
  - "backend/domains/**/*.py"
---
<!-- Sources: https://code.claude.com/docs/en/memory#path-specific-rules
     FastAPI: https://fastapi.tiangolo.com/tutorial/ (bigger-applications, dependencies, response-model, handling-errors),
       https://fastapi.tiangolo.com/async/ ; Pydantic v2: https://docs.pydantic.dev/latest/concepts/models/
     OWASP API Top 10 2023: https://owasp.org/API-Security/editions/2023/en/0x11-t10/
     CLAUDE.md, documentation/architecture.md and decisions.md win over this rule on any conflict. -->

# FastAPI rules (backend/)

## Layout
- One package per app under `backend/domains/<app>/`: `router.py` (or a `routers/` package for a big app, like `cards` and `workout`), `schemas.py` (Pydantic bodies), `models.py` (SQLAlchemy tables), plus modules named after their job (`rules.py`, `access.py`, `catalog.py`…). Cross-app code lives in `backend/core/`.
- An app's code never imports another app's `domains/<other>/` package. Something two apps need moves to `core/`.
- Router: `APIRouter(prefix="/api/<app>", tags=["<app>"])`, registered with `app.include_router(...)` in `backend/app.py`. Every route lives under `/api/<app>/…`; the frontend calls it with a relative URL.
- No CORS middleware: every host is same-origin (decisions.md "API exposed as /api on every host").
- Keep business rules out of route functions when they grow past a few lines or are reused: a plain function in `rules.py` / a domain module, tested on its own. Routes parse, authorise, call, and shape the response.

## Auth and access (`core/deps.py`)
- Pick the dependency explicitly on every route:
  - app routes: `<app>_user = require_app("<app>")` once per module, then `user: User = Depends(<app>_user)`;
  - admin only: `Depends(require_admin)`;
  - any logged-in user: `Depends(get_current_user)`;
  - public read: **no** auth dependency (a stale cookie must not turn a public read into a 401), or `get_optional_user` when the response really depends on the viewer.
- CSRF is enforced by these dependencies on unsafe methods (double-submit `x-csrf-token` header == `csrf` cookie). Never write a state-changing route without one of them.
- Per-user data: every query filters on the current user. Another user's object answers **404**, not 403 (OWASP API1).
- The owner is always taken from the session (`user.id`), never from the request body. Fields the client must not set (`id`, owner, `is_admin`, timestamps, computed status) are not in the input schema (OWASP API3).
- Sensitive or expensive endpoints (login, register, external lookups): `@limiter.limit(...)` from `core/rate_limit.py`, with the `request: Request` parameter slowapi needs.

## Endpoints
- Sync `def` routes with `db: Session = Depends(get_db)`: FastAPI runs them in its thread pool, and the DB layer is sync. Use `async def` only for a route that does no blocking I/O, and then call blocking work through `run_in_threadpool`. Never call a sync DB session or blocking HTTP from an `async def`. ([source](https://fastapi.tiangolo.com/async/))
- Always declare the output: `response_model=` (or a return annotation) with a schema from `schemas.py`. Never return an ORM object or a raw dict of a whole row.
- Status codes from `fastapi.status`: `status_code=status.HTTP_201_CREATED` on create, `204` (`Response`) on delete.
- Errors: `raise HTTPException(status.HTTP_4xx_…, "Short message")`. The frontend shows `detail` through `httpErrorMessage()`, so write it as a sentence a user can read; reusable messages go in a module constant (`OWNED_BOOKS_ONLY = "Only books can be owned"`). Never put `str(exc)` of an internal error in a response.
- Lists the UI can grow unbounded take paging or a limit (`Query(…, le=…)`); never let the client ask for an unlimited size (OWASP API4).
- External HTTP (TMDB, Google Books, card sources…): through the app's shared `httpx2` client module with an explicit timeout and User-Agent, errors wrapped in the app's own exception. Tests swap its `transport` for a `MockTransport`; no test reaches the network.

## Pydantic schemas (v2)
- Separate input and output models (`…Create`, `…Update`, `…Out` / `…Detail` / `…Summary`). Output models read ORM objects with `model_config = ConfigDict(from_attributes=True)`.
- Validate at the edge with types: `Annotated[int, Field(ge=1, le=10)]`, `StringConstraints(strip_whitespace=True, min_length=1, max_length=…)`, `EmailStr`, `Literal[...]`, enums. Give every free-text field a `max_length`.
- Cross-field rules: `@model_validator(mode="after")` raising `ValueError` with a readable message (FastAPI turns it into a 422).
- PATCH bodies: all fields optional, apply only `model_dump(exclude_unset=True)`.

## Settings
- Configuration only through `core/config.py` (`pydantic-settings`), read from the environment. No secret or host name hard-coded; a new variable also goes in `.env.template` and `documentation/deployment.md`.

## Learned from official docs
<!-- Filled by the learn-doc skill: one line per rule, with source link and date. -->
