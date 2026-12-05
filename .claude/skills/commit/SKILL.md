---
name: commit
description: Reviews the working-tree changes and creates a clean conventional commit scoped by app (feat(cards): …), in an isolated sub-agent. Pass "push" to push afterwards. Use when a coherent step of work on a branch is done.
argument-hint: "[push] [hint about what changed]"
context: fork
agent: general-purpose
allowed-tools: Bash(git status *) Bash(git diff *) Bash(git log *) Bash(git add *) Bash(git commit *) Bash(git push -u origin HEAD) Bash(git rev-parse *)
---
<!-- context: fork = runs in a sub-agent that doesn't see the conversation (https://code.claude.com/docs/en/skills).
     Conventions: CLAUDE.md "Commits" and .claude/rules/git-github.md "Commits". -->

# Commit

You run in a sub-agent: you don't know the conversation, rely on git and on the hint in the arguments ($ARGUMENTS).

## Context
- Branch: !`git rev-parse --abbrev-ref HEAD`
- Status: !`git status --short`
- Recent commits (follow their style): !`git log --oneline -8`

## Steps
1. If the branch is `main`: stop and tell the caller to run `/branch` first.
2. `git diff` and `git diff --staged` to understand the changes.
3. Refuse to commit if a `.env`, key, password, token or cookie value appears in the changes: report it and stop.
4. If the changes mix unrelated topics, commit only the first coherent group and list what's left.
5. `git add` the relevant files by name (never `-A`; never `.claude/settings.local.json`, `node_modules/`, `dist/`, `infra/backups/dumps/`).
6. Message in **English**, `type(scope): description`, imperative, lower case, ≤ 72 characters.
   - Types: `feat`, `fix`, `refactor`, `perf`, `style`, `test`, `docs`, `build`, `ci`, `chore`.
   - Scope = the app touched: `portfolio`, `workout`, `cards`, `media`, `tools`, `auth`, or `infra` / `backend`. **No scope** when several apps change.
   - Describe the user-facing *what* (`feat(media): wishlist of books to buy`), not the files.
   - Body only when the why isn't obvious. **Never** a `Co-Authored-By` trailer or any AI mention.
7. `git commit -m "<subject>"` (add `-m "<body>"` if needed).
8. If the arguments contain `push`: `git push -u origin HEAD`.
9. Reply with the short hash and subject (and what's left uncommitted, if anything).
