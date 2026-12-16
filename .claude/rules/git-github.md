<!-- Loaded every session (no paths:). Sources: https://code.claude.com/docs/en/memory#organize-rules-with-claude/rules/
     Size: https://google.github.io/eng-practices/review/developer/small-cls.html
     Review: https://google.github.io/eng-practices/review/reviewer/ , https://conventionalcomments.org/
     GitHub CLI: https://cli.github.com/manual/ -->

# Git, GitHub, issues and pull requests

Repo: `github.com/XeroBis/website`, driven with `gh` (already authenticated). Default and only long-lived branch: **`main`**, which deploys to prod on every push (CI `deploy` job).

## Workflow
1. **Talk.** The user describes a need. Ask the questions that matter (`plan-and-document` skill), then write it up as a GitHub issue with `/issue`. No code and no `documentation/` edit at this stage.
2. **Pick.** `/issues` lists open issues; the user picks one.
3. **Branch.** `/branch <issue number>` creates the work branch from an up-to-date `origin/main`.
4. **Work.** Code, tests and `documentation/` updates together, on the branch (CLAUDE.md "Documentation Rule"). Commit as coherent steps with `/commit`.
5. **PR.** `/pr` checks size, runs lint and tests, pushes and opens the pull request (`Closes #<n>`). **The user reviews and merges**; Claude never merges.

## Branches
- Never commit or push on `main` (blocked by the `git-guard` hook). Always a work branch and a pull request.
- Name: `feature/`, `fix/`, `refactor/`, `docs/`, `chore/` + issue number + 2 to 5 English words in kebab-case: `feature/12-media-wishlist`. The `session-context` hook reads the issue number from that name.
- Created with `git fetch origin` then `git switch --no-track -c <name> origin/main`.
- Never `git stash`, never force push, never rebase a pushed branch. To catch up with `main`: `git merge origin/main`.

## Worktrees
- A worktree lives under `.claude/worktrees/<name>` of the main checkout (Claude Code's default location, ignored by git), never next to the repo or in `/tmp` (blocked by the `git-guard` hook).
- Created with `git fetch origin` then `git worktree add .claude/worktrees/<name> --no-track -b <branch> origin/main`; same branch name rules as above.
- Removed with `git worktree remove .claude/worktrees/<name>` once its pull request is merged.

## Commits
- Format from CLAUDE.md: conventional commits scoped by app, `type(scope): description`, in English, imperative, lower case, ≤ 72 characters: `feat(cards): …`, `fix(workout): …`, `style(media): …`.
  - Types: `feat`, `fix`, `refactor`, `perf`, `style`, `test`, `docs`, `build`, `ci`, `chore`.
  - Scopes: `portfolio`, `workout`, `cards`, `media`, `tools`, `auth`, plus `infra` and `backend`. No scope for a change spanning several apps.
  - Describe the user-facing *what*, not the files touched.
- Body only when the why isn't obvious. Never a `Co-Authored-By` trailer or any mention of AI (attribution setting + `git-guard`).
- One commit = one coherent change that passes `make lint` and the tests.
- Never commit `.env`, secrets, `.claude/settings.local.json`, `node_modules/`, `dist/`, dumps.

## Issues
- Title: short, in English, what the user gets (`Media: wishlist of books to buy`), prefixed with the app name.
- Body: **Context** (why), **Decisions** (what was settled in the discussion), **Scope** (what's in / out), **Acceptance** (checklist), **Docs** (which `documentation/` files will change).
- Labels: one app label (`portfolio`, `workout`, `cards`, `media`, `tools`, `auth`, `infra`, all lower case) + one kind (`enhancement`, `bug`, `documentation`).

## Pull request size
- **One topic**: a feature, or a fix, or a refactoring. A refactoring needed by a feature goes in its own PR first. ([source](https://google.github.io/eng-practices/review/developer/small-cls.html))
- **Target about 200 changed lines; above 1000, split.** Not counted: `alembic/versions/*`, `uv.lock`, `package-lock.json`, `**/i18n/*.json`.
- Tests and documentation go in the same PR as the code.
- Splitting a big feature: backend (model, migration, routes, tests, docs) then the Angular screen; or stacked PRs (B targets A's branch).

## Opening a PR (author)
- Self-review the whole diff first: no debug code, no unrelated change.
- **Draft** while not ready; ready for review when CI is green.
- Title in commit format. Description in a few lines: what and why, how to check it (states to look at for UI work), `Closes #<n>`. No template, no AI mention.
- Review fixes go in new commits, no squash during review.

## Reviewing a PR
- Approve as soon as the PR **improves code health**, even if imperfect. ([source](https://google.github.io/eng-practices/review/reviewer/))
- Order: design, behaviour, complexity, tests, naming, comments, style.
- Comments prefixed with [Conventional Comments](https://conventionalcomments.org/): `issue (blocking):`, `suggestion (non-blocking):`, `question:`, `nitpick:`, `praise:`, always with the why.
