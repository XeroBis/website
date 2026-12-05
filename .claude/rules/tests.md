---
paths:
  - "backend/tests/**/*.py"
---
<!-- Sources: https://code.claude.com/docs/en/memory#path-specific-rules
     https://docs.pytest.org/en/stable/explanation/goodpractices.html , https://fastapi.tiangolo.com/tutorial/testing/ ,
     https://pytest-xdist.readthedocs.io/ , https://owasp.org/API-Security/editions/2023/en/0x11-t10/ -->

# Backend test rules (pytest)

## Run
- `make b-test` (all, parallel with `-n auto`), or `cd backend && uv run pytest tests/<app>/test_x.py -p no:xdist` for one file while iterating.
- Tests need the dev `db` on `localhost:5440` (`docker compose up -d db`). They run on **real Postgres 18**, never SQLite: each xdist worker gets its own `website_test_gw<N>` database, recreated from `Base.metadata` at import, and every table is wiped after each test (`_clean_tables`).
- Never run the tests inside the backend container.

## Layout
- `tests/<app>/test_<app>_<topic>.py` (`tests/media/test_media_library.py`), shared helpers in `tests/<app>/conftest.py`. Cross-app concerns (auth, deps, user apps) at `tests/test_<topic>.py`.
- Build data in the test or with the conftest helpers: `make_user(email=…, apps=("media",), is_admin=…)`, `login(client, email)`, `csrf(client)`, and the `client` / `db` / `user` fixtures. No JSON fixtures, no data shared between tests.
- External HTTP is replaced by `httpx2.MockTransport` on the app's client module; a test that would reach the network is a bug.

## What to test
- Every new route, at least:
  - anonymous → **401**;
  - logged in without the app's grant → **403** (`require_app`), non-admin on an admin route → **403**;
  - with the grant → 2xx and the response shape.
- Per-user data (OWASP API1): user B asking for user A's object by id gets **404**, and B's lists never contain A's objects.
- Writes: sent **without** the `x-csrf-token` header → 403 at least once per new write route; send `headers=csrf(client)` everywhere else.
- Input (OWASP API3): a field the client must not set is ignored or rejected; no internal field (password hash, tokens) appears in a response.
- Validation: one test per business rule enforced by a schema or `rules.py` (boundary values, the error `detail`).
- Pure rules (`rules.py`, parsers, ordering) get plain unit tests without the client.
- A bug fix starts with a test that fails before the fix.

## Style
- One behaviour per test, named after it: `test_other_users_entry_is_404`.
- Assert on status **and** on the payload or the database state, not on status alone.
- No `time.sleep`; freeze or pass dates explicitly.

## Learned from official docs
<!-- Filled by the learn-doc skill: one line per rule, with source link and date. -->
