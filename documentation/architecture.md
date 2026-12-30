# Architecture

One repo, one backend, one frontend workspace, one database, one edge proxy,
serving six sites and an MCP server:

| Host | App (`frontend/projects/<app>`) | Backend domain (`backend/domains/<app>`) | DB schema |
|---|---|---|---|
| `alanbignon.com` | `portfolio` | `portfolio` | `portfolio` |
| `workout.alanbignon.com` | `workout` | `workout` | `workout` |
| `cards.alanbignon.com` | `cards` | `cards` | `cards` |
| `media.alanbignon.com` | `media` | `media` | `media` |
| `tools.alanbignon.com` | `tools` | `tools` (paint mixer and Transfer; the PDF tools run in the browser) | `tools` |
| `auth.alanbignon.com` | `auth` | `auth` | `core` (shared users/sessions) |

`www.alanbignon.com`, `alanbignon.fr` and `www.alanbignon.fr` 301 to `alanbignon.com`.

`mcp.alanbignon.com` has no frontend: it is the backend's MCP server (`/mcp`, `core/mcp_server.py`), the URL given to MCP clients. Each app's tools live in its own domain (`domains/<app>/mcp_tools.py`).

## Folder structure

```
website/
├── backend/                    # FastAPI, Python 3.14, uv
│   ├── app.py                  # the FastAPI app; includes every domain's router
│   ├── core/                   # what every domain uses:
│   │   ├── config.py           #   env settings (DB URL, log level, TMDB token)
│   │   ├── database.py         #   engine, Base, SCHEMAS, get_db
│   │   ├── models.py           #   `core` tables: User, UserApp, RevokedToken, McpToken
│   │   ├── security.py         #   AuthSettings (secrets, cookies), passwords, JWTs, session cookies
│   │   ├── deps.py             #   get_current_user / get_optional_user / require_admin / require_app,
│   │   │                       #   require_mcp_user, require_mcp_token (bearer)
│   │   ├── mcp_catalog.py      #   the MCP's tools (name, app, read/write, description): token scopes and /mcp page
│   │   ├── mcp_tokens.py       #   personal MCP tokens: generation, hash, lookup, scopes ∩ grants
│   │   ├── mcp_server.py       #   the MCP server (official `mcp` SDK, stateless HTTP at /mcp): bearer auth,
│   │   │                       #   tools hidden/refused per scope, `@mcp_tool(name)` for the apps' tools
│   │   └── rate_limit.py       #   shared slowapi limiter
│   ├── domains/<name>/         # one package per app (+ health): router.py, models.py, schemas.py, service code
│   │   ├── auth/               #   /api/auth routes, mcp.py (/api/auth/mcp: tokens, tools), schemas,
│   │   │                       #   seed.py (`make seed-user`, `seed-basic-user`)
│   │   ├── portfolio/          #   /api/portfolio routes, `portfolio` schema models
│   │   ├── tools/              #   /api/tools routes (paint mixer's paints and recipes, Transfer's files and snippets,
│   │   │                       #   rooms.py: the room planner's rooms, layouts and furniture),
│   │   │                       #   `tools` schema models, transfer storage (TOOLS_DATA_DIR)
│   │   ├── media/              #   /api/media routes, `media` schema models, rules.py (status transitions),
│   │   │                       #   library.py (read side: library, genres, entry, series queries + serializers,
│   │   │                       #   FastAPI-free, shared by the routes and the MCP tools), editing.py
│   │   │                       #   (write side: search, add, edits, status actions, viewings, series;
│   │   │                       #   FastAPI-free, domain errors), mcp_tools.py
│   │   │                       #   (MCP tools: reads over library.py, writes over editing.py), catalog.py,
│   │   │                       #   sources/ (TMDB + Google Books + AniList via httpx2)
│   │   ├── cards/              #   /api/cards routes, `cards` schema models,
│   │   │                       #   variant_order.py (print variants + display order), access.py, names.py (name
│   │   │                       #   normalization), display.py (FR/EN display fields), search.py (name match + sorts),
│   │   │                       #   catalog.py + collection.py (read side: browse, one card, filter values, set
│   │   │                       #   completion, missing cards; collection search, filter options, history; FastAPI-free,
│   │   │                       #   shared by the routes and the MCP tools), mcp_tools.py (read-only MCP tools
│   │   │                       #   over them),
│   │   │                       #   routers/ (catalog, catalog_admin, images, collection, decks, …),
│   │   │                       #   refresh/ (catalog jobs: source.py parses the saved HTML, html_import, scans,
│   │   │                       #   thumbnails, set_assets, variant_icons, card_details via http.py (httpx2), jobs.py
│   │   │                       #   = in-memory job state + runner, archive.py = images zip, metadata.py = catalog file),
│   │   │                       #   source/ (saved pokecardex HTML, CARDS_SOURCE_DIR),
│   │   │                       #   set_divider.py (`make set-divider`: a set's binder divider into documentation/docx;
│   │   │                       #   style B drawn by set_divider_b.py with fonts/Fredoka.ttf, OFL)
│   │   └── workout/            #   /api/workout routes (routers/: catalog, workouts, templates, circuits, session,
│   │                           #   stats, transfer = import/export, admin), `workout` schema models, muscles.py,
│   │                           #   entries.py (shared build/serialize of workout/template/circuit entries), stats.py, transfer.py
│   ├── alembic/                # ONE migration history for every schema
│   └── tests/
├── frontend/                   # Angular 22 CLI workspace (no Nx)
│   ├── angular.json            # declares the projects below
│   ├── proxy.conf.mjs          # dev: /api → backend
│   ├── dev.sh                  # dev container: `ng serve` for $HOT, one-off builds of the others
│   ├── dev-static.mjs          # dev: serves those builds (SPA fallback, /api proxied), no dependencies
│   └── projects/
│       ├── shared/             # library, imported as `@shared` (from source, never built on its own):
│       │                       #   auth (AuthService, guards, interceptor), i18n, environment, http (httpStatus),
│       │                       #   layout (`ab-header`), icon (`ab-icon`);
│       │                       #   public/ngsw-worker.js: safety worker copied into cards' and workout's builds
│       └── portfolio/ workout/ cards/ media/ tools/ auth/   # one application per site
├── infra/
│   ├── nginx/                  # the edge: nginx.conf, snippets/, Dockerfile (builds the frontend into the image)
│   ├── ssl/alanbignon.com/     # prod cert (gitignored *.pem)
│   ├── certbot-webroot/        # ACME HTTP-01 webroot
│   ├── certbot/deploy-hook.sh  # prod: copies a renewed cert into ssl/, reloads the edge
│   └── backups/                # prod: backup.sh (daily: pg_dump + card images to Google Drive, encrypted),
│                               #   expired.sh (retention), upload-cards.sh, rclone.sh (rclone from its image),
│                               #   restore.sh (whole DB or one schema), msmtprc.template, dumps/ (gitignored)
├── .claude/                    # Claude Code setup: settings.json (hooks, permissions), hooks/ (git guard, env-file
│                               #   guard, format on edit, ruff before each reply, issue context at session start),
│                               #   rules/ (per-path coding rules), skills/ (issue, issues, branch, commit, pr, review-pr,
│                               #   screenshot…),
│                               #   worktrees/ (git worktrees, gitignored)
├── .github/workflows/ci.yml    # lint + backend + frontend tests; on main, then SSH deploy
├── .github/workflows/audit.yml # pip-audit + npm audit of runtime deps (push to main, weekly)
├── .github/workflows/mirror-postgres.yml # weekly copy of the Postgres image to GHCR, for CI
├── .github/dependabot.yml      # weekly actions/Docker PRs; security-only for uv/npm
├── docker-compose.yml          # dev
├── docker-compose.prod.yml     # prod
├── Makefile
└── documentation/
    └── docx/                   # cards' printable binder dividers (from the old cards repo): pokemon_set_dividers.docx
                                #   (every set, its code, release date and card count), set_dividers/<CODE>_set_divider.docx
                                #   (one page per set: logo, symbol, 3 highlight cards, card count/release date/code;
                                #   `make set-divider CODE=…` makes a new one from MEG's; <CODE>_B_divider.docx: style B, STYLE=B;
                                #   30C_B_backgrounds/: previews of style B's backgrounds)
```

### Backend conventions

- Every route is under `/api/<domain>/...` (`/api/health`, `/api/auth`, `/api/cards`, …), so any host can proxy `/api` to the same backend without collisions.
- Every model sets `__table_args__ = {"schema": "<schema>"}` with one of `core.database.SCHEMAS`. A domain may reference `core` tables (e.g. `core.users`) but never another app's schema.
- `core` tables' models live in `core/models.py`, not in `domains/auth`, because `core/deps.py` needs `User` and `core` never imports from `domains`.
- Protected routes take `Depends(get_current_user)` (or `get_optional_user` for public routes that change with the viewer, `require_admin` for admin-only ones, `require_app("<app>")` for an app's users) from `core/deps.py`. They return the `core.users` row, and also enforce CSRF on unsafe methods.
- New domains register their models in `alembic/env.py` (import) and their router in `app.py`.

### Frontend: projects, library, bundles

- Each application has its own `main.ts`, `index.html`, routes, `public/` assets (and optionally a web manifest), and builds to `frontend/dist/<app>/browser/`.
- **Browser icons** (`public/`): every app has a `favicon.ico` and a 180px `apple-touch-icon.png`; each also has a `favicon.svg`, which browsers that support it use instead. Cards keeps its original Poké Ball. Portfolio, workout, media and auth have new ones matching their look: workout a white dumbbell on its rose-brown, portfolio a lime `>_` prompt on its near-black, auth a 2×2 apps grid (it's the hub for every app; yellow/white squares with hard black shadows) on its cobalt, media three spines on a shelf (book oxblood, film teal, series ochre) on its cream paper, tools a white wrench on its cobalt (the header shows the same tile). Their `.ico`/`.png` are rasterized from the same shapes as the SVG. Workout also has a web manifest (`manifest.webmanifest` + `icons/`, rasterized from the same dumbbell, plus a maskable one with the dumbbell shrunk into the safe zone) so it can be installed to a phone's home screen. Cards likewise keeps the Poké Ball manifest, regular/maskable icons and a 180px Apple touch icon. Tools and media have one too, so Chrome on Android installs them as standalone apps rather than a shortcut that opens in a browser frame (title and URL bar): their `icons/` are rasterized from their `favicon.svg`, plus a maskable 512 with the artwork (without its tile) shrunk onto a full-bleed background. Portfolio and auth have none, as they aren't meant to be installed. No app has a real service worker. Cards and workout serve `/ngsw-worker.js` only as a safety worker that removes their old repos' Angular service worker (`projects/shared/public/ngsw-worker.js`, added to their `assets` in `angular.json`; see decisions.md "Safety worker"). Workout's body-map SVGs (`front.svg`, `back.svg`) are fetched at runtime from its `public/`.
- `shared` holds what more than one app needs (HTTP services, auth, i18n, layout pieces). Apps import it as `@shared`, which `tsconfig.json` maps to `projects/shared/src/public-api.ts`: the library's source is compiled into each app's bundle at build time, and tree-shaking keeps only the parts that app uses. Nothing is shared at runtime.
- One `package.json`, so the Angular version is the same for every app.
- **Environment**: `projects/shared/src/lib/environment/environment.ts` is the prod build's (`production: true`, the `https://*.alanbignon.com` app URLs). Each app's `development` build configuration (`ng serve`) swaps in `environment.development.ts` (the `http://localhost:460x` URLs) through `fileReplacements` in `angular.json`. Code reads it through the `ENVIRONMENT` injection token, which tests override.
- **Auth wiring**: every app registers `provideHttpClient(withInterceptors([authInterceptor]))`. Apps with translated UI add `provideI18n({ en, fr })` with their own `src/i18n/*.json` (`auth`, `portfolio`, `media`, `workout`, `cards` and `tools`). `provideI18n` merges in the `SHARED` strings used by `@shared` components (`lib/i18n/shared-translations.ts`), so an app's JSON only holds its own keys.
- **Icons**: `ab-icon` (`@shared`) draws inline-SVG icons (Lucide paths, ISC license) at 1em in `currentColor`, by name. No icon font or package.
- **Layout**: `ab-header` (`@shared`) is the top bar: app title linking to `/`, the app's own links as projected content, FR/EN switch, theme button, pseudo + an apps-grid icon linking to the auth app's account page (as on the old workout navbar) (no logout button: logging out happens there) or a log in link. It needs `provideI18n`. Used by `portfolio`, `media`, `workout`, `cards` and `tools`; `auth` keeps its centred-card layout. It reads the `--ab-border`/`--ab-surface`/`--ab-accent`/`--ab-text`/`--ab-muted` CSS custom properties, with fallbacks, so each app can theme it.
- **Theme**: `ThemeService` (`@shared`, started by `provideI18n`) resolves System/Light/Dark (account, then the `theme` cookie, then System), sets `data-theme="light|dark"` on `<html>` (removed for System) and rewrites the `theme` cookie (Domain from `Environment.cookieDomain`: `.alanbignon.com` in prod, none in dev; one year; not HttpOnly). An inline script in every `index.html` sets `data-theme` from the cookie before Angular boots, and updates the `theme-color` metas. Each app's `styles.scss` puts its default tokens on `:root` (light, except portfolio: dark) and the other theme's in a `@mixin`, included under `:root[data-theme="<other>"]` and `@media (prefers-color-scheme: <other>) { :root:not([data-theme="<default>"]) }`.

## Request flow

**Prod.** Browser → `edge` (nginx, 443) → by `Host`:
- `/api/...` → `backend:8000`, URI unchanged. Same-origin on every host; the backend checks the session cookie itself (no `auth_request`, no `X-User-*` headers). The edge sets `X-Forwarded-For` to the connecting IP, overwriting any the client sent, since uvicorn takes it as the client IP the rate limits key on.
  It's a `location ^~ /api/`, so the static-asset regex never catches an API path ending in `.jpg`/`.png`/`.svg` (card images, variant badges). 20 MB body limit, except two exact-match locations for cards' images archive: `POST /api/cards/catalog/import/images` (4 GB body, passed on unbuffered as it arrives) and `GET /api/cards/catalog/export/images` (response unbuffered), and a prefix location `^~ /api/tools/transfer/files` for Transfer (500 MB body, request and response unbuffered).
- `mcp.alanbignon.com`: `/` (and `/mcp`) → `backend:8000/mcp`, any other path 404. 1 MB body limit, response unbuffered. Public, since clients may call it from anywhere (a hosted assistant calls from its provider's servers); the backend refuses any request without a valid bearer token (401).
- anything else → static files from `/usr/share/nginx/html/<app>`, with unknown paths falling back to `index.html` (Angular routing). Hashed assets are cached for a year, `index.html` and `/ngsw-worker.js` are `no-cache`.

**Dev.** The MCP server answers at `http://localhost:8400/mcp` (MCP Inspector or any local MCP client). Browser → `ng serve` for that app (`localhost:460x`) → its dev-server proxy sends `/api` to the backend (`API_TARGET`, `http://backend:8000` inside compose). Same-origin as in prod. Cookies aren't scoped by port, so a session cookie set on `localhost:4604` (auth) is also sent to `localhost:4602` (cards).

**Outbound calls.** Only the backend talks to TMDB (films, series; Bearer `TMDB_READ_ACCESS_TOKEN`), Google Books (books; `X-Goog-Api-Key: GOOGLE_BOOKS_API_KEY`) and AniList (webtoons; public GraphQL at `graphql.anilist.co`, no key), for media's search and details, and it downloads covers into `media.covers` when an item is added. The one exception: search result thumbnails on media's Add page are `<img>`s pointing at those CDNs, since nothing is stored before an item is added. Stored covers are always served by `/api/media/items/{id}/cover`. Cards' catalog refresh (admin-triggered only, never while browsing) downloads scans, set logos/symbols and variant badges from pokecardex's CDN and card text from TCGdex (`api.tcgdex.net`) into `CARDS_DATA_DIR`.

### Cards frontend

`projects/cards` uses standalone zoneless Angular 22, OnPush views, lazy routes, and signals for page and staging-queue state. The API wrappers live in `services/`; models, set/variant/rarity/sort/deck-visual helpers stay local. All URLs are relative `/api/cards/...`. Collection and deck image helpers use `/images/` (thumbnails replace the `/cards/` folder); `/shared/:token` uses public token-scoped image/logo/symbol routes and sits outside `appGuard('cards')`. Catalog Management has `adminGuard` in addition to the app guard; name edits are admin-only in the UI too.

The shared language switch saves the account then explicitly reloads the current route so its API display fields follow the new language. Route recreation also handles set/deck/list id changes; ordinary same-URL navigation is ignored to preserve draft-modal back-button behavior. `readJson`/`downloadBlob` in `@shared` serve browser file transfers, and `httpErrorMessage` formats backend validation details. JSON imports send the parsed value. Cards opts into HttpClient's XHR backend for image-upload progress: ZIP import sends the File as `application/zip`, receives 202 after upload and polls restoration/linking. ZIP export is an anchor download, never an in-memory Blob. The admin page probes every job status on entry and polls while mounted, with teardown on navigation. Styling exposes `--color-*` and header `--ab-*` variables, which the cards look sets (features.md "Cards").

### Tools frontend

The PDF tools have no backend: every tool reads the user's files with the File API, works on them in the browser and hands the result back as a download (`downloadBlob` from `@shared`). Nothing is uploaded; their only API call is the session check behind `appGuard('tools')`. Libraries: `pdf-lib` reads and writes PDFs (merge, copy pages, rotate, embed JPG/PNG), `pdfjs-dist` renders page thumbnails and the PDF → images export to a canvas (its worker is bundled by the Angular build as a hashed `.js` web worker through `pdf/pdf.worker.ts`, started lazily on the first render; copying pdf.js's `.mjs` file as an asset wouldn't work in prod, since the edge's nginx serves `.mjs` without a JavaScript MIME type), `fflate` builds zips, `@angular/cdk` drag-drop reorders files and pages. They're imported only by the tool pages, which are lazy routes, so the home page stays small. `pdf/` holds the PDF code: `ranges.ts` (page ranges), `ops.ts` (pdf-lib: page count, assemble = the pages picked, in order, turned, with their images drawn on, mapped through the page's rotation; the same once per range; images → PDF and its layout; page sizes), `files.ts` (names, types, zip), `renderer.ts` (`PdfRenderer`, the only pdf.js user, so specs swap in a fake: jsdom has no canvas), `raster.ts` (`Raster`: image size and white-background removal on a canvas, faked in specs for the same reason). `ui/` holds what the tools share: `ab-page-thumb` (a page drawn once it nears the viewport, in a square slot so a turned page fits), the add button and drop zone, the skipped-files notice, `ab-signature-pad` (the drawing dialog), a one-action-at-a-time `Job`, and a `plural` pipe (`<key>.one|other`, French counting 0 as singular). The PDF editor (`pages/pdf-editor.ts`, the grid and saving) keeps its work in `editor/`: `PdfDocument` (files, pages, placed images) and `StampImages` (the images to place), both provided by the page and shared with `ab-page-editor` (one page drawn large). The open page is in the URL (`?page=`), so the browser's back button returns to the grid instead of leaving and losing the work. `pages/single-pdf.ts` opens the one file of PDF → images. Page styles live in `styles.scss`, as in media.

The paint mixer (`pages/paint.ts`) is the one tool with a backend: `/api/tools/paints` and `/api/tools/recipes` (`domains/tools`, `tools` schema) keep the user's base paints and saved recipes. The photo still never leaves the browser: it is drawn on a canvas and only the picked colour is used. `paint/` holds its code: `mixing.ts` (the search: every combination of 0–5 drops of each selected paint, mixed with `spectral.js` and ranked by OKLab distance to the target), `sample.ts` (the average colour of a square of pixels), `paint-api.ts` (the HTTP calls). `spectral.js` is a UMD script without types, declared in `paint/spectral.d.ts`.

Transfer (`pages/transfer.ts`) stores what the user sends between their devices: `/api/tools/transfer/files` and `/api/tools/transfer/snippets` (`domains/tools`). Each file is uploaded in its own request, one at a time, as the raw body (not multipart), so the backend streams it straight to disk while counting bytes against the size limit and the quota, instead of spooling it to a temp file first. Tools opts into HttpClient's XHR backend (as cards does) for the upload progress bar. Downloads are an anchor to the file route (the session cookie goes along), never an in-memory Blob; the list is reloaded just before, through HttpClient, so an expired access token is refreshed first (a plain link would get the 401). The list reloads when the page becomes visible again (`visibilitychange`), so a file sent from the PC is there when the phone switches back to the app; no polling, no websockets. `transfer/` holds its code: `transfer-api.ts` (the HTTP calls and limits), `format.ts` (sizes, relative dates, file icons, links in texts). Backend: `domains/tools/transfer.py` (routes), `transfer_storage.py` (paths, name cleaning, the orphan sweep that `app.py`'s lifespan runs at startup).

The room planner (`pages/rooms.ts`, its furniture catalogue `pages/furniture.ts`, `rooms/`) keeps rooms, layouts and furniture on the account through `/api/tools/rooms…` and `/api/tools/furniture` (`domains/tools/rooms.py`). The geometry is plain functions (`rooms/geometry.ts`: the floor as the union of rectangles, walls, staying on the floor, collisions box against box), tested without a browser. Two views read the same signals: the floor plan, drawn on a 2D canvas (`rooms/plan.ts`, which reports drags and leaves the data to the page), and the 3D view with `three` (`rooms/scene.ts`, WebGL, OrbitControls; a message replaces it where WebGL is missing). Both read the theme's CSS colours and redraw when the theme changes. Changes save on their own a moment after the last one (`rooms/saver.ts`), one request per room or layout with the whole shape or list of pieces. The catalogue's preview is the same 3D view, given each box as a piece and no walls. `three` is only in the lazy chunks of these two pages.

### Background jobs

Cards' catalog jobs (refresh steps, the full refresh, the images import's restore) run in a daemon thread started by the request, which answers 202; the page polls a status route. Their state lives in a module-level dict (`domains/cards/refresh/jobs.py`), which works because the backend runs one process; it is lost on restart (a job interrupted that way can just be run again: every step only fills what's missing). One catalog job at a time.

### Session

One login for every app. The cookies are set by `/api/auth/login` (or `/register`), with Domain `.alanbignon.com` in prod and host-only `localhost` in dev:

| Cookie | Holds | HttpOnly | Path | Max-Age |
|---|---|---|---|---|
| `session` | access JWT (15 min) | yes | `/` | 30 days |
| `refresh` | refresh JWT (30 days) | yes | `/api/auth` | 30 days |
| `csrf` | random token | no | `/` | 30 days |

1. An app's route guard (`authGuard`/`adminGuard`/`appGuard(app)` from `@shared`) calls `/api/auth/me`. Without a session it sends the browser to the portfolio's home page (a router navigation when already on the portfolio). Only the header's "Log in" link opens `<auth app>/login?redirect=<current URL>`. `appGuard` also checks the user's `apps` and sends a user without access to the auth app's account page.
2. After login, the auth app follows `redirect` if it's allowed, otherwise goes to the portfolio. See `features.md` "Auth".
3. Every `/api` call carries the cookies. The backend dependency decodes `session`, checks the `jti` isn't in `core.revoked_tokens`, loads the user, and on unsafe methods compares the `x-csrf-token` header to the `csrf` cookie.
4. When the access token expires, the backend answers 401. The `@shared` interceptor then calls `POST /api/auth/refresh` once (rotating both tokens) and retries the request. If the refresh fails, the user is cleared and the 401 is passed on.

## Environments

| | Dev (`docker-compose.yml`) | Prod (`docker-compose.prod.yml`) |
|---|---|---|
| `db` | Postgres 18, password `website`, published on 5440 | Postgres 18, `POSTGRES_PASSWORD` from `.env`, not published |
| `backend` | `./backend` bind-mounted, `uvicorn --reload` (3 s graceful shutdown, so an open MCP stream cannot block a reload), published on 8400; runs as `app` (uid 1000) | baked image, no reload, not published; runs as `app` (uid 1000) |
| cards files | `cards_data` volume at `/data/cards` (`CARDS_DATA_DIR`) | same |
| tools files | `tools_data` volume at `/data/tools` (`TOOLS_DATA_DIR`) | same |
| auth env | fixed fake `SECRET_KEY`/`REGISTER_SECRET`, no `COOKIE_DOMAIN`, `COOKIE_SECURE=false`, `ADMIN_*` defaults for `make seed-user`; `TMDB_READ_ACCESS_TOKEN` from the root `.env` (optional) | `SECRET_KEY`/`REGISTER_SECRET` from `.env` (required), `COOKIE_DOMAIN=.alanbignon.com`, `COOKIE_SECURE=true`, `TMDB_READ_ACCESS_TOKEN` from `.env` |
| frontend | `frontend` container (4600–4605), `./frontend` bind-mounted: `ng serve` with hot reload for the `HOT` app, the others built once at start and served static | built into the `edge` image |
| proxy | none (dev servers proxy `/api`) | `edge`: only container publishing 80/443 |

Both stacks run `alembic upgrade head` before starting uvicorn, so migrations apply on every start.

`CARDS_DATA_DIR` holds cards' downloaded files (~2 GB), the old app's layout: `<series>/<set_code>/{cards,thumbnails}/…` (scans, thumbnails), `<series>/<set_code>/<set_code>_{logo_EN,logo_FR,symbol}.png`, `variant-icons/` (badges), `card-details/` (TCGdex response cache; the set list and each set's card list are asked again on every import, their copy only serving when TCGdex can't be reached), plus a `.upload-*.zip` while an images import is being received. It is a named volume in both stacks, outside the `./backend` bind mount, so it survives rebuilds and stays out of the image; `docker compose down -v` deletes it. `TOOLS_DATA_DIR` holds Transfer's files: `transfer/<user_id>/<uuid>` (the name the user sees is only in `tools.transfer_files`), plus `transfer/<user_id>/.upload-<uuid>` while one is being received (renamed into place once complete). A named volume too, for the same reasons; not in the backups.

The saved pokecardex HTML the catalog is imported from is tracked in the repo (`CARDS_SOURCE_DIR`, default `domains/cards/source`: one folder per series with its `name.txt`, one per set with `{code}_{en,fr}{,_header}.html` and `{code}_rarity.txt`, 41 MB) and baked into the backend image.

### Local dev ports

| Service | Host port |
|---|---|
| Postgres | 5440 (tests use DB `website_test` on the same server, `website_test_gw0`, `_gw1`, … one per pytest-xdist worker) |
| Backend | 8400 |
| portfolio / workout / cards / media / auth / tools | 4600 / 4601 / 4602 / 4603 / 4604 / 4605 |

`make up HOT=<app>` (also `make build`) is required, with one of the six app names. In the `frontend` container (`frontend/dev.sh`, tini as PID 1):

- the `HOT` app runs `ng serve` on its port, rebuilding and reloading the page on save (file events, no polling: the repo is on the WSL Linux filesystem);
- every other app is built once when the container starts, one after another (`ng build --configuration development`, into `dist/dev/<app>`), then served on its port by `frontend/dev-static.mjs`: files from the build, `index.html` for any other page request (deep links), `/api` proxied to `API_TARGET` like `proxy.conf.mjs`. Until its build is done (or if it failed) a page answers 503.
- Those builds go stale when their code or `projects/shared` changes: `make f-rebuild` rebuilds them (the server picks the new files up as is), as does restarting the container.
- Every compiler runs with `NODE_OPTIONS=--max-old-space-size=768` (raise it if a build runs out of memory), `NG_BUILD_MAX_WORKERS=1` and `NG_BUILD_PARALLEL_TS=0`; type checking stays on.

The container takes about 1.3 GiB, against about 4.5 GiB when all six apps ran `ng serve`.

### Screenshots (screenshot skill)

Claude checks a visual change with the `screenshot` skill (`.claude/skills/screenshot/`):

- `preview.sh start <app>` picks the server: the stack's own port when the stack runs from the same checkout with `HOT=<app>`; otherwise a preview container `screenshot-preview-<app>` (`website-frontend` image, `website_default` network) running `ng serve` of that checkout's `frontend/` on the app's port + 10 (4610 to 4615), `/api` to the running backend. `preview.sh stop <app>` removes it. A worktree branch is shot this way without touching the stack.
- `shoot.py` runs Playwright for Python on the host (`uv run --no-project --with playwright`), logs in through `/api/auth/login` with the dev account (`make seed-user` defaults, or `SCREENSHOT_EMAIL` / `SCREENSHOT_PASSWORD`), runs a steps script Claude writes for the change and saves PNGs in the session scratchpad. Nothing is committed.
- Host setup, once: `uv run --no-project --with playwright python -m playwright install chromium`, then `sudo apt-get install -y libnss3 libnspr4 libasound2t64` (Chromium's system libraries).
