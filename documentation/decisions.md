# Decisions

Newest at the bottom. Each entry: what was chosen, over what, and why.

## Monorepo replacing the per-app repos (2026-10-17)

`auth-service`, `vps-edge`, `pokemon_cards`, `workout` and `media` are merged into this one repo, with a single backend, a single frontend workspace and a single database. Chosen over keeping separate repos because every app already shared the same stack, conventions and deploy target, and changes that crossed repos (auth header contract, CORS lists, nginx blocks, backups) had to be made in up to five places. **No git history is carried over**: the old repos stay as archives.

## Backend: FastAPI, Python 3.14, uv, SQLAlchemy 2.1 + psycopg 3 (2026-10-17)

Same framework as every old app. The baseline is `media`'s backend (the newest): `core/` + `domains/` layout, SQLAlchemy 2.1, psycopg 3 (`postgresql+psycopg://` URLs) rather than psycopg2. Settings use `pydantic-settings` (env vars, typed defaults). `uv` for everything Python. The test client uses `httpx2` (Starlette deprecated `httpx`).

**Connection pool: 10 + 30 overflow, no connection held across slow work (2026-10-19).** Every app shares one engine. With FastAPI's default `"request"` scope, `get_db` closes only after the response is fully sent, so a `FileResponse` held a pooled connection for the whole download; a public share page's thumbnail grid exhausted SQLAlchemy's default 5 + 10 and 500'd every app for 30 s (`QueuePool limit … reached`). The card file routes now close their session when the endpoint returns (`Depends(get_db, scope="function")` on the public share routes, an explicit `db.close()` on `/images/`, whose session comes from `require_app`). The same rule covers everything else that waits on something slow: the admin images export (streamed zip) and import (upload) close the admin check's session first; media search and add-from-search close it before calling TMDB / Open Library (the cover is fetched before the insert); the catalog refresh's scan downloads, TCGdex details and thumbnail generation end their read transaction before the network or resizing work and write in short per-set / per-batch transactions; `make media-refresh` keeps its items loaded across commits (`expire_on_commit=False`). The pool grew to 10 + 30: one connection per thread of Starlette's 40 running sync endpoints (more would never be used), well under Postgres' 100 connections so migrations, backups and `psql` still get one. Chosen over only raising the pool (any slow download would still hold a connection) and over moving every route to `"function"` scope (a change to every endpoint, while only these routes hold a connection long).

## One database, one schema per app (2026-10-17)

One Postgres database with schemas `core`, `portfolio`, `workout`, `cards`, `media`, one Alembic history for all of them (`alembic_version` in `core`). Chosen over:
- one database per app (the old setup): you can't have a real foreign key to a shared `users` table, and you get five backups and five migration histories;
- all tables mixed in `public`: no namespacing, and name clashes (`tags`, `projects`) between apps.

Each app's tables stay grouped, readable and droppable on their own, and `core.users` is a real FK target for everyone.

## Auth verified by the backend, not the proxy (2026-10-17)

The backend checks the session cookie itself through a FastAPI dependency. The old flow is removed: nginx `auth_request` to `auth-service`'s `/internal/validate`, then `X-User-*` headers, then a per-app shadow `users` row. With one backend there is no separate service to ask, and a dependency is testable and visible in the code, where the old check was hidden in proxy config. The dependencies are `get_current_user`, `get_optional_user`, `require_admin` and `require_app` in `core/deps.py`; see architecture.md "Session".

## API exposed as `/api` on every host, not `api.alanbignon.com` (2026-10-17)

Every host's nginx server block proxies `/api/` to the same backend, and the frontend uses relative `/api/...` URLs. Chosen over a dedicated `api.alanbignon.com` because same-origin calls need no CORS configuration, no preflight `OPTIONS` round-trips and no `withCredentials`, and dev (Angular dev-server proxy) behaves exactly like prod. Backend routes are namespaced by domain (`/api/cards/...`), so it doesn't matter which host a request arrives on. An `api.` host can still be added later as an extra entry point (e.g. for a mobile client) without changing anything.

## Frontend: one Angular CLI workspace, one application per site (2026-10-17)

`frontend/` is a single Angular 22 workspace with a `shared` library and five applications (`portfolio`, `workout`, `cards`, `media`, `auth`), each building its own bundle served on its own host. Chosen over one single application that switches routes by `window.location.hostname`, because each site needs its own `index.html` title/meta, favicon, PWA manifest and service worker, and the public portfolio may want prerendering on its own. A single app would have to fake all of that at runtime and couple every site's routing together. A shared `node_modules` and `package.json` still give one Angular version and one upgrade for all.

## Plain Angular CLI, not Nx (2026-10-17)

Nx adds affected-only builds, caching and boundary lint rules, but replaces `angular.json` with its own config, has its own upgrade cadence, and is one more layer to debug. With one developer, five small apps and esbuild builds that take seconds, it doesn't pay for itself. `nx init` can be added onto a plain workspace later if that changes.

## `@shared` consumed from source (2026-10-17)

`tsconfig.json` maps `@shared` to `projects/shared/src/public-api.ts` instead of the generator's default `dist/shared`, so apps compile the library's source directly: no `ng build shared` before serving or building an app, and edits show up live in `ng serve`. The library keeps its own `ng test shared` target. It would only need to be built with ng-packagr if it were ever published as a package.

## One edge nginx replacing vps-edge and per-app frontend nginx (2026-10-17)

`infra/nginx` is the only proxy. It terminates TLS, serves every app's static bundle (built into its image by a multi-stage Dockerfile) by `Host`, and proxies `/api` to the backend. Previously a request crossed two nginx hops (vps-edge, then each app's own frontend nginx) over an external `edge_net` network. That existed only because independent stacks couldn't share ports 80/443, which no longer applies. `resolver 127.0.0.11` with a variable upstream lets the edge start even when the backend isn't up.

## One multi-SAN TLS certificate (2026-10-17)

One Let's Encrypt cert covering every hostname, at `infra/ssl/alanbignon.com/`, referenced once from `snippets/tls.conf`. The old box already used a multi-SAN cert but copied it into one directory per domain; a single path removes that duplication. See `deployment.md`.

## Postgres 18, Node 24 (2026-10-17)

The new database starts on Postgres 18. The old stacks were on 16, but since data moves via the apps' export/import rather than `pg_dump`, there's no version constraint. Volumes mount `/var/lib/postgresql`, as the 18 image expects. Node 24 (current LTS) runs in every frontend container. Angular CLI 22 needs at least Node 22.22, newer than the host's 22.16, so `ng` commands run in the container (`docker compose exec frontend npx ng …`).

## No production data migration (2026-10-17)

Old data is not copied database-to-database. Workout and cards already have export/import features, which get ported with their apps and are used to reload data after cutover. Media data is re-entered or gets an import later, and auth accounts are recreated. This avoids writing one-off migration scripts across differently-shaped schemas.

## Auth libraries: PyJWT + pwdlib (argon2), not python-jose + passlib (2026-10-17)

auth-service used `python-jose` and `passlib[bcrypt]`, with `bcrypt` pinned to 3.2.2 because passlib breaks on newer bcrypt. Both are effectively unmaintained. PyJWT is maintained and does everything needed here (HS256, `exp`/`nbf`/`iss`/`aud` checks, required claims). pwdlib is the maintained successor to passlib, by the FastAPI user-auth authors, and its recommended hasher is argon2id. No password hashes are carried over (accounts are recreated, see "No production data migration"), so there was no reason to stay on bcrypt.

## Session: httpOnly JWT cookies + double-submit CSRF, as before (2026-10-17)

Kept from auth-service, over a `Authorization: Bearer` token in localStorage, because httpOnly cookies can't be read by injected JS, and one cookie on `.alanbignon.com` logs the user into every app with no SSO redirect dance. Changes from auth-service:
- Cookies renamed `session` / `refresh` / `csrf` (were `auth_token` / `refresh_token` / `csrf_token`).
- Lifetimes 15 min access / 30 days refresh (refresh was 7 days), so a monthly visit is enough to stay logged in.
- `refresh` has `Path=/api/auth`, so the long-lived token is only sent to the two endpoints that use it.
- The `session` cookie lives as long as the refresh token, longer than the JWT inside it. An expired token still reaches the backend, which answers 401 and makes the frontend refresh. With a cookie dying with its token, `get_optional_user` would silently treat a logged-in user as anonymous on public routes.
- A session cookie that is present but invalid gives 401 even on `get_optional_user` routes, for the same reason.
- `Domain`/`Secure` come from `COOKIE_DOMAIN`/`COOKIE_SECURE`. Dev: no Domain, so cookies are host-only on `localhost` and shared by every port. Prod: `.alanbignon.com` and Secure. `SameSite=Lax` everywhere.
- The backend refuses to start without `SECRET_KEY` (≥ 32 chars) and `REGISTER_SECRET` (≥ 16 chars). Dev compose sets fixed fake ones, and prod reads them from `.env`.
- JWT `iss`/`aud` are fixed to `alanbignon.com`. Dev and prod are told apart by their different secrets.

## Invite-only sign-up kept; no dev auth bypass, `make seed-user` instead (2026-10-17)

`POST /api/auth/register` still needs the `REGISTER_SECRET` as `X-Register-Secret`: the site has one real user, and open sign-up would only attract spam accounts. Other apps don't get a `REQUIRE_AUTH=false`-style bypass for dev. A dev bypass is one more code path that could end up enabled in prod, and it hides real auth bugs. Instead, `make seed-user` creates or updates an admin from `ADMIN_EMAIL`/`ADMIN_PASSWORD`/`ADMIN_PSEUDO` (dev defaults in compose), and `make prod-seed-user` does the same in prod. It's also the only way to set `is_admin`.

## Rate limiting: slowapi, on login and register only (2026-10-17)

Same library as auth-service (in-memory, per client IP, one uvicorn worker in prod). Only the endpoints worth brute-forcing are limited: login 10/minute, register 20/hour. auth-service also limited every endpoint plus a 120/minute default, which mostly risked throttling the user's own refresh/me calls. `core/rate_limit.py` is shared, so another domain can limit a route with `@limiter.limit(...)`.

## Frontend environment: one shared pair of environment files (2026-10-17)

App URLs (the login page for guards, the portfolio as the default post-login target, links on the account page) and the prod/dev redirect rule come from `projects/shared/src/lib/environment/environment{,.development}.ts`, swapped per build by `fileReplacements`, read through an `ENVIRONMENT` token. Chosen over deriving them from `window.location.hostname` at runtime because the build states which URLs it targets. One pair in `@shared` rather than one per app, because every app needs the same URLs.

## i18n: ngx-translate in `@shared`, translations bundled (2026-10-17)

Same library as auth-service. `provideI18n({ en, fr })` from `@shared` sets it up with the app's own JSON files imported into the bundle (a static loader, no HTTP fetch for translations). `LanguageService` follows the logged-in user's `language`; logged out, it uses the last language used on that site (localStorage), then the browser's, then French.

## Portfolio: hand-written projects, bilingual descriptions, free-text tags (2026-10-17)

Projects are created and edited by users with the `portfolio` app (and admins), through `require_app("portfolio")` routes (was `require_admin`, see "Per-user app access"). There is no GitHub sync, and nothing is imported from workout's `projects` table. Changes from workout's version:
- **No `user_id`**: workout scoped projects per user and picked the "portfolio user" from an env var. There is now one portfolio, and write access is decided by the `portfolio` grant.
- **Bilingual descriptions**: `description_fr` and `description_en` columns, both required, shown by the UI language. Chosen over one free-language column because the site is FR/EN everywhere else. The name isn't translated, since it's a proper noun.
- **`repo_url` over `github_link`**: any `https://` URL, not only `github.com`, so a project hosted on another forge can be linked.
- **`featured` + `position`**: the order is `position` only (manual). `featured` only highlights a card. Chosen over "featured first" so there is one ordering rule.
- **Tags**: free text, created on the fly, reused case-insensitively (workout matched case-sensitively), and deleted once unused. There is no tag admin page and no colours, so the form needs nothing more than a comma-separated field.
- **Public routes take no auth dependency**: the list doesn't change with the viewer (admin buttons are a frontend concern), so there is no `get_optional_user`, and a stale session cookie can't turn a public read into a 401.
- **Cards only**: no detail page or slug. `GET /projects/{id}` exists for the admin form.

## Shared header in `@shared`, with its strings shipped by `provideI18n` (2026-10-17)

The top bar (title, app links slot, FR/EN switch, login or account link) is an `@shared` component, `ab-header`, because every app except auth needs the same one. Its few strings live in `@shared` under a `SHARED` key that `provideI18n` merges into each app's translations. Chosen over asking every app to copy the header keys into its own JSON. Only `portfolio` uses it in this step; the other apps adopt it when they are ported. The header links logged-in users to the auth app's account page rather than offering a logout button, so account actions (pseudo, language, logout) stay in one place. `httpStatus` (error → HTTP status) also moved from the auth app to `@shared`, since portfolio needs it too.

## Per-user app access in `core.user_apps`, managed from the auth app (2026-10-17)

Each account starts with access to no app. An admin grants `workout`, `cards`, `media` or `portfolio` per user on the auth app's `/admin/users` page. Choices:
- **A `core.user_apps` join table** (user, app) over an array column on `users` or per-app tables: one row per grant, a check constraint on the app name, and `ON DELETE CASCADE` with the user. It lives in `core` because every app reads it.
- **Admins bypass**: `is_admin` implies every app, so the admin can't lock themselves out and needs no rows. `/api/auth/me` returns the *effective* list (`apps`), so the frontend has one thing to check.
- **Portfolio stays public**: its grant means "may edit projects", replacing the `is_admin` check on its write routes.
- **Enforced on both sides**: `require_app("<app>")` in `core/deps.py` (403 without access) on each app's routes, and `appGuard(app)` in `@shared` on each app's pages. A logged-in user without access is sent to the auth app's account page, which lists only the apps they can open. Chosen over a "no access" page in each app because the account page already is the hub of apps.
- Still only `make seed-user` sets `is_admin`; the users page doesn't toggle it or delete accounts (see ideas.md).

## Media: ported from `media` with its data model, sources and covers (2026-10-17)

`media` was already on this stack, so its `domains/media` was adapted rather than rewritten. What changed:
- **Auth**: `core.deps.require_app("media")` (a session, the `media` grant or admin, and CSRF on unsafe routes) replaces the `X-User-*` headers, the `REQUIRE_AUTH=false` dev bypass, the CORS setup and the `users` shadow table. `library_entries.user_id` and `media_items.created_by_user_id` reference `core.users.id`. Every user with access to media has their own library over the shared catalog.
- **Routes** moved under `/api/media/...`. The cover route became `/api/media/items/{id}/cover` (was `/api/media/{id}/cover`). `/api/dashboard` (unused since media's home page was removed) and `/api/users/me` (replaced by `/api/auth/me`) are dropped.
- **No share links**: media had none yet (only an idea, which is why its docs reserved `/api/public/`). They stay in ideas.md.
- **Kept as-is**: the shared catalog + per-user `library_entries` + `reading_sessions` model, the status rules, TMDB (films, series) and Open Library (books) as metadata sources called only by the backend, covers cached in Postgres (`bytea`, so the one database backup includes them), and EN + FR titles/synopses in the catalog. One fresh migration; media's own history is not carried over, and no rows are imported (see "No production data migration").
- **HTTP client**: `httpx2`, already used by the test client, is now also a runtime dependency for the source calls (media used `httpx`, which Starlette deprecated). Tests swap its transport for an `httpx2.MockTransport` that fails on any unregistered URL.
- **TMDB token**: `TMDB_READ_ACCESS_TOKEN` in `core/config.py`, from `.env` in dev and prod. Without it, film and series search answer 502 and books still work. Tests never use a real token.
- **Metadata refresh**: media's `scripts/refresh_metadata.py` became `domains/media/refresh.py`, run with `make media-refresh` / `make prod-media-refresh`. (Deleted on 2026-11-20, see "Media: editable book details".)
- **Frontend**: the app uses `@shared`'s `authGuard`, `AuthService`, `LanguageService` (so the header's FR/EN switch now also changes titles, which media couldn't do) and `ab-header`, instead of its own copies. Only the inline-SVG icon component moved to `@shared` (as `ab-icon`); labels, API wrappers, poster, rating and quick actions stay in the media app, since no other app uses them.
- **Look**: "library paper" (cream paper, ink text, Fraunces serif headings, oxblood accent), deliberately unlike portfolio (dark/lime) and auth (neo-brutalist). Films and series get their own accents (teal, ochre) so the app doesn't read as books-only. It replaces media's light indigo look, which matched pokemon_cards.

## Workout: ported from `workout` onto this stack (2026-10-18)

`workout` was on FastAPI 0.115, SQLAlchemy 2.0 with `Column` models, psycopg2, structlog and Angular 21 with RxJS services and `ChangeDetectorRef`. Its features were kept and its code rewritten onto this repo's patterns (`domains/workout`, Mapped models, psycopg 3, stdlib `logging`, standalone zoneless Angular 22 with signals, Vitest). What changed:
- **Auth**: `require_app("workout")` (CSRF on unsafe routes) and `require_admin` replace the `X-User-*` headers, the `REQUIRE_AUTH=false` dev user, CORS and the `users` shadow table (with its `is_admin`/`pseudo`/`language` copies). Rows reference `core.users.id`. `/api/users` became `/api/workout/users` (only workout users).
- **Read-only sharing kept, anonymous access dropped**: the old app showed the first user's workouts and dashboard to anonymous visitors and let anyone pick any user. Now only workout users see each other, read-only: workouts, stats and templates (plus copying a template), not saved circuits or live sessions. Chosen over strictly private data because the app's users (a couple training together) compare progress.
- **Catalog permissions**: shared catalog as before, but editing and deleting exercises/equipments is admin-only (any user could before), so one user can't rename or remove what another's history uses. Adding stays open to every workout user. Deleting an exercise is refused while a workout, template **or saved circuit** uses it (the old check forgot saved circuits).
- **No `muscles` table**: the 16 muscles were already a fixed list in code (the body map's SVG ids); `exercise_muscles.muscle` is a text column with a check constraint.
- **Stats computed server-side** (`GET /api/workout/stats`) instead of the browser fetching every workout of the range 100 at a time: a small payload, and the aggregation rules (volume, Epley 1RM, weeks, muscles) are tested in pytest. The browser only lays out the calendar and charts.
- **Live session routes** are `/api/workout/session/...` without a workout id (there is at most one per user, enforced by a partial unique index, where the old app only checked in code). Finish takes the browser's local date, so a session after midnight UTC isn't dated the day before. Checked sets are also kept in `localStorage`, so reloading mid-session no longer loses them (finish deletes unchecked sets).
- **Import/export**: was admin-only (multi-user files) in the UI. Now every user imports/exports their own workouts, templates and saved circuits (new) on `/data`, in the old per-user file shapes; the admin page keeps the multi-user files (matched to `core.users` by email, used to reload prod at cutover; saved circuits get one too, `[{user_email, circuits}]`), catalog files and delete-all buttons. Re-importing no longer duplicates: identical workouts and already-used template/circuit names are skipped and reported. Old exports, including `strength`/`cardio` entries, import as-is.
- **No automatic catalog seed**: the catalog is loaded through the admin import (`data/*.json` from the old repo, or a prod export), chosen over a migration or a seed command so there is one path for catalog data and no copy of it in this repo.
- **Names**: exercise and equipment names unique case-insensitively (was exact), template and saved-circuit names unique per user (were free), so imports can match by name.
- **Dropped**: the `projects`/`tags` tables and pages (the portfolio replaced them), the home page (moved to the portfolio), the users table on the admin page (now the auth app's `/admin/users`), the service worker (see ideas.md), server-side exercise/equipment pagination and filters (the catalog is ~150 rows, filtered in the browser), structlog and the request-logging/security-header middlewares.
- **Frontend**: `@shared`'s `AuthService`, `appGuard`/`adminGuard`, `LanguageService`, `ab-header` and `ab-icon`. The old helpers (duration/distance formatting, muscle body map + SVG cache, equipment selector, import-export section) stay in the workout app, since no other app uses them. One entries editor component now serves the workout, template and saved-circuit forms (the old app had four copies). The muscle-map SVGs and the "AB" PWA icons are carried over.
- **Look**: "old style, modernised": the old app's warm grey and rose-brown kept, made more polished (Manrope, white cards with soft warm shadows, pill controls, round calendar days), following the system light/dark setting. Unlike portfolio (dark/lime), auth (neo-brutalist) and media (cream paper, serif). The port first shipped a "scoreboard" look (navy, signal orange, condensed numerals). It was replaced on 2026-10-18, after comparing a dozen directions on the dashboard, because it felt like a generic dark sports app and the old colours were what the user wanted back, only more premium.

## Backend tests: parallel with pytest-xdist, cheap argon2 (2026-10-18)

`pytest` runs with `-n auto` (pytest-xdist, set in `pyproject.toml` `addopts`), and every worker gets its own database `website_test_gw<N>`, created on the fly, because the autouse cleanup wipes every table after each test. Tests replace `core.security._password_hash` with argon2 at `time_cost=1, memory_cost=1024`: the recommended parameters cost ~60 ms per test user (hash + login), nearly half the serial run. Together they take the suite from ~85 s to ~10 s. The production parameters are unchanged. `-n 0` runs serially (for `pdb`, or to read output in order).

## Cards: port plan for `pokemon_cards` (2026-10-18)

The biggest app (≈18k lines of Python, 11k of TypeScript, 1.9 GB of images), ported in one step. Choices:
- **Auth**: `require_app("cards")` on every route except the public share routes; catalog admin (refresh, imports, name fix) uses `core`'s `require_admin` instead of the old local `users.is_admin`. No shadow `users` table, no `X-User-*` headers, no `REQUIRE_AUTH=false` bypass, no CORS. Every user FK (`cards`, `decks`, `collection_history`, `purchases`, `set_shares`, `shopping_lists`, the combat players) points at `core.users.id`. Card name/image language comes from the current user's `core.users.language`.
- **Card Scan dropped for now**: torch + open_clip would add 1–2 GB to the backend image for one feature. The Scan page, `/api/scan/identify`, the `image_embedding(_fr)` columns, the embeddings import/export and the `update_embeddings` refresh step are not ported (ideas.md). Chosen over a separate ML container or torch in the backend.
- **Images on a volume, served by the backend**: a `cards_data` volume (`CARDS_DATA_DIR`), same layout as the old `backend/data/`, so collection exports still match by `image_path`. `GET /api/cards/images/{path}` returns the file behind `require_app("cards")` (path kept inside the root), with `Cache-Control: private` and a long max-age. Chosen over nginx `X-Accel-Redirect` (dev has no nginx, so it would need two code paths) and over `bytea` in Postgres like media covers (1.9 GB in every dump). This replaces the old unauthenticated `/card-images/` mount, which only the edge's `auth_request` protected.
- **Catalog source in the repo, refresh pipeline ported**: `DATA/` (42 MB of saved pokecardex HTML) is copied to `backend/domains/cards/source/` (`CARDS_SOURCE_DIR`) and the refresh steps are ported, so new sets can still be added once the old repo is archived. The first load uses the old app's catalog and image exports rather than re-downloading everything. Refresh job progress stays in memory (background thread + polling), which works because the backend runs one process.
- **Outbound calls**: the refresh downloads scans/logos/variant badges from pokecardex's CDN and card text from TCGdex. Admin-triggered only, never while browsing. Done with `httpx2` (as in media) instead of `requests`.
- **Frontend rewritten**, as workout was: standalone zoneless Angular 22 with signals instead of zone.js + RxJS services, and `@shared`'s `AuthService`, `appGuard`/`adminGuard`, `LanguageService`, `ab-header` and `ab-icon` instead of its own auth/translate setup. Cards-only helpers (filters, set grid, variant display, rarity categories, sort, deck visuals) stay in the cards app.
- **Public share links kept**: `/api/cards/public/...` routes have no auth dependency and `/shared/:token` sits outside `appGuard`. The old setup needed a carve-out in the edge's nginx; now that the backend checks auth itself, there's nothing to configure.
- **Also dropped**: the `/design` page (each app now has its own look), the service worker (the web manifest stays, so it can still be installed, as with workout), the local-user scripts (`list_users.py`, `assign_owner.py`) and the one-off legacy scripts (`import_legacy_collection.py`, `convert_legacy_decks.py`, `backfill_embeddings.py`, …), which stay in the old repo.
- **Imports take the file as a JSON body** (the page reads the file), as in workout, instead of the old multipart upload: one validation path through the request schema, same file format. Refusals are 409 (a business rule: in a deck, below what decks use, deck limits) and 422 (bad input) instead of the old 400 for both.
- **Decks kept as-is, with small changes**: a deck's rows are changed and removed by their own id (`/decks/{id}/cards/{row_id}`) instead of the old `card_id`-or-`catalog_id` + `variant_type` query; draft lines in a deck file keep their print (the old import set them all to `standard`) and are range-checked against that print; repeated cards in a deck file add up (the old import failed on them); a draft created with a paste that matches nothing is refused (422) instead of created empty; the converter's `entries` are in the user's language (its text stays English). The explicit `language` picker of the combined draft export and the missing-cards exports is kept (default English). The combat deck picker (`/decks/combat-options`) moves to 6.5 with combats.
- **Combats, purchases, shopping lists, shares kept as-is, with small changes**: combat delete-all only removes the combats the user played (an admin still wipes every combat), instead of the old wipe of the whole shared log by anyone; editing and deleting one combat stays open to any cards user (it's a shared log). Players, pickers and imports only take users with the `cards` app (grant or admin) instead of anyone who ever opened the app. Editing a combat refuses a phantom deck too (the old edit didn't check), and a side whose deck was deleted can be edited without picking a new deck. Combat responses and the player picker show pseudos only, no emails (the export still carries emails, for matching); the deck picker labels owners by pseudo (always set now). Snapshot cards are shown in the user's language by matching their `image_path` to the catalog; the stored snapshot stays English. Shopping list cards return `name` in the user's language plus `name_en`/`name_fr` for the page's own toggle; creating a list with a decklist that matches nothing is refused (422) instead of creating it empty, like drafts. The public share image routes send `Cache-Control: private, max-age=300` instead of the old `no-store`: a share page's thumbnail grid is otherwise refetched on every visit, and a revoked link still stops showing its images within 5 minutes (unlike `/images/`, cached a year).
- **Catalog management kept as-is, with small changes**: the refresh steps (HTML import, TCGdex details, scans, thumbnails, set logos/symbols, variant badges), the job progress shape, the metadata and image archive formats and the old file layout are the old app's. The changes:
  - **Dependencies**: Pillow (thumbnails) is new. The saved HTML is parsed with the standard library's `html.parser` instead of BeautifulSoup (+ lxml for the badges): the fragments only need their `<img>` attributes, the first `<h1>` and the text, and the output was checked identical to the old parser on all 50 sets (9,136 cards). Badge detection looks for each badge URL in the raw HTML.
  - **One catalog job at a time** (a refresh step, the full refresh, the metadata import or the images import; another one is 409), instead of letting the download steps overlap. The admin waits a little longer; nothing can race on the catalog rows. Start routes answer 202.
  - **Images import as the raw zip body**, not multipart (it would add `python-multipart`) nor JSON (a 2 GB zip doesn't fit one): the page sends the file as the body, the backend streams it to a temporary file inside `CARDS_DATA_DIR` (same disk as the result, never in memory or `/tmp`), then a background job restores the selected entries straight into place and links pending catalog scans, polled like the refresh. The old import extracted the whole archive into a temp folder first and ran inside the request. Entries that would leave the folder are skipped. nginx gives that one route a 4 GB body limit with request buffering off.
  - **Images export streamed** as the zip is written (stored entries on a write-only sink, ZIP64 when needed), instead of being built into a temp file first; nginx passes it on unbuffered.
  - **Refusals**: the metadata import takes the file as a JSON body; a bad file (now also an empty one) is 422, and an image path owned by another card, an ambiguous existing card or another running job is 409, instead of the old 400 for all. Stats need an admin (any user before).
  - **Basic Energy names**: `Basic <X> Energy` is stored as `<X> Energy`, as data-model.md says (the old DATA import had stopped doing it, contrary to its own docs); the `Energies` set's dated names are kept.
  - A renumbered card's `__pending__` placeholder always follows its new number (the old import only renamed the legacy placeholder form).
  - Dropped with Card Scan: clearing embeddings when a scan path changes and the images import's CLIP phase (its steps are now upload, restore, link).
- **Frontend**: all pages are standalone and lazy loaded, with signal state (including the persisted add-to-collection/add-to-deck queues) and OnPush views. HTTP Observables and debounced event streams remain I/O, with no RxJS state store or zone.js. The shared language switch saves the account, then recreates the active page to refetch server-localized card names/images; ordinary same-URL navigation stays ignored so draft-modal browser history still works. All API paths use the new mapping, including deck-row ids and public token-scoped scans. Shopping-list language toggles use `name_en`/`name_fr`; deleted-deck combats remain editable, and Gestion counts only the combats the current user can bulk-delete. `readJson`, `downloadBlob` and `httpErrorMessage` are shared helpers (workout now re-exports the same JSON reader). Catalog images use the XHR backend for upload progress, a raw `application/zip` body and status polling after 202; export uses an anchor, so the browser streams the multi-GB archive. Running full/step/import jobs are rediscovered on entry. The Poké Ball manifest and icons are kept, with no service worker. Styling is neutral and token-based until 6.8.
- **Kept as-is**: the data model and business rules (catalog + variants, per-variant ownership, normal/phantom decks, drafts, combats shared between users, purchases, shopping lists, shares), the JSON export formats (old files import unchanged) and the FR/EN UI.
- **Look (2026-10-18)**: "old red, modernised", unlike portfolio (dark/lime), auth (neo-brutalist) and media (library paper). Like workout it keeps the old app's own colours, made more polished (white cards, soft shadows, pills), but in cards' grey + Poké Ball red (`#d6262a`, not indigo as noted before) with Fredoka headings over Figtree (not Inter, which media uses) and card numbers in JetBrains Mono. Follows the system theme, with a neutral dark mode. Card tiles get a random holo foil on hover (pattern, angle, hue and direction picked per hover by a document `pointerover` listener outside change detection). Removed on 2026-11-21 on request, along with the hover lift: card tiles have no hover effect. Three takes were mocked on the Set detail page in light and dark: the planned "collector's binder" (binder blue-black, sleeve tiles, a stitched sheet with ring holes), this one, and a "Pokédex" look (red header, teal screen accents). The binder shipped first, then was replaced the same day by this take on request; only its random foil was kept. The page tokens keep their old `--color-*` names, so components restyle through them; the six identical per-component `.btn-danger` rules moved into the global stylesheet.

## Cutover tooling: backups, cert hook, CI (2026-10-18)

What the cutover needed from the repo, ported from the old repos and adapted to one stack:
- **Backups** (replaced on 2026-12-30, see "Backups on Google Drive"): one `pg_dump -Fc` of the `website` database a week (host crontab, `infra/backups/backup.sh`), the newest 7 kept on the VPS, the new one emailed through `msmtp` while under 20 MB, as `vps-edge` did. Chosen over disk only (no copy off the box) and an S3 bucket (an account and credentials for a small dump; ideas.md). The custom format replaces three plain SQL dumps: it's compressed and lets `pg_restore -n` take one schema out of the whole-database dump. The old script's embedding-column workaround is gone with Card Scan. The `cards_data` images aren't covered: the catalog image export zip is their copy.
- **Restore**: the whole database (`all`) or one app schema, chosen over whole-database only, so a bad cards import can be undone without rolling back everybody's workouts. A schema is dropped, recreated and reloaded in one transaction (`pg_restore -n` doesn't create the schema). `core` only comes back with `all`, since every app schema has FKs into `core.users`. Same type-the-name confirmation and backend stop as the old script.
- **Cert hook in the repo**: `infra/certbot/deploy-hook.sh`, installed as a symlink in certbot's `renewal-hooks/deploy/`, instead of a script written by hand on the box as with `vps-edge`. One cert path (`infra/ssl/alanbignon.com/`) instead of one copy per domain.
- **CI**: one GitHub Actions workflow (`ci.yml`): ruff + `black --check`, pytest against a Postgres 18 service on the dev port (so the tests need no change), every frontend project's tests; a push to `main` deploys over SSH (`git pull --ff-only && make prod`, then `docker image prune -f`) only when all three pass. Chosen over the old repos' setup (lint only, deploy on every push regardless) and over gating on backend tests only: a few more minutes per push for not shipping a broken frontend. The image is still built on the VPS, as the old repos did (building in CI is in ideas.md if memory runs short). Same secret names as the old repos.
- **No redirect for the old workout URLs**: workout moves from `alanbignon.com` to `workout.alanbignon.com` and the apex becomes the portfolio. Its paths are not redirected; its few users get the new address (ideas.md).


## Light/dark switch in every app, one choice saved on the account (2026-10-18)

- **Every app gets both themes**, chosen over a switch only in the two apps that already had a dark mode (workout, cards). The missing ones were derived from each app's palette rather than mocked first: a light portfolio (off-white paper, ink text, a darker lime readable on white), a dark media (ink-brown "library at night", cream text, lighter oxblood/teal/ochre), and a light and dark auth (light: the cobalt grid as before; dark: a near-black navy grid, same white-card/black-border/yellow-button brutalism, the card turned dark grey).
- **Three states**: System (default), Light, Dark. `System` follows `prefers-color-scheme`, as workout and cards did, so nothing changes for whoever never touches it.
- **One choice for every app**, saved in two places: a `theme` cookie on `.alanbignon.com` (host-only `localhost` in dev, where cookies aren't scoped by port anyway), and `core.users.theme` when logged in, like the language. Chosen over the cookie alone so the choice follows the account to another device, and over per-site `localStorage` (what the language uses logged out), which can't be shared across subdomains. The cookie is not HttpOnly: an inline script in each `index.html` reads it before Angular boots and sets `data-theme` on `<html>`, so the page never flashes the wrong theme. A logged-in user's saved theme wins over the cookie and rewrites it.
- **CSS**: each app keeps its default tokens on `:root` (light; dark for portfolio), and redefines them for the other theme under `:root[data-theme=…]` and under the matching `prefers-color-scheme` query guarded by `:not([data-theme=…])`. No class-based theme library. Auth's black was split into text, border and shadow tokens so its dark card keeps black shadows with off-white outlines.
- **Where**: an icon button in `ab-header`, next to the FR/EN switch, cycling System → Light → Dark (monitor/sun/moon icons, the label says the current one). Auth, which has no header, gets a picker on its account page next to the language one, as for the language.

## Safety worker for the old apps' service workers (2026-10-18)

The old `pokemon_cards` and `workout` apps registered an Angular service worker (`/ngsw-worker.js`) on `cards.` and `workout.alanbignon.com`. The new apps have none, and nothing removed the old one. Browsers that had used the old app kept serving its cached shell, which still checked the old `auth_token` cookie. It saw the user as logged out and sent them to the auth login page, which saw them logged in and sent them straight back: an endless redirect, in prod only. The old worker never removes itself: Angular's worker unregisters when `/ngsw.json` answers 404, but the edge's `index.html` fallback answers 200.

Fixed by serving a safety worker at `/ngsw-worker.js` on those two hosts, as Angular's docs recommend, over a `/ngsw.json` → 404 rule in nginx. A browser re-fetches the worker script on navigation even while the old worker is in control. The new script installs at once: it deletes the `ngsw:*` caches, unregisters itself and reloads the open tabs. Waiting on the old worker's own update check would take longer. The script is Angular's `safety-worker.js` plus that reload, kept in `projects/shared/public/` and copied into both builds through `angular.json` `assets` (one copy). The edge serves it `no-cache`. It can be dropped once old visitors are unlikely to come back. A real service worker for either app (ideas.md) would replace it under the same name.

## Cards: purchase lists from Cardmarket orders (2026-10-19)

- **What**: a "Liste d'achat" per bought Cardmarket order, filled by uploading the order page's article table saved as HTML, whose cards count as owned in the missing views until the package is marked received, which adds them to the collection.
- **One list per order**, over a single pooled list: packages arrive separately, and each one is checked and received on its own.
- **Parsed on the backend** from the `<tr data-article-id>` rows (set code + number from the card name, `Reverse Holo` or, on the French site, `Reverse` → `reverse`), over a client-side parse: testable with pytest next to the converter's matching, and the frontend only sends the file's text. Matching by set code + number, over the converter's name matching: Cardmarket's codes (`SVI`, `PAL`, …) are the catalog's, so it's exact. Other prints (ball reverses, stamps) aren't recognised; they are fixed by hand on the list.
- **The What I Paid total is entered at import**, pre-filled with Σ article prices: the table has neither shipping nor the order total.
- **Incoming counts as owned only where something is missing** (set page filter, missing exports, `/missing`), with a toggle; completion, the collection and decks stay on real ownership, so nothing claims cards that haven't arrived.
- **Received lists are kept** (read-only) as a record of what came in, over deleting them on receipt.

## Cards: shopping lists folded into purchase lists (2026-10-19)

- **What**: the Shopping Lists pages, routes and tables (`cards.shopping_lists`, `shopping_list_cards`, dropped with their rows by migration `0010`) are removed. A purchase list can now also be created empty ("New list"), its cards added by hand, instead of only from a saved Cardmarket order page.
- **Over keeping both**: a manual checklist with its own "secured" tally, unlinked to the collection, overlapped with a purchase list whose cards already count in the missing views and land in the collection on receipt.
- **Empty, over a pasted decklist**: cards are added one by one with the list's catalog search; the paste matching stayed with the converter and drafts.
- **The What I Paid entry is optional** on a manual list (created only when a total is entered, quantity 1, no source): a list made ahead of buying, or for cards already logged, shouldn't add a spend.

## Cards: purchase lists no longer create What I Paid entries (2026-10-19)

- **What**: creating a purchase list, by hand or from a Cardmarket order, no longer adds a What I Paid entry (nor does receiving it). The total entered is kept on the list (`purchase_lists.price`, migration `0011`), replacing the `purchase_id` link; the date field, which only dated that entry, is gone from both dialogs. Existing lists keep their linked entry's price; the entries themselves stay in What I Paid.
- **Over creating the entry with the list, or on Mark received**: What I Paid stays a log kept by hand; a list only tracks cards on their way, with its total for reference.
- Supersedes "The What I Paid total is entered at import" and "The What I Paid entry is optional" above.

## Workout: undoable delete and Repeat on the workouts list (2026-10-23)

- **What**: deleting a workout on `/workouts` hides the card and shows an Undo bar for 6 s; the `DELETE` is sent when the bar goes away or the page is left.
- **Over a soft delete** (`deleted_at` column, restore endpoint, purge job): no schema or API change; the only way to lose the undo is closing the tab within those seconds, which then deletes as asked.
- **Repeat** reuses `POST /session` with a `workout_id` (over copying the entries in the browser and adding them one by one), so a session from a workout is built exactly like one from a template.

## Cards: one missing-cards export modal, split by print (2026-10-25)

- **What**: the set page's and the Sets page's missing-cards exports became one modal (options first, then, on the Sets page, the set logos in collapsible series groups with each set's missing count and %), with several prints at once; the export puts standard and Additionals-named lines in one list and every other print in its own, in blocks of 150 cards.
- **Over**: two diverging modals (the combined one had no print choice and a separate set-picker step) and a single print per export.
- **Why**: a plain Cardmarket line (and any TCGplayer line) can't tell a reverse from a standard, so such prints are imported on their own and set by hand, while an Additionals line names its print and can share the standard list; blocks of 150 paste in one go; seeing which sets miss what before ticking them avoids exporting empty sets. The single-set `GET …/missing/text` is gone: the modal posts the set codes either way.

## Backend container: non-root `app` user (2026-10-26)

- **What**: the backend image runs as `app` (uid 1000) in dev and prod. Code and venv stay root-owned, so the process can't rewrite them; only `/data/cards` (`cards_data`) belongs to `app`. Existing volumes got a one-time `chown` (deployment.md "Stack").
- **Over**: running as root (the image default), and over a root entrypoint that fixes the volume's owner on every start and then drops privileges with `setpriv`.
- **Why**: a compromised backend no longer has root inside the container, which also limits the damage of any container escape. uid 1000 matches the usual host user, so files the dev container writes into the `./backend` bind mount stay the host user's. A one-time chown keeps the startup command simple and doesn't re-walk ~2 GB of images on every start.

## Supply chain: pinned actions and uv, dependency audit, Dependabot (2026-10-26)

- **What**: GitHub Actions pinned by commit SHA, uv pinned to one version in `backend/Dockerfile` and CI; a separate `audit` workflow (`pip-audit`, `npm audit --omit=dev --audit-level=high`) on push to `main` and weekly (not on PRs); Dependabot for actions and Docker images weekly, security-only for uv and npm.
- **Over**: tags (`@v4`, `uv:latest`), which whoever controls the upstream repo or image can move to new code that then runs in CI with the deploy SSH key, or in the backend image; and over no audit at all.
- **The audit doesn't gate deploy**: a CVE with no fix yet, often in a transitive package, would otherwise block every deploy; the red commit and the weekly run make it visible.
- **Only runtime deps, high and above, for npm**: the build toolchain (Angular CLI, test runners) never reaches the browser, and its low/moderate findings are mostly noise.
- **Images keep version tags, not digests**: python/node/nginx still get OS patches on each rebuild; only uv, the one `latest`, moved to an exact version.
- **No routine version PRs for uv/npm**: upgrades stay deliberate (`uv add "pkg>=X"`, Angular updates by hand); Dependabot keeps the SHA pins, which nobody would bump by hand, current.

## Cards: sale lists (2026-11-08)

- **What**: a "Liste des ventes": named lists of the cards the user is selling, created empty and filled by hand from the collection; "Mark sold" takes the whole list off the collection (history source `sale`) and keeps it read-only as history. Tables `cards.sale_lists` / `sale_list_cards` (migration `0013`), mirroring purchase lists.
- **Named lists, over one flat list**: one list per batch or buyer, sold in one go like a purchase list is received.
- **Copies on sale are reserved**: a print's copies on unsold lists ≤ owned − in normal decks, and decks, drafts, collection edits and imports can't take those copies, over only checking at Mark sold: a list can always be sold, and two lists can't sell the same copy. They still count as owned everywhere else, since they haven't left yet.
- **No price, no Cardmarket import, no "for sale" badge elsewhere** for now: just the lists.

## Cards: set divider generator (2026-11-09)

- **What**: the old cards repo's printable binder dividers (`documentation/docx/`) and their generator, ported as `domains/cards/set_divider.py`, run by `make set-divider CODE=… [HIGHLIGHTS="n n n"] [FORCE=1]` in a one-off backend container that mounts `documentation/docx/set_dividers` (the template `MEG_set_divider.docx` in, the new `<CODE>_set_divider.docx` out).
- **Clones a template divider and patches its XML**, as before: python-docx can't write the anchored images the layout needs.
- **Set facts from the catalog**, over the old lookup in `pokemon_set_dividers.docx`: CARTES is the set's number of catalog cards (the old count of scan files), SORTIE its `release_date`, so any imported set works without editing the master document. Images come from `CARDS_DATA_DIR`: the English logo, the symbol and the highlights' English standard scans (the full scans rather than the 300 px thumbnails, for print).
- **Highlights by rarity**, since the catalog has no printed card count to cut secret rares off by number: the 3 lowest-numbered distinct ex/V/GX Pokemon whose rarity is a regular one (Double Rare, Holo Rare V/VMAX/VSTAR, …), widening to every ex/V/GX card, then to every card. `HIGHLIGHTS` takes card numbers, over the old scan file names.
- **A make target in the dev stack**, over a standalone script: it needs the catalog and the `cards_data` volume, which only the containers reach.
- **Style B (2026-11-09)**: `STYLE=B` writes `<CODE>_B_divider.docx` on a plain white page by default (`white`: no background, the cards' shadows lighter, no dark halos behind the logo and panel, the panel solid dark), chosen after trying the backgrounds below. The other backgrounds use the logo's colours (its dominant saturated hues as a bright, mid and deep tone; a darkened yellow is turned to bronze so it doesn't go olive); `energy` was the first pick: soft orbs (bokeh, three blur depths) in the colours of the set's Pokemon types, as often as each type has cards (TCGdex details; the logo's colour when they're missing), screened over a dimmed glow of those tones. The backgrounds were rendered side by side (previews in `set_dividers/30C_B_backgrounds/`); all stay available with `BACKGROUND=`: `energy`, `glow` (the bright tone glowing in the upper middle under holo foil bands and glitter), `sunburst`, `spotlight`, `symbol` (the set symbol oversized and faint), `pokeballs` (outlines), `halftone`, `playmat` (felt and a stitched border), `foil` (brushed metal) and `series` (one fixed palette per series). Ruled out: the scans' colours (they ignore the set's branding), a card's artwork blurred as a backdrop (it muddied the page), the set symbol tiled small (lost behind the cards), and a per-set background image to supply by hand. Then up to 12 highlight cards scattered, only from the main set's regular ex/V/GX cards (the classic rule without its widening: fewer cards rather than an illustration, secret or other ultra rare; 11 for 30C; a set with none, e.g. an energy set, shows its own cards, however few), over the whole page as if tossed on a table (best-candidate sampling: each card's centre is the best of 8 random spots, the farthest from the cards already placed and from the logo, and of 6 such layouts the one whose two closest cards are farthest apart, then nudged at random: any number of cards covers the page and none hides behind the logo, while few candidates keep it loose and clustered rather than evenly spaced (80 spots and 40 layouts looked too orderly); over a jittered 3-wide grid, which left holes or a hidden card whenever the count wasn't a multiple of 3; card size from the count, the cards in a shuffled order, random tilt and size, seeded by the set code so a set always gets the same page, every card kept whole 0.3 in inside the sheet's edges since printers can't print the outer ~5 mm (cards running off the page came out cut, with a white border); over a fanned hand of cards, which left most of the page empty), then the logo and a dark rounded CARTES / SORTIE / CODE DU SET panel, each over a soft dark halo so they read over the cards. The whole page is drawn with Pillow at 300 dpi and placed as one picture behind the text of a new, margin-less docx, over patching the template's XML: a background, shadows, rotation and rounded corners aren't reachable that way, and the page can be previewed as a PNG (`PREVIEW=1`). The cost: its text isn't editable in Word (regenerate instead). Fredoka, the cards app's heading font, is vendored in `domains/cards/fonts` (OFL) since the backend image has no fonts.

## Tools: a sixth app, PDF tools in the browser (2026-11-15)

- **What**: `tools.alanbignon.com`, a new Angular app with five PDF tools (merge, extract/split, organize, images → PDF, PDF → images), granted per user like workout/cards/media (`'tools'` added to `core.user_apps`' check, migration `0014`). No backend domain, no schema.
- **In the browser, over a backend domain** (`pypdf` behind upload routes): files never leave the user's machine, which is the usual worry with online PDF tools; no upload limits, temp files, CPU load or rate limiting on the VPS. The cost: what browsers do badly (OCR, Office → PDF, real compression) is out of reach without a backend; see ideas.md.
- **No history**: nothing is stored, so there's no schema; a page forgets its files on reload.
- **Libraries**: `pdf-lib` to read and write PDFs (MIT, no dependencies, works on the raw bytes); `pdfjs-dist` (Mozilla, Apache-2.0) to render thumbnails and images, the only maintained renderer; `fflate` for zips, over JSZip (much smaller and faster); `@angular/cdk` drag-drop to reorder files and pages, over native HTML5 drag and drop, which doesn't work on touch screens.
- **Login required**, like every app but the portfolio, over a public app: it stays a personal tool.
- **Look**: "Workbench" (cool grey, cobalt, Space Grotesk / Inter / JetBrains Mono), from a mockup, so it differs from cards' red, media's oxblood, workout's rose-brown and the portfolio's lime.

## Media: books and videos split, owned books only, a journal (2026-11-20)

- **What**: the library splits into **Bibliothèque** (`/books`, books) and **Vidéothèque** (`/videos`, films and series), each with its own Add button into the shared `/add` (type preset by `?type=`); a new **Journal** page (`/journal`) lists what was started and finished in a month or a year. The detail page moves to `/entries/:id` (the old `/library` URLs redirect). `owned_formats` becomes a boolean `owned` (migration `0015`).
- **One `owned` flag, books only, over formats**: only paper books are owned in practice; formats (ebook, audiobook, DVD, Blu-ray…) were never used to filter. Existing books with any format became owned; films' and series' formats were dropped.
- **Statuses unchanged** (want / in progress / done / dropped for every type), independent of ownership: any combination is possible.
- **One `library_entries` table and one `/add` page, over separate book and video tables**: the split is only in the pages and a `shelf` filter on the API, so sessions, rules and the catalog stay shared.
- **Journal from the existing sessions**, over a separate log table: each session's start and finish dates are the events, so editing a session's dates updates the journal. It shows both starts and finishes.

## Tools: sign / add an image to a PDF (2026-11-20)

- **What**: a sixth tool, `/sign`: place uploaded JPG/PNG images or a signature drawn on a pad onto any pages of a PDF, move and resize them, save the PDF with them drawn on top. In the browser like the other tools; no new library.
- **Drawn on the existing pages with pdf-lib**, over flattening pages to images: the text stays text and the file stays small. Placement is stored as fractions of the page as shown (pdf.js applies `/Rotate`) and mapped onto the page's crop box at save, so images land upright on rotated pages.
- **Our own drawing pad** (a canvas and pointer events, ~150 lines), over the `signature_pad` library: plain strokes are enough, and it saves a dependency. Output is a transparent PNG cropped to the strokes.
- **"Remove white background" on a canvas**, on by default for JPGs: a signature photographed on paper otherwise comes with a white box. A threshold with a soft edge, over a full background-removal model, which would be far heavier for no gain on ink on paper.
- **Nothing remembered**, over an opt-in "remember in this browser": a stored signature is sensitive, and the app's rule is that a reload forgets everything.
- **Not a digital signature**: it's a picture of a signature, with no certificate or tamper-proofing (see ideas.md for form filling and text fields).

## Media: book series, quick add, undated reads (2026-11-20)

- **What**: per-user book series (`media.book_series`, `library_entries.series_id` / `series_volume`), one card per series on the Bibliothèque and a series page with bulk marking; one-tap add buttons on search results and a **More results** page for Open Library; undated reads (`reading_sessions.undated`). Migration `0016`.
- **Series per user, over the shared catalog**: Open Library's series data is sparse and inconsistent, so the grouping is the user's own, like their notes. Books only for now (film sagas stay in ideas.md).
- **Read and Owned as toggles on each result, over one button per combination**: a combined "+ Read & owned" button vanished after the first tap, so the other half couldn't be added; the toggles stay and change the same entry (search results carry the entry's status and ownership for that).
- **Volumes added from search, one tap each, over a range form creating manual volumes**: every volume keeps its Open Library cover and data. The series page's **Add volumes** opens the add page tied to the series; the volume number is read from the title, else the next one. The cost: one source lookup per volume (a few seconds each, run in parallel).
- **Undated read as a session flag, over status only**: it still counts as a read in the history and can get dates later, and the Journal leaves it out. The entry page asks each time (Read today / date unknown); the search buttons and the series page's bulk marking always use date unknown, since bulk adds are mostly old reads.
- **Paging books only**: TMDB's 10 results per search are enough for films and series.

## Media: drag books into series, add library books to a series, change covers (2026-11-20)

- **What**: on the Bibliothèque, dropping a book on another makes a series of the two (dropping on a series card adds it); the add page in series mode lists the library's books in no series, and search results already in the library get **Add to the series**; the entry page can replace the cover (file or URL); the series page becomes a poster grid. No migration.
- **`@angular/cdk` drag-drop, over native HTML5 drag and drop**: same reason as tools (native doesn't work on touch screens), with a long-press start on touch so a swipe still scrolls. No drop list: a free drag, and the card under the pointer is the target.
- **Drop runs the existing endpoints** (create series, then one PATCH per book), over a dedicated "merge" endpoint: two or three calls, and the series and volume rules stay in one place.
- **A changed cover replaces the shared catalog cover, for everyone who has the item**, over a per-user override: simpler (no new table), and a better cover is better for everyone. The cost: one user's choice changes it for the others.
- **Upload as the raw body, over multipart**: no `python-multipart` dependency, like the cards image import.
- **Cover URLs fetched by the server, guarded**: http(s) only, every hop's host must resolve to public addresses (redirects followed by hand, 3 at most), raster types only, read up to 2 MB; the browser can't fetch most image hosts itself (CORS). DNS rebinding between the check and the request is not covered.
- **Cover URL versioned by the item's `updated_at`** (`?v=`), over dropping the immutable cache: covers stay cached for a year, and a replaced one gets a new URL.

## Media: Google Books replaces Open Library (2026-11-20)

- **What**: book search, details and covers come from the Google Books API (`/volumes`, `/volumes/{id}`) instead of Open Library; `media_source` value `openlibrary` renamed to `googlebooks`. Migration `0017` turns the existing Open Library books into `manual` items (data and covers kept, no longer refreshed), since a work id has no Google Books equivalent and there was almost no data to carry over.
- **Key required** (`GOOGLE_BOOKS_API_KEY`, sent as the `X-Goog-Api-Key` header so it never shows in logged URLs), over anonymous calls: the anonymous quota is shared and low. Without it book search answers 502, like TMDB without its token.
- **One edition per row, over a work with EN/FR titles**: a Google Books volume is one edition in one language, so its title and description are stored as they are (`title_fr` / `synopsis_fr` stay null for books). An **EN / FR** toggle in the add page's search bar restricts results to that language (`langRestrict`), defaulting to the UI's, because the user owns books in either language.

## Media: series page without bulk marking (2026-11-20)

- **What**: the series page's bulk bar (volumes from – to, Mark read / owned / not owned) and its `POST /series/{id}/mark` endpoint are removed. Volumes are marked one at a time on the series page (Read, owned toggle), or in one tap each when added from search.
- **Why**: the user didn't want the bar on the page; nothing else used the endpoint, so it went too rather than staying as dead code.

## Media: own confirm and prompt dialogs (2026-11-20)

- **What**: every browser `confirm()` / `prompt()` in media (remove an entry from its page or card, delete a read, delete a series, name a new series from the entry page or a drag and drop) goes through a `Dialogs` service (`ui/dialogs.ts`) whose `confirm()` / `prompt()` return a Promise, rendered by one `<ab-dialogs>` in the app shell.
- **Native `<dialog>` with `showModal()`, over a hand-made overlay** (like workout's and cards' modals): the browser gives the focus trap, Escape (`cancel`), the `::backdrop` and the top layer for free. Media-only for now; the other apps keep their own modals.
- **A service returning a Promise, over a modal per page**: the call sites keep the `if (!(await confirm(...))) return;` shape of the browser API they replace, and tests stub the service instead of `window`.

## Media: ISBN search and barcode scan (2026-11-20)

- **What**: the add page gets an ISBN field (books) that searches Google Books with `isbn:` only, and a camera button next to it that reads a book's EAN-13 barcode, fills the field and runs the search.
- **`barcode-detector` (npm), over the native `BarcodeDetector` alone or `@zxing/browser`**: it uses the browser's `BarcodeDetector` where there is one (Chrome on Android) and otherwise ZXing compiled to WebAssembly, so it also works in Safari on iPhone, which has no native one; `@zxing/browser` is pure JS and in maintenance mode. The scanner and its decoder load only when the camera button is first tapped.
- **The `.wasm` served by media itself, over the package's jsDelivr default**: `zxing_reader.wasm` is copied from `node_modules/zxing-wasm` into the build (`angular.json` assets) and pointed to with `setZXingModuleOverrides({ locateFile })`, so scanning makes no third-party request and the decoder always matches the installed JS.

## Media: editable book details, no catalog refresh (2026-11-20)

- **What**: on a book's entry page, its title, author(s), year, ISBN, genres and description can be edited (`PUT /api/media/library/{id}/item`).
- **Edits go to the shared catalog row, over a per-user override**: same as Change cover, one row for everyone who has the book. Overrides would need extra columns and a merge everywhere a title is shown, for a library that is in practice one person's.
- **`make media-refresh` / `make prod-media-refresh` (`domains/media/refresh.py`) deleted, over skipping edited rows or turning them `manual`**: a refresh would overwrite hand edits, and it was only useful once after a column was added. Turning edited books into `manual` items would drop their Google Books id and break the add-twice dedup. A new column that needs backfilling gets its own one-off script or migration instead. Supersedes "Metadata refresh" in the media port entry above.

## Cards: the HTML import deletes prints the source no longer shows (2026-11-21)

- **What**: when the HTML import matches a card, its prints the saved pages no longer show (other than `standard`) are deleted, with every use of them (owned copies, deck and draft lines, purchase and sale list lines, collection history) and their scan files. The step's result gains `prints_removed`. Cards no longer in the source are still kept.
- **Why**: a French page saved with cards 1–53 missing paired each English card with the French one 53 further on, and the union of both pages' prints gave cards prints of other cards (reverses on V cards, Durant with EUIC/NAIC stamps). Re-importing the corrected page fixed names and scans but kept those prints, since the import only ever added.
- **Deleted even when used, over keeping used ones or refusing the import**: such a print doesn't exist, so a copy or line on it is wrong data anyway; the user chose a clean catalog over reviewing those cases by hand.
- **Image cache unchanged**: `/images/` stays `immutable` for a year. A scan re-downloaded under the same path still shows the old one in a browser that cached it until that browser's cache is cleared; `no-cache` was tried and dropped.

## Cards: scan downloads fetch each missing scan on its own (2026-11-21)

- **What**: `scrape_images` fetches every recorded URL whose scan isn't saved, French and English alike. Before, a card's French standard scan was only fetched along with its pending English one, and a print with either scan saved was skipped, so a French URL that appeared later (FST's cards 232–284, missing from the first French page) was never downloaded.
- **`no_scan` on the `standard` print too, over retrying every run**: a French standard scan the CDN redirects is skipped from then on, like other prints; a pending English standard scan is still always asked for (the card needs it, or the French fallback). Cleared by the import when a URL appears or changes, and by deleting the scans.

## Cards: thumbnails for every print, not only standard scans (2026-11-21)

- **What**: the thumbnail step and scan downloads make the 300 px thumbnail of every downloaded scan (reverse, balls, stamps, holos), with the same `thumbnails/` path rule as standard scans. Deck rows, drafts, combats and the Browse, Collection and shared-set print tiles load them; the card detail's large image and the set page's tiles keep the full scan.
- **Why**: decks now show each print's own scan, so a deck with many reverses loaded dozens of full scans where it used to load thumbnails.
- **Missing thumbnail → its full scan, `no-cache`, over a broken image or a client-side fallback**: on `/images/` and the share route, so nothing breaks between a download and its thumbnail (or before an existing catalog's first run of `generate_thumbnails`), and the browser picks up the thumbnail once it exists instead of caching the scan for a year.

## Tools: paint mixer with a backend (2026-11-22)

- **What**: a seventh tool, `/paint`, finds how many drops (0–5 each) of the user's base paints recreate a colour picked on a photo. Paints and recipes are saved per account, in a new `tools` schema behind `/api/tools`.
- **A backend domain for tools, over `localStorage`**: the user wants the same paints and recipes on phone and PC. The PDF tools stay browser-only, and the photo is never uploaded: only the colour picked is used. Supersedes "no backend domain and no schema" for tools.
- **`spectral.js` (MIT), over Mixbox or plain RGB averaging**: RGB averaging makes blue + yellow grey; `spectral.js` simulates pigments with Kubelka-Munk on 38 spectral bands built from the sRGB colour. Mixbox is more realistic but free only for non-commercial use. A drop count `d` is passed as the factor `√d`, since the library squares factors: each paint's weight is then proportional to its drops (times the library's luminance term).
- **Brute force, over an optimizer**: 0–5 drops of at most 6 paints is 46,655 mixes, a fraction of a second in the browser, and finds the true best whole-drop recipe. The cap of 6 paints in the search keeps it there (7 would be 280,000).
- **OKLab distance (×100), over CIEDE2000**: `spectral.js` already gives OKLab, which is perceptually uniform enough to rank mixes; CIEDE2000 would need its own implementation for little difference here.
- **Recipes copy each paint's name and colour (jsonb), over references to `tools.paints`**: editing or deleting a paint later never changes a saved recipe.

## Tools: Transfer, files and texts between the user's devices (2026-12-05)

- **What**: an eighth tool, `/transfer`: upload files (up to 500 MB each, 5 GB per user) or paste texts/links on one device and get them on another. Kept until deleted. New `tools.transfer_files` and `tools.transfer_snippets` tables, files on a new `tools_data` volume.
- **Files on a volume (`TOOLS_DATA_DIR`) with a row per file, over `bytea` in Postgres**: as cards' images, not like media's covers (≤ 2 MB). Files of hundreds of MB would bloat the database and the weekly dump, which is emailed only under 20 MB. The cost: files aren't in the backups, acceptable for a transfer box (the texts are, being rows).
- **Kept until deleted, with a 5 GB quota, over auto-expiry**: the user wants a drop box, not a one-shot transfer. The quota keeps the VPS disk in check without a cleanup job.
- **Raw request body streamed to disk, one file per request, over multipart**: FastAPI's `UploadFile` spools the whole file to a temp file before the route runs, doubling disk use and checking the size only afterwards; reading `request.stream()` writes once and stops at the limit. The name goes in the query string. The edge gets its own `^~ /api/tools/transfer/files` location (500 MB body, unbuffered), like cards' images import.
- **Always served as an attachment with `application/octet-stream` and `nosniff`, over inline previews**: an uploaded HTML or SVG opened inline would run on `tools.alanbignon.com`, with the user's session. Previews are left for later (ideas.md).
- **Reload on `visibilitychange`, over polling or websockets**: the flow is "send from one device, then pick up the other"; switching to the app is when the list must be fresh. Nothing to run while the page sits open.
- **Orphan sweep at startup, over deleting files in the account deletion path**: account deletion cascades in the database only; a sweep of files without a row also covers crashes mid-upload and restored `tools` dumps, with one piece of code.

## Development workflow: GitHub issue → branch → pull request, driven from Claude Code (2026-12-05)

Work goes through GitHub instead of straight commits on `main`: a discussion ends as an issue (`/issue`: context, decisions, scope, acceptance, docs to touch), an issue is picked (`/issues`) and gets its own branch (`/branch <n>` → `feature/<n>-…` from `origin/main`), and the branch ends as a pull request (`/pr`: size and docs check, `make lint`, tests, `Closes #<n>`) that the user reviews and merges. Chosen over committing on `main` because `main` deploys to prod on every push: a PR runs CI before anything ships, and the issue keeps the decisions next to the code that implements them. `documentation/` is updated on the branch, in the same PR as the code, not when the issue is written.

The rules live in `.claude/` and are enforced by hooks rather than only written down: `git-guard` blocks commits and pushes on `main`, force pushes, `gh pr merge` and `Co-Authored-By` trailers (commits carry no AI attribution); `protect-env` keeps the real env file out of reach; edited files are formatted on save (ruff + black for the backend, Prettier through the `frontend` container) and `ruff check` runs before each reply, like CI. Coding rules are split per path (`python`, `fastapi`, `database`, `tests`, `angular`, `css-html`) so only the relevant ones load. Adapted from another project's GitLab/Django setup: `glab` became `gh`, flake8/mypy became ruff, and the commit format is this repo's app-scoped conventional commits.

## Workout entries editor: list + selected entry, CDK drag-drop to reorder (2026-12-05)

The entries editor (workout, template and circuit forms) became a list of entries on the left and the selected entry on the right (a table of its sets), over one tall card per exercise with a grid of spinner inputs, which made an 8-set exercise a screen long. Picked from mockups (option "E" of five). Entries reorder with `@angular/cdk` drag-drop (already used by tools and cards) instead of ▲▼ buttons, with a long-press start on touch and Alt + ↑ / ↓ as the keyboard path, since CDK drag has none. The fields shown per exercise moved from an all-or-default ⋯ toggle to one chip per field.

## Prettier in lint, audit off pull requests (2026-12-06)

- **What**: `make lint` also runs `prettier --write` on the frontend (in the `frontend` container, the host's Node being too old), and CI's `lint` job runs `prettier --check`; the whole frontend was reformatted once. The `audit` workflow no longer runs on pull requests, only on push to `main`, weekly and by hand.
- **Over**: Prettier only from the on-edit hook, which skips files edited while the container is down or outside Claude, so 60 files had drifted; and the audit on every PR.
- **Why**: formatting is now enforced like black on the backend. The audit's findings are about dependencies, not the PR's change, so on a PR they only added a red check unrelated to the work; the push to `main` and the weekly run still catch them.

## Workout: equipment ticked on each logged exercise (2026-12-06)

- **What**: every exercise entry (workouts, live session, templates, saved circuits) records zero, one or several equipments, among its exercise's (link tables `workout_exercise_equipments`, `template_exercise_equipments`, `saved_circuit_exercise_equipments`, migration `0020`). Strength progression has one line per exercise and equipment combination.
- **Over**: grouping separate exercises under a parent movement, or merging near-duplicates ("Chest press" on a Basic Fit machine vs with dumbbells at home) while ignoring equipment.
- **Why**: one exercise per movement keeps the catalog and the stats together, and the entry says what was used, so machine and dumbbell weights are never mixed in one progression line.
- **Link tables per entry kind, checked in the API, over a composite FK to `exercise_equipments`**: a composite FK would need the exercise id copied on each link and kept in step on merge. Instead writes are checked (422), taking an equipment off an exercise unticks it on that exercise's entries, deleting an equipment cascades, and a merge gives the kept exercise the merged one's equipment so moved entries keep theirs.
- **Exports write `equipments` only when some is ticked**: files without equipment keep the old shape, and older files import unchanged.
- **Progression colours (`--wk-series-1…4`, light and dark), over the app's muted chart tones**: one line per equipment combination needs up to four series told apart; the rose-brown / blue-grey tones failed a palette check (too grey, and pairs too close for colour-blind readers). A validated blue / orange / aqua / yellow set passes in both themes; lines with none ticked stay neutral grey, and the named chips above the chart plus the text tooltip keep identity from resting on colour alone.

## Workout: settings defined on each equipment, values per entry (2026-12-06)

- **What**: an equipment has its own list of settings, each named freely with a type, `text` or `number` (`equipment_settings`, migration `0022`). Each exercise entry records a value per setting of the equipment ticked on it (`workout_exercise_settings`, `template_exercise_settings`, `saved_circuit_exercise_settings`). A live session pre-fills them from the user's latest entry with that exercise and equipment.
- **Over**: a free-text note per entry (issue #16's first plan: unstructured, retyped every session, nothing to pre-fill field by field); a fixed list of settings (seat height, incline, pad…) that fits no machine exactly; a note per set (the same for every set); one setup per user and exercise (no history).
- **Why**: settings belong to the machine, not the exercise; since entries record their equipment (#22), values hang off it naturally and carry forward per machine. A `text` setting covers what a free note would.
- **Values keyed by (entry, setting), checked by the API, over a composite FK to the entry-equipment link**: build paths would have to know each setting's equipment before writing. Instead writes are checked (422) and the places that untick an equipment (session tick, an exercise losing an equipment) delete its values; deleting a setting or equipment cascades.
- **Two typed columns with a check over one text column**: numbers stay numbers in the API and in files, and the type lock (409 once a value exists) keeps them consistent with the setting.

## Cards: Cardnexus text format, expansion names in a code table (2026-12-13)

- **What**: a third text export format, `cardnexus`, beside Cardmarket and TCGplayer, in the missing-cards, deck and draft exports: `<qty> <name> (<EXPANSION-CODE>) <number>`, names always English, every print written like the standard one. Our set codes map to Cardnexus's own expansion codes (its expansion pages' slugs in capitals, e.g. `ME06-DELTA-REIGN`) through a table in `domains/cards/cardnexus.py` (taken from cardnexus.com's Pokémon expansions page), with the subsets Cardnexus lists apart (Trainer Galleries, Galarian Gallery, Shiny Vault, Classic Collections) cut from our sequential numbers.
- **Over**: an admin-editable "Cardnexus name" per set (a migration and a screen for about fifty static names, and the subset split still needs code); the Cardnexus CSV import (it fills the inventory, while the need is a shopping list); `*F*` for reverses (Cardnexus's foil marker doesn't apply to Pokémon cards). Reverses get their own list, as for Cardmarket, and their print is set by hand in Cardnexus.
- **Why**: Cardnexus matches on its expansion names, not our codes or titles. Sets change a few times a year, the same pace as the Cardmarket overrides already kept in code. Still to check with real pastes: ball prints of PRE/BLK/WHT/ASC (separate cards on Cardnexus), promo and subset number formats.

## Dev frontend: one hot-reload app, the others served static (2026-12-16)

- **What**: the dev `frontend` container runs `ng serve` only for the app named by `HOT` (required: `make up HOT=cards`). The other five are built once at start, one after another, and served by a small dependency-free Node server inside the same container (`frontend/dev-static.mjs`: SPA fallback, `/api` proxied). `make f-rebuild` rebuilds them. Compilers are capped (`--max-old-space-size=768`, one build worker, no parallel TS); `--poll 2000` and `APPS=` are gone. The container uses `init: true`.
- **Over**: one `ng serve` per app (about 1 GB each, 4.5 GiB for all six); `APPS=` to start only some (the others were simply down, breaking the login redirects between apps); a separate nginx dev container for the static apps (one more service and config); merging the apps into one Angular app or a programmatic multi-app builder (far larger changes); turning type checking off.
- **Why**: only one app is edited at a time, so the others don't need a live compiler, but they must still answer for the cross-app flows (login on auth, the portfolio home). The container drops to about 1.3 GiB. Without polling, file events from the WSL filesystem drive the rebuilds. tini as PID 1 reaps the helper processes each `ng build` leaves behind; with the script as PID 1 they ended its `wait -n` and stopped the container.

## Auth: personal MCP tokens, granted by an admin (2026-12-16)

- **What**: MCP clients (AI assistants, IDEs, scripts) reach the site's MCP server with a personal bearer token (`Authorization: Bearer abm_…`), created by the user on the auth app's `/mcp` page. Only users an admin has given MCP access (a `core.user_apps` row with `app = 'mcp'`, admins always) can create them. Tokens live in `core.mcp_tokens`: SHA-256 only, 30 days fixed, at most 5 active per user, scopes per app (`read` or `write`) chosen at creation. Every request acts with the token's scopes ∩ the user's current grants. The MCP's tools are declared once in `core/mcp_catalog.py`, which both the token API (allowed scopes, the page's list) and the MCP server read.
- **Over**: OAuth (MCP clients that talk to remote servers generally accept a fixed bearer header, and OAuth would mean an authorization server, dynamic client registration and consent screens for a handful of users); reusing the session JWT (15 minutes, cookie-bound); argon2 for the token hash (the token is 256 bits of randomness, so a fast hash is safe and lets the lookup use a unique index); a separate grants table for the MCP (the `user_apps` row already gives the admin page's "saves at once" checkbox and the "no row, no access" rule).
- **Why**: the smallest thing any MCP client able to send an HTTP header accepts, with no tie to one client. A fixed lifetime and a cap bound what a leaked token can do; the `abm_` prefix makes one easy to spot in a leak scan. Checking grants on every request means removing an app or the MCP from a user wins over any token already issued. The MCP grant is not in `APPS`: it isn't an app (no site, not in `user.apps`), so it has its own admin route and is kept when an admin replaces the app list.
- **The tool list before the server**: the media read tools of issue #45 are declared now, so tokens with `media:read` can be created before the server exists; the server registers exactly those tools.

## MCP server: one for the site, official SDK, stateless HTTP (2026-12-16)

- **What**: one MCP server, `https://mcp.alanbignon.com` (the edge sends `/` to the backend's `/mcp`), built with the official Python `mcp` SDK 2.x (`MCPServer`), stateless Streamable HTTP with JSON answers, served as a route of the FastAPI app (the SDK's session manager runs in the app's lifespan). An ASGI wrapper checks the personal token (`core/mcp_tokens.py`) before the SDK sees the request and leaves the caller on the request; an SDK middleware hides from `tools/list`, and refuses on `tools/call`, every tool of an app the caller can't read. Each app's tools are in `domains/<app>/mcp_tools.py`, wrappers over the same service code as the routes (media: `library.py`), registered with `@mcp_tool(name)`, which takes the description and app from `core/mcp_catalog.py` and fails for a name that isn't there. Tools read only, marked `readOnlyHint`.
- **Over**: a `domains/mcp` package (issue #45's plan): it would import every app's domain, which the backend rules forbid, so the server sits in `core/` and each app registers its own tools; a separate MCP process or container (one more service for a few read queries); stateful sessions (state per connection on a single backend process, for nothing the tools need); the SDK's OAuth resource-server mode (`token_verifier` + `AuthSettings`, it advertises OAuth metadata that would send clients into an OAuth flow we don't run); the SDK's DNS-rebinding check (on by default, it rejects any Host but localhost: it guards unauthenticated local servers, and every request here needs a token a rebinding page can't have).
- **Why**: the smallest setup any remote MCP client can reach, tied to none; reusing the service functions keeps tool results equal to what the app shows (tested against the routes). Tests talk JSON-RPC to the real `/mcp` route rather than the SDK's in-memory client, which can't carry the HTTP bearer token the access rules depend on.

## MCP: compact, paged answers instead of the routes' shapes (2026-12-16)

- **What**: the media MCP tools still call the same `library.py` functions as the routes, but their lists answer MCP-specific schemas (`schemas.EntryBrief`, `SeriesBrief`, `LibraryPage`, `JournalBrief`): no synopsis, cover flag, timestamps or source ids. `media_list_library` is paged (`limit` ≤ 100, default 25, `offset`, with `total` and `next_offset`); `media_get_entry` keeps the full detail. A `media_journal` tool exposes the journal, whose logic moved from the router into `library.py`.
- **Over**: answering exactly the routes' JSON (the first version: a real library of 356 entries came to about 440,000 characters, more than an MCP client takes); paging in SQL with a count query (a personal library is a few hundred rows, and slicing the route's own result keeps its filters and sort the single source of truth); a cursor (an offset is simpler, and the library rarely changes during a conversation).
- **Why**: the routes' shapes serve the Angular UI; a model needs the fields it reasons about, a bounded answer and the total so it knows when to filter instead. The tests still compare each tool with its route, through the compact form.

## MCP: answers without null fields, every list in an object (2026-12-16)

- **What**: every MCP answer model derives from `core/mcp_answers.McpAnswer`, whose serializer drops null fields (each nested answer drops its own); nullable fields default to `None` so the output schema doesn't require them. Lists answer an object with a named field and a `total` (`{total, genres}`, `{total, series}`), like the library page. `media_get_entry` answers its own `EntryFull` (a compact entry plus synopsis, notes, sessions…) instead of the route's `EntryDetail`, and journal events name their entry with `{id, type, title, rating}` only.
- **Over**: `exclude_none` on each dump (the SDK dumps the returned model itself, with nulls); returning a hand-built `CallToolResult` (the SDK still validates it against the model, which would require the fields); patching the output schemas in the middleware; keeping bare lists, which the SDK wraps as `{"result": [...]}` and turns into one text block per item.
- **Why**: on a page of entries most fields are null (no series, no season, no rating yet) and only cost the model tokens; one shape for every answer is easier to read. A test validates each tool's answer against its published output schema, as a strict client does: a client that kept an older schema rejects every answer once a shape changes, until it fetches the tool list again (seen with Claude Code after #54), so shapes should change rarely.

## CI: test database from Amazon ECR Public, not Docker Hub (2026-12-16)

- **What**: the backend CI job's Postgres service pulls `public.ecr.aws/docker/library/postgres:18-alpine`, Amazon ECR Public's copy of Docker's official image. Dev and prod (compose files, Dockerfiles) still pull from Docker Hub.
- **Over**: Docker Hub (GitHub's runners share IPs, so anonymous pulls hit its per-IP limit and the job failed with a 429 before any test ran); logging in to Docker Hub (an account and a secret to keep, still Docker Hub); the runner's preinstalled Postgres (an older major version than dev and prod); Google's `mirror.gcr.io` (a cache that keeps only popular tags).
- **Why**: the same image with no account or secret, from a registry runners don't get throttled on. Dev and prod pull from their own IP and have never hit the limit.

## Media: webtoons from AniList, progress by chapter (2026-12-16)

- **What**: a fourth media type, `webtoon`, searched and filled from AniList's public GraphQL API (new `anilist` source; manual add works too). Progress is the last chapter read (`library_entries.current_chapter`, +1 chapter action), with the total (`media_items.chapter_count`) when AniList knows it. Webtoons get their own `webtoons` shelf; ownership and book series stay books-only.
- **Over**: MangaDex (French titles sometimes, but weaker coverage of official webtoons and unreliable chapter counts); manual entry only (no covers or metadata); filing webtoons as books (no chapter progress, and Google Books doesn't list them); season + chapter progress like series (webtoon "seasons" are breaks, not separate counts).
- **Why**: AniList needs no key, lists Korean, Chinese and Western webtoons with covers, staff, genres and a chapter total once finished. AniList puts them under `MANGA`, so the search leaves Japanese titles out to keep manga from crowding the results. +1 chapter is never refused at the known total: webtoons keep going and the total can lag.

## Media: write rules out of the router, into `editing.py` (2026-12-16)

- **What**: every media write (search, add from search or by hand, entry edits, book details, status actions, sessions, book series) moved from `router.py` into `domains/media/editing.py`, FastAPI-free like `library.py`: `(db, user, …)` in, API schema out, committed. A refusal is a domain error the caller translates: `library.NotFoundError` (404), `rules.RuleError` and `editing.ConflictError` (409), `editing.InvalidError` (422), `sources.SourceError` (502); the router does it in one `_http_errors()` context manager. Routes, status codes and messages are unchanged. Covers stay in the router (no MCP tool will change them).
- **Over**: MCP write tools calling the routes' functions (they raise `HTTPException` and need FastAPI's dependencies); copying the rules into `mcp_tools.py` (two places to keep in step).
- **Why**: the MCP write tools (#61) must apply exactly the rules the app applies, with the same messages; one service both sides call is how the read tools already work.

## MCP: write tools, behind a `write` scope that includes read (2026-12-16)

- **What**: the MCP server now serves write tools. A token's level per app is `read` or `write`; a read tool needs either, a write tool needs `write` (checked in the `tools/list` / `tools/call` middleware and again in `tool_user`). Media's first two: `media_search_catalog` (Google Books, TMDB, AniList, same rules as `GET /search`) and `media_add_from_search` (same as `POST /library/from-search`; the source follows from the type). They call `editing.py`, and a refusal is a tool error with the route's message. Write tools aren't marked `readOnlyHint`; the catalog entry's `open_world` marks the two that reach a metadata source (`openWorldHint`).
- **Over**: separate read and write scopes a token holds both of (a write without read is useless); the search as a read tool (it calls outside APIs on the site's keys, and is only there to pick something to add); taking `source` as an argument (one more way to be wrong: each type has one source).
- **Why**: logging a read from an MCP client without opening the app, with the app's own rules (#61). Adding only from a catalog keeps the shared catalog rows clean; edits and status actions come next, deletes stay in the app.

## MCP: media edit tools, few and partial (2026-12-17)

- **What**: seven media edit tools over `editing.py`: `media_update_entry` (the `PATCH` fields, with a `clear` list; a value and a clear for the same field are refused, not resolved), `media_entry_action` (start / finish / drop / next_episode / next_chapter in one tool), `media_add_session` and `media_update_session` (session ids now in `media_get_entry`; partial, with a `clear` list, so changing one date never erases the other and only clearing the finish reopens a read), `media_create_series`, `media_rename_series` and `media_edit_book_details` (only the fields given change). No delete tool. Write tools answer the entry without its synopses (`schemas.EntryChanged`): `media_get_entry` has them, and a +1 chapter answer was mostly synopsis.
- **Over**: one tool per route (fourteen tools: a longer list for the model to read on every call); `null` to clear a field (an MCP client can't tell a null argument from a missing one, so a forgotten field would be erased); a full replace for book details and sessions like the routes (the model would have to resend every field and could blank one by mistake: a session updated with only its start lost its finish and reopened).
- **Why**: a short, safe tool list. A refusal is the route's own error message, so the model can say why; deletes stay in the app, where a mistake is seen before it happens.

## Media: source errors name the item, never the URL (2026-12-17)

- **What**: a failed request to TMDB, Google Books or AniList becomes a short `SourceError` (`sources/http.py` `failure()`): a 404 is `NotAtSourceError`, which each source's `details()` rewords as "No film 999 on TMDB", "No Google Books volume …", "No AniList entry …"; another status is "TMDB failed (HTTP 500), try again later"; no answer is "… could not be reached, try again later". The raw httpx error (URL, MDN link) only goes to the log.
- **Over**: `str(exc)` of httpx's error, which the 502 and the MCP tool error showed as is (a URL and an MDN link mean nothing to a reader or a model, and the URL is internal detail).
- **Why**: the message reaches people (the app's error banner) and models (MCP tool errors), who need to know what is missing, not where it was asked.

## Screenshots with Playwright on the host (2026-12-18)

- **What**: a `screenshot` skill lets Claude look at a frontend change. Playwright for Python runs on the host (`uv run --no-project --with playwright`, Chromium installed once), logs in with the dev account through the page's own `/api/auth/login`, runs a short steps script Claude writes for the change (desktop, phone, the states it touches, dark mode) and saves PNGs in the session scratchpad, which Claude reads and reports on. The server is the running stack when it serves the same checkout with that app hot, otherwise a preview `ng serve` of the checkout (worktrees included) on the app's port + 10. `/pr` runs it for a visual change.
- **Over**: leaving every visual check to the user (the old rule: Claude never launched the app); the generic `run` skill (still forbidden: it doesn't know this stack); Playwright in its Docker image (a container reaching the preview by its name got a 403 from the dev server's host check, and the user wants the browser on the host); screenshots attached to the PR or kept as visual-regression baselines (heavier, public, and nothing to compare against yet).
- **Why**: tests and compile logs don't show a layout. On #69 (sale panel) shots of every state confirmed the behaviour before review, a check otherwise left to the user (#70).

## Cards: catalog and collection reads out of the routers (2026-12-17)

- **What**: the cards read queries the MCP tools (#66) need moved from `routers/catalog.py` and `routers/collection.py` into `domains/cards/catalog.py` (browse, one card, filter values, set completion, a set's cards, missing summary and the ordered missing cards; `incoming_copies` from the purchase-lists router) and `domains/cards/collection.py` (card output, collection search, filter options, history). FastAPI-free like media's `library.py`: `(db, user, …)` in, API schema out; an unknown card or set raises `catalog.NotFoundError` (404), an unknown print `catalog.InvalidError` (422), mapped by the router's `_http_errors()`. Routes, status codes and messages are unchanged. Writes, deck usage, missing numbers and the text rendering of missing cards stay in the routers.
- **Over**: MCP tools calling the route functions (they raise `HTTPException` and need FastAPI's dependencies); copying the queries into the MCP tools (two places to keep in step).
- **Why**: the tools must answer exactly what the app shows (completion, missing cards, owned counts); one service both sides call is how media's tools work.

## MCP: cards read tools, English names with the French beside (2026-12-17)

- **What**: a `cards: read` scope and seven read-only tools (#66): catalog search, one card, collection search, sets with completion, a set's missing cards, collection history, filter values. They call `domains/cards/catalog.py` and `collection.py`, the routes' own queries, and answer compact `McpAnswer` shapes: English names plus `name_fr` / `set_name_fr` when they differ, owned / in decks / available per print, no image paths. Paged with `page` / `next_page`, as the cards routes are. `GET /catalog/sets` now also returns `completion_owned` / `completion_total`, so a set's completion can be given as counts. The MCP test client moved to `tests/mcp_client.py`, shared by both apps' tests. `cards_list_sets` and `cards_set_missing` count incoming cards as owned by default, and `cards_list_sets` selects by default the rarities the Sets page opens on (Common to Double Rare): that is the normal numbering, which the route's numbering cut (number ≤ `card_count`) misses because the catalog's `card_count` includes the secret rares. `cards_set_missing` selects the same rarities by default, so its standard-print list lines up with the set's numbering; it checks each print on its own (standard by default, more through `prints`) and has no "owned in any print" mode. `cards_list_sets` counts the same way (standard by default, each print of `prints` on its own, adding up), so its completion and `cards_set_missing` always agree; it never uses the route's "owned in any print" default. The searches sort names on `name_lang` (English by default), not on the account's language as the routes do, since the answers lead with the English name. `cards_list_sets` leaves out the promo, energy and World Championships sets (nothing to complete there).
- **Over**: names in the account's language like the routes (a French account would get French names only, and a model matching a card it read elsewhere in English would miss it); CardNexus-format lines in the missing cards answer (a model builds them from the structured fields); decks, purchases, lists and combats now (later, ideas.md); write tools.
- **Why**: the collection, sets and missing cards are what gets asked about most, and reading them needs no rule beyond the routes'.

## Tools: room planner saved as JSON documents (2026-12-28)

- **What**: the room planner (#74) keeps three tables in `tools`: `rooms` (name, ceiling height, `rects` jsonb), `room_layouts` (name, `items` jsonb) and `furniture` (name, `boxes` jsonb). The page sends a room's shape and a layout's items whole; Pydantic checks their shape and bounds at the edge (`schemas.py`). A placed piece carries a copy of its boxes, with the catalogue piece's id only for information.
- **Over**: a row per rectangle, per placed piece and per box (dozens of rows rewritten on every drag, with nothing ever queried inside them); placed pieces pointing at the catalogue (editing a catalogue piece would silently move or resize it in every room, and deleting one would need a rule for the rooms using it).
- **Why**: the editor works on the whole document and autosaves it; the database only needs to keep, list and scope it. Copies follow the paint mixer's recipes, which copy their paints.

## Tools: three.js for the room planner's 3D view (2026-12-28)

- **What**: the room planner's 3D view (#74) uses `three` (with its `OrbitControls`), in the `/rooms` page's lazy chunk only. The floor plan stays a plain 2D canvas, and the geometry plain functions shared by both views.
- **Over**: drawing the 3D view by hand on a canvas (perspective, depth sorting and picking to rewrite); Babylon.js (a much bigger engine for a scene of boxes); an isometric 2D drawing (no orbiting, and stacked pieces hide each other).
- **Why**: boxes, shadows, orbit controls and click picking are a few lines with three.js, it is the most used WebGL library, and lazy loading keeps it off every other tool.


## Tools: one PDF editor instead of Merge, Extract, Organize and Sign (2026-12-30)

- **What**: `/pdf` (#83) replaces four tools that all worked on the pages of a PDF: adding files, reordering, rotating, deleting, extracting and placing images now happen on one document, saved once. Images → PDF and PDF → images stay apart: they convert, with options of their own.
- **A grid, and one page opened large**, over a permanent strip beside a large page (tight on phones and with long documents) and over two tabs.
- **The old addresses are removed**, over redirects: the app has few users.
- **Images follow their page**: a placed image keeps its box as shown plus its own quarter turns, both updated when the page turns, so an image placed after a turn is upright and one placed before turns along.
- **Changed in place when a file keeps all its pages in order**, over always copying pages into a new PDF: copying drops bookmarks and form fields, which signing a file must not. Not used once pages are deleted: pdf-lib would leave their content in the file.

## Media: one date per film, episode or reading day (2026-12-30)

- **What**: `media.viewings` (#85) replaces `reading_sessions`: each row is something finished on one day (a film, a book, one episode, or a webtoon's chapters up to one), the date being null when unknown. The current season, episode and chapter are read from those rows instead of being stored, and `library_entries.run` numbers the times through a series or webtoon. The entry page shows a grid of episodes per season, and the Journal one line per title and day.
- **Over**: start and finish dates (the start was never of interest, and a series had one date for dozens of episodes); keeping the position in its own columns beside the dates (two answers to "where am I", which could disagree); one row per chapter for webtoons (hundreds of tiles nobody dates: a reading day covers several chapters, so a row holds the last one reached).
- **Existing data**: past episodes have no date, since only a series' finish date was known; it goes on the last episode. A start date without a finish is dropped, which the downgrade can't bring back.
- **Dates shown in the reader's time zone**: a plain date (`2026-12-30`) is parsed by Angular as local midnight, so formatting it in UTC showed the day before in France. The Journal had this bug.

## Backups on Google Drive, encrypted, through rclone (2026-12-30)

- **What**: the dump outgrew the 20 MB email limit, so no copy left the VPS. `backup.sh` now runs daily (#90) and uploads to Google Drive with `rclone`, run from its pinned Docker image; only a failure sends an email.
- **Google Drive**, over an S3 bucket: the space is already paid for, and no new account is needed. Access uses our own OAuth client with the `drive.file` scope (rclone sees only its own files), since rclone's shared client is being retired.
- **Encrypted with `rclone crypt`**, over plain uploads: a dump holds emails, password hashes and tokens. Names stay readable, so the folder can be checked from Drive. The cost: losing the passphrases loses the backups.
- **7 dailies plus one dump per tier (about 14, 30, 60 days)**, over 60 dailies: approximate ages are enough. The newest 7 are kept by count, not age, so backups that stopped never expire away.
- **Card images as one archive named by a fingerprint**, over a file-by-file sync: Drive takes about 2 new files per second, so 51,000 files are hours to upload and to restore. A change re-uploads the whole ~2 GB, which is rare. An empty volume is refused rather than replacing the copy.
- **Transfer's files left out**: temporary by nature, and up to 5 GB per user.

## CI: our own copy of the Postgres image, on GHCR (2026-12-30)

- **What**: a weekly workflow copies the official `postgres:18-alpine` to `ghcr.io/xerobis/postgres:18-alpine`, for the backend CI job to pull with the workflow's own token (#93). Replaces pulling from Amazon ECR Public (2026-12-16). Dev and prod still pull from Docker Hub.
- **Over**: ECR Public (it throttles the runners' shared IPs too: "Data limit exceeded", 5 failed runs in two days); a Docker Hub login (an account and a secret to keep, still a limit); installing Postgres with apt in the job (slower, and not the image dev and prod run); more retries (the limit outlasts them).
- **Why**: an authenticated pull from GitHub's own registry doesn't depend on what other runners pull, and needs no new secret. A source registry refusing the weekly copy only delays an update.

## Cards: TCGdex lists asked again on every import (2026-12-30)

- **What**: the details import downloads TCGdex's set list and the card list of each set it needs every time; the saved copy only serves when TCGdex can't be reached. Single cards stay cached for good (#96).
- **Over**: caching everything for good (a set listed after the first import was never found: Delta Reign had no details, without an error); an expiry delay (a new set could still be missed, for a handful of requests saved).
