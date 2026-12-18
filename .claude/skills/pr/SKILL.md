---
name: pr
description: "Prepares and opens a GitHub pull request for the current branch with gh (checks size and docs, runs lint and tests, pushes, writes a short description that closes the issue, targets main). Use when the work on a branch is done and committed."
argument-hint: "[draft]"
allowed-tools: Bash(git status *) Bash(git diff *) Bash(git log *) Bash(git fetch *) Bash(git push -u origin HEAD) Bash(make lint) Bash(make b-test) Bash(make f-test) Bash(gh issue view *) Bash(gh pr create *) Bash(gh pr view *) Bash(gh pr checks *) Read
---
<!-- gh: https://cli.github.com/manual/gh_pr_create — conventions: .claude/rules/git-github.md -->

# Pull request for the current branch

## Context
- Branch: !`git rev-parse --abbrev-ref HEAD`
- Commits since main: !`git log --oneline origin/main..HEAD`
- Size: !`git diff --shortstat origin/main...HEAD`
- Existing PR: !`gh pr view --json url,state --template '{{.url}} ({{.state}})' 2>/dev/null || echo none`

## Steps
1. On `main`: stop. If a PR already exists for this branch: push new commits and report its URL instead.
2. `git status --short`: uncommitted changes → run the `commit` skill first (or ask).
3. **Size**: changed lines excluding `backend/alembic/versions/*`, `uv.lock`, `package-lock.json`, `**/i18n/*.json` (`git diff --numstat origin/main...HEAD`). Over 200: mention it; over 1000: recommend splitting and ask before going on. Flag a mix of topics (refactor + feature).
4. **Docs**: if the diff changes behaviour, data model, structure or a tech choice and touches nothing in `documentation/`, stop and fix that first (CLAUDE.md "Documentation Rule").
5. **Checks**: `make lint` (it auto-fixes: if it changes files, commit them with the `commit` skill), `make b-test` if `backend/` changed (needs `docker compose up -d db`), `make f-test` if `frontend/` changed. On failure: stop, show the errors, fix them on the branch.
   - **Screenshots**: if the diff changes what a page looks like (`frontend/projects/**` templates, styles or components), run the `screenshot` skill on the states it touches and fix what the shots show wrong before going on.
6. **Issue**: number from the branch name (`feature/12-…` → 12); `gh issue view <n>` to check the PR covers its Acceptance list. Mention anything left out.
7. **Title**: commit format (`feat(media): wishlist of books to buy`); the app scope rule from CLAUDE.md applies.
8. **Body**, a few lines, no template, no AI mention:
   ```
   <What it does and why, 1-3 sentences.>

   <How to check it: for UI work, the screens and states to look at (empty, error, long text, 320 px, dark mode).>

   Closes #<n>
   ```
9. `git push -u origin HEAD`, then `gh pr create --base main --title "<title>" --body "<body>"` (`--draft` if the arguments contain `draft`; add the issue's app label with `--label`).
10. Reply with the PR URL and `gh pr checks` status. The user reviews and merges; never merge.
