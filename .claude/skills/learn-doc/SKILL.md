---
name: learn-doc
description: Grows the project rules (.claude/rules/) from official documentation. Use when reading official docs (Python, FastAPI, Pydantic, SQLAlchemy, Alembic, pytest, Angular, MDN, W3C, GitHub) reveals a good practice missing from the rules, or when asked to learn a topic.
argument-hint: <topic or official doc URL>
allowed-tools: Read Edit Grep Glob WebFetch
---
<!-- A skill that makes the project rules grow as docs are read (https://code.claude.com/docs/en/skills). -->

# Learn from official docs: $ARGUMENTS

## 1. Pick the rules file
| Tech | File |
|---|---|
| Python (style, typing, exceptions, logging, ruff) | `.claude/rules/python.md` |
| FastAPI, Pydantic, auth dependencies, API security | `.claude/rules/fastapi.md` |
| SQLAlchemy, Alembic, Postgres | `.claude/rules/database.md` |
| pytest, backend tests | `.claude/rules/tests.md` |
| Angular, RxJS, TypeScript, Vitest | `.claude/rules/angular.md` |
| HTML, CSS, accessibility | `.claude/rules/css-html.md` |
| Git, GitHub, issues, PRs | `.claude/rules/git-github.md` |

If none fits, propose a new `.claude/rules/<tech>.md` with a `paths:` frontmatter and **ask before creating it**.

## 2. Read the source
- Official URL: read it (WebFetch, or the `web-fetch` agent when WebFetch isn't available). Otherwise find the page on the tech's official site. Never a blog as a source.

## 3. Compare
- Read the chosen file, `CLAUDE.md`, and the related `documentation/` sections (`decisions.md` especially).
- Keep only rules that are **new** and **actionable** in this codebase.
- If the doc contradicts an existing rule or a recorded decision: overwrite nothing, report the conflict. The project's decisions win.

## 4. Write
Append to the file's `## Learned from official docs` section, one line per rule:
`- <short imperative rule>. ([source](<exact URL>), <today YYYY-MM-DD>)`
At most 5 rules per call. Never touch the `paths:` frontmatter.

## 5. Report
3 lines at most: file changed, rules added, conflicts if any. Remind `git diff .claude/rules/`.
