---
name: branch
description: Creates a well-named work branch from an up-to-date origin/main (feature/, fix/, refactor/, docs/, chore/ + issue number). Use when starting an issue, a feature or a fix.
argument-hint: "<issue number> | <type> <short description>"
allowed-tools: Bash(git status *) Bash(git fetch *) Bash(git switch *) Bash(git branch *) Bash(gh issue view *)
---
<!-- Conventions: .claude/rules/git-github.md "Branches" -->

# New branch: $ARGUMENTS

1. `git status --short`: if there are uncommitted changes, stop and ask what to do with them (commit them on their branch, or leave them). Never `git stash`.
2. With an issue number: `gh issue view <n> --json number,title,labels`. Type from its labels: `bug` → `fix/`, `documentation` → `docs/`, otherwise `feature/` (`refactor/` / `chore/` when the issue is clearly one).
   Without one: take the type from the arguments, and ask whether an issue should be created first (`/issue`).
3. Name: prefix + issue number + 2 to 5 English words, kebab-case, no accents: `feature/12-media-wishlist`.
4. If a local or remote branch already starts with `<prefix><n>-`, switch to it instead of creating a new one.
5. `git fetch origin`, then `git switch --no-track -c <name> origin/main` (`--no-track` so a bare `git push` never targets `main`).
6. Reply in one line: branch name, base `origin/main`, the issue it works on. Then re-read the issue's Decisions/Scope/Acceptance before starting.
