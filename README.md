# alanbignon.com

Monorepo for every site on `alanbignon.com`: portfolio, workout, cards, media and auth.
One FastAPI backend, one Angular workspace, one Postgres, one edge nginx.

```bash
make build HOT=cards          # dev stack: db 5440, backend 8400, apps 4600-4605
make up HOT=cards             # cards hot-reloads, the other apps are served static
make f-rebuild                # rebuild the static apps (after a change to them or shared)
make seed-user                # dev admin: admin@example.com / admin-password
make test                     # backend + frontend tests
make hooks                    # enable the ruff/black pre-commit hook
```

| App | Dev URL | Prod URL |
|---|---|---|
| portfolio | http://localhost:4600 | https://alanbignon.com |
| workout | http://localhost:4601 | https://workout.alanbignon.com |
| cards | http://localhost:4602 | https://cards.alanbignon.com |
| media | http://localhost:4603 | https://media.alanbignon.com |
| auth | http://localhost:4604 | https://auth.alanbignon.com |
| tools | http://localhost:4605 | https://tools.alanbignon.com |

See `documentation/`, starting with `architecture.md`.
