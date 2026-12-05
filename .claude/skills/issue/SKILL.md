---
name: issue
description: Turns what was just discussed into a GitHub issue (context, decisions, scope, acceptance, docs to update) with the right app and kind labels. Use after talking through a feature, bug or change with the user, when they want it recorded for later, or when they say "create an issue", "open a ticket", "add it to the backlog".
argument-hint: "[short title or topic]"
allowed-tools: Bash(gh issue list *) Bash(gh issue create *) Bash(gh label list *) Bash(gh label create *) Read Grep Glob
---
<!-- Workflow: .claude/rules/git-github.md "Workflow" step 1. gh: https://cli.github.com/manual/gh_issue_create -->

# New issue: $ARGUMENTS

## 1. Make sure the need is understood
- If the discussion hasn't settled the choices yet, follow the `plan-and-document` skill's questioning first (read `documentation/` and the code, ask with AskUserQuestion, recommended defaults). Don't create an issue from a vague one-liner.
- Don't write code or edit `documentation/` now: that happens on the work branch.

## 2. Avoid duplicates
`gh issue list --state open --search "<keywords>"`. If one already covers it, show it and ask whether to add a comment to it instead.

## 3. Write the issue (English)
- **Title**: `<App>: <what the user gets>`, short. Example: `Media: wishlist of books to buy`.
- **Body** (Markdown, only the sections that have content):
  ```
  ## Context
  Why this is needed, in 1-3 sentences.

  ## Decisions
  - Each choice settled in the discussion (and the rejected option when it matters).

  ## Scope
  In: … / Out (later or never): …

  ## Acceptance
  - [ ] Observable behaviour, one per line (including the access rules: anonymous, no app grant, other user's data).

  ## Docs
  `documentation/features.md` (Media), `data-model.md` (media schema), …
  ```
- If the work is big (more than ~1000 changed lines expected), propose splitting it into several issues (backend first, then UI) before creating anything.

## 4. Labels
- `gh label list` once. One app label (`portfolio`, `workout`, `cards`, `media`, `tools`, `auth`, `infra`, all lower case) and one kind (`enhancement`, `bug`, `documentation`).
- Missing app label: `gh label create <app> --description "<app> app"` (no colour flag needed).

## 5. Create
`gh issue create --title "<title>" --body "<body>" --label "<app>" --label "<kind>"` (use a heredoc for the body). No AI mention.

## 6. Report
One line: `#<n> <title>` + URL, then ask whether to start it now (`/branch <n>`).
