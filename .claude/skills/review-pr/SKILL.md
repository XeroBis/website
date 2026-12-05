---
name: review-pr
description: Reviews a GitHub pull request or a branch against the project's rules (size, single topic, docs, tests, Python/FastAPI/database/Angular rules) and writes Conventional Comments. Use when asked to review a PR or a branch.
argument-hint: "<PR number or URL, or branch name>"
context: fork
agent: general-purpose
allowed-tools: Read Grep Glob Bash(gh pr view *) Bash(gh pr diff *) Bash(gh pr checks *) Bash(gh issue view *) Bash(git diff *) Bash(git log *) Bash(git fetch *)
---
<!-- context: fork = isolated sub-agent (https://code.claude.com/docs/en/skills)
     Review: https://google.github.io/eng-practices/review/reviewer/ , https://conventionalcomments.org/ -->

# Review of $ARGUMENTS

You are the reviewer. You change no file and post nothing on GitHub.

1. Fetch it: `gh pr view $ARGUMENTS` (title, body, linked issue), `gh pr diff $ARGUMENTS`, `gh pr checks $ARGUMENTS`. For a branch: `git fetch origin` then `git diff origin/main...origin/<branch>`. If an issue is linked (`Closes #n`), `gh issue view <n>` for its Decisions and Acceptance.
2. **Form** (`.claude/rules/git-github.md`): single topic; size (~200 lines targeted, > 1000 = split; generated files excluded); title in `type(scope): …` format with the right app scope; body with what, why, how to check, `Closes #n`; base `main`.
3. **Substance**, in this order: design, behaviour and edge cases, complexity, tests, naming, security. Apply `CLAUDE.md` and the rules matching the files (`python.md`, `fastapi.md`, `database.md`, `tests.md`, `angular.md`, `css-html.md`). Project-specific checks:
   - every route has the right auth dependency, another user's data is a 404, writes are CSRF-protected, with the matching tests;
   - models have `__table_args__` schema, are imported in `alembic/env.py` and `tests/conftest.py`, the migration is reviewed and reversible;
   - `documentation/` updated per CLAUDE.md's table (`features.md`, `data-model.md`, `decisions.md`…);
   - frontend: relative `/api/<app>/` URLs, shared code only via `@shared`, every text in both `fr.json` and `en.json`, no `.subscribe()` leak;
   - the issue's Acceptance list is covered.
4. Output:
   - a one-line verdict: **Approve**, **Approve after fixes** or **Needs work**;
   - at most 15 comments, `label (decoration): subject` + `file:line` + why, using `issue (blocking)`, `suggestion (non-blocking)`, `question`, `nitpick`, `praise`, blocking ones first. Nothing ruff/black/Prettier already covers.
5. If the user wants them posted: give `gh pr review <n> --comment --body "…"` (or `--request-changes`), or suggest `/code-review --comment`.
