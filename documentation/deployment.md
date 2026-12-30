# Deployment

## Stack

`docker-compose.prod.yml` on the VPS, cloned at `~/website`: `db` (Postgres 18), `backend`, `edge` (nginx with every app's bundle built in). Only `edge` publishes 80/443.

```bash
cp .env.template .env      # fill in, then chmod 600 .env:
                           #   POSTGRES_PASSWORD=$(openssl rand -hex 24)
                           #   SECRET_KEY=$(openssl rand -hex 32)
                           #   REGISTER_SECRET=$(openssl rand -hex 16)
                           #   TMDB_READ_ACCESS_TOKEN=… (themoviedb.org/settings/api, "API Read Access Token")
make prod                  # docker compose -f docker-compose.prod.yml up --build -d
make prod-seed-user ADMIN_EMAIL=… ADMIN_PASSWORD=… [ADMIN_PSEUDO=…]   # admin account
```

Volumes: `pgdata` (the database), `tools_data` (Transfer's files, see below) and `cards_data` (cards' downloaded images, ~2 GB, not in the database; the backups keep one copy, see below). Cards' **Import images** (Catalog Management) uploads the ~2 GB zip into `cards_data` before restoring it, so that volume's disk needs about twice the archive's size free during an import; the edge accepts up to 4 GB on that one route (`snippets/app.conf`).

`tools_data` holds Transfer's files (up to 5 GB per user, not in the backups either; the texts are in the database). Its disk needs room for every user's quota you expect to fill. The edge accepts up to 500 MB on `/api/tools/transfer/files`.

The backend runs as the unprivileged `app` user (uid 1000), which must own `cards_data` and `tools_data`. A volume created since then gets that owner on its own; one created while the backend still ran as root needs it once (dev: the same command without `-f docker-compose.prod.yml`). Until then cards' images are still served, but the catalog refresh steps and the images import can't write:

```bash
docker compose -f docker-compose.prod.yml run --rm --no-deps -u root backend chown -R app:app /data/cards
```

Migrations run automatically (`alembic upgrade head`) on backend start. The backend refuses to start if `SECRET_KEY` (≥ 32 chars) or `REGISTER_SECRET` (≥ 16 chars) is missing or too short. Changing `SECRET_KEY` logs everyone out. Without `TMDB_READ_ACCESS_TOKEN` or `GOOGLE_BOOKS_API_KEY` the backend still starts, but media's film and series search (TMDB) or book search (Google Books) answers 502. The Google Books key comes from the Google Cloud console (APIs & Services: enable the Books API, create an API key restricted to it).

Other accounts sign up at `auth.alanbignon.com/signup` with `REGISTER_SECRET` as the sign-up code; an admin then ticks their apps on `/admin/users`.

Building the image compiles the six Angular apps on the VPS. Check `free -h` before the first build; if it runs out of memory, add swap (or move the build to CI, see ideas.md).

## CI and deploy

`.github/workflows/ci.yml`, on every PR and every push to `main` (a work branch runs only through its PR, not twice; a new commit on a PR cancels its run in progress): `lint` (ruff + `black --check` on the backend, `prettier --check` on the frontend), `backend` (pytest against a `postgres:18` service on port 5440, like the dev `db`, pulled from our GHCR copy with the workflow's token) and `frontend` (`npm test`, every project, Node 24). On a push to `main`, `deploy` runs once all three pass: over SSH, `cd website && git pull --ff-only origin main && make prod`, then `docker image prune -f` to drop the previous build's images. Deploys never overlap.

Actions are pinned by commit SHA (the tag in a comment), and uv by version, the same in CI (`setup-uv`'s `version`) and in `backend/Dockerfile` (`ghcr.io/astral-sh/uv:<version>`): bump both together.

`.github/workflows/audit.yml`, on every push to `main`, every Monday and by hand (not on PRs): `pip-audit` on the backend's locked production packages (`uv export --no-dev`) and `npm audit --omit=dev --audit-level=high` on the frontend's. A finding turns the commit red but doesn't hold up `deploy` (a separate workflow): fix it with `uv add "pkg>=X"` / `npm install`, or wait for Dependabot's PR.

`.github/workflows/mirror-postgres.yml`, every Monday, by hand and when the file changes on `main`: copies `postgres:18-alpine` from Docker Hub (else Amazon ECR Public) to `ghcr.io/xerobis/postgres:18-alpine`, with the workflow's own token. A failed run leaves the existing copy in place.

`.github/dependabot.yml`: weekly grouped PRs for the actions' SHAs and the `backend` and `infra/nginx` Dockerfiles' images (not the compose files' `postgres`, whose major bumps need a dump and restore). uv and npm packages only get security PRs, which also need **Settings → Code security → Dependabot alerts** and **Dependabot security updates** turned on.

GitHub repository secrets (Settings → Secrets and variables → Actions):
- `VPS_HOST`: the box's IP or hostname.
- `VPS_USER`: the account that owns `~/website` and can run `docker` without `sudo`.
- `VPS_SSH_KEY`: a private key (ed25519) whose public key is in that account's `~/.ssh/authorized_keys`.

The VPS clone must be able to `git pull` without a prompt (public repo over HTTPS, or a read-only deploy key).

## TLS certificate

One multi-SAN Let's Encrypt cert (`--cert-name multi-alanbignon`) for every host. Certbot validates through the edge's webroot, `~/website/infra/certbot-webroot`. To add a host, point its DNS at the box, then re-issue with every name:

```bash
sudo certbot certonly --webroot -w ~/website/infra/certbot-webroot \
  --cert-name multi-alanbignon --expand \
  -d alanbignon.com -d www.alanbignon.com -d alanbignon.fr -d www.alanbignon.fr \
  -d auth.alanbignon.com -d cards.alanbignon.com -d media.alanbignon.com -d tools.alanbignon.com \
  -d workout.alanbignon.com -d mcp.alanbignon.com
```

(`--expand` re-issues the cert with the listed names: list every name, or certbot drops the ones left out.)

`mcp.alanbignon.com` (the MCP server, added 2026-12): an `A` record to the VPS like the other hosts, then the command above, then `make prod` (its server block is in `nginx.conf`, baked into the image). Check: `curl -i -X POST https://mcp.alanbignon.com` answers 401 with `WWW-Authenticate: Bearer`.

`infra/certbot/deploy-hook.sh` copies the cert (with `cp -L`, certbot's `live/` entries are symlinks) to the single path the edge reads, `infra/ssl/alanbignon.com/`, and reloads the edge if it's running. Run it by hand once, then install it as a symlink, so renewals keep running the repo's version:

```bash
sudo ~/website/infra/certbot/deploy-hook.sh
sudo ln -s ~/website/infra/certbot/deploy-hook.sh /etc/letsencrypt/renewal-hooks/deploy/website.sh
sudo certbot renew --dry-run
```

The certs are bind-mounted as a directory and replaced in place, so a reload is enough. That differs from config: `nginx.conf` is baked into the image, so config changes need `make prod` (rebuild).

## Backups

`infra/backups/backup.sh`, every day from the host crontab (or `make prod-backup`):
1. dumps the whole `website` database (`pg_dump -Fc`, compressed) to `infra/backups/dumps/website-YYYYMMDD.dump` (gitignored) and keeps the newest 7 there;
2. uploads the dump to Google Drive, in `website-backup/db`, and prunes it (`expired.sh`): the newest 7 stay, plus one dump 7-14 days old, one 15-30 and one 31-62;
3. uploads the card images as one archive, `website-backup/cards/cards-<fingerprint>.tar`, only when a file changed since the last one. No history.

Everything on Drive is encrypted (`rclone crypt`; names stay readable, with `.bin` added). Transfer's files (`tools_data`) are not backed up. Removed files stay 30 days in Drive's trash and count towards its quota. A failure at any step sends an email naming it; a success sends nothing, so look at the Drive folder now and then.

`infra/backups/restore.sh {all|portfolio|workout|cards|media} [dump]` (or `make prod-restore SCHEMA=… [DUMP=…]`) restores from a dump, the newest one by default. It asks you to type the target, stops the backend and starts it again afterwards.
- `all`: drops and recreates the database, then loads the whole dump (users and `alembic_version` included).
- one app schema: drops and reloads only that schema, in one transaction (a failure leaves it as it was). Users stay as they are now, so it fails if the dump has rows of a since-deleted user. `core` alone isn't offered: every app schema has FKs into `core.users`; use `all`.

From Drive, first fetch the dump (it then is a normal file for `restore.sh`):

```bash
infra/backups/rclone.sh lsf backup:db
infra/backups/rclone.sh copy backup:db/website-YYYYMMDD.dump /dumps
make prod-restore SCHEMA=all DUMP=infra/backups/dumps/website-YYYYMMDD.dump
```

The card images, into the `cards_data` volume (existing files are overwritten; run it as uid 1000, the volume's owner):

```bash
CARDS_MODE=rw ENTRYPOINT=sh infra/backups/rclone.sh -c 'rclone cat backup:cards --include "*.tar" | tar -xf - -C /cards'
```

On a new server, recreate `~/.config/website-backup/rclone.conf` first: same Google client, same two passphrases.

### Setup, once on the box

1. **Email**: `sudo apt-get install -y msmtp msmtp-mta`, then a Gmail app password for `alanbignon2@gmail.com` (Google Account → Security → 2-Step Verification → App passwords) in `/etc/msmtprc`, from `infra/backups/msmtprc.template`, owned by the account whose crontab runs the backup, `chmod 600`.
2. **Google client** ([rclone's guide](https://rclone.org/drive/#making-your-own-client-id)), in the Google Cloud console: enable the **Google Drive API**; configure the OAuth consent screen (External) and **publish it ("In production")**: left in "Testing", the access expires after 7 days and the backups stop; create an OAuth client ID of type **Desktop app**.
3. **Drive access**: connect from your computer with `ssh -L localhost:53682:localhost:53682 <user>@<box>`, then on the box run the command below and open the `http://127.0.0.1:53682/auth?…` link it prints in your browser. Google warns that the app is unverified: it is yours, continue. `drive.file` limits rclone to the files it created.
   ```bash
   cd ~/website
   infra/backups/rclone.sh config create gdrive drive scope=drive.file client_id=… client_secret=…
   ```
4. **Encryption**: generate two passphrases (`openssl rand -hex 24`, twice) and **save both in a password manager: without them the backups can't be read**. Then:
   ```bash
   infra/backups/rclone.sh config create backup crypt remote=gdrive:website-backup \
     filename_encryption=off directory_name_encryption=false password=… password2=… --obscure
   ```
   Both land in `~/.config/website-backup/rclone.conf` (outside the repo, `chmod 600`).
5. Run `infra/backups/backup.sh` by hand and check the Drive folder. The first run uploads ~2 GB of images.
6. Host crontab (`crontab -e`), every day at 3am:
   ```
   0 3 * * * /home/<user>/website/infra/backups/backup.sh >> /home/<user>/website/infra/backups/backup.log 2>&1
   ```

To try the scripts against the dev stack: `COMPOSE_FILE=docker-compose.yml NO_EMAIL=1 infra/backups/backup.sh`, with `RCLONE_CONFIG_DIR` set to a folder whose `rclone.conf` has a `backup` crypt remote over a local path (`remote=/config/rclone/drive`), so nothing reaches the real Drive. `restore.sh` takes the same `COMPOSE_FILE` (it replaces the dev data).
