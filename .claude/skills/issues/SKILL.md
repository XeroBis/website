---
name: issues
description: Lists the open GitHub issues (optionally filtered by app or label) so the user can pick one to work on, then starts it with /branch. Use when the user asks what's left to do, wants to see the backlog, or asks to pick or start an issue.
argument-hint: "[app or label] [search words]"
allowed-tools: Bash(gh issue list *) Bash(gh issue view *) Bash(gh pr list *)
---
<!-- Workflow: .claude/rules/git-github.md "Workflow" step 2. gh: https://cli.github.com/manual/gh_issue_list -->

# Open issues $ARGUMENTS

## Context
- Current branch: !`git rev-parse --abbrev-ref HEAD`
- Open PRs: !`gh pr list --state open --json number,title,headRefName --template '{{range .}}#{{.number}} {{.title}} ({{.headRefName}}){{"\n"}}{{end}}'`

## Steps
1. `gh issue list --state open --limit 50 --json number,title,labels,updatedAt`. With an app or label in the arguments add `--label <it>` (labels are lower case); with words add `--search "<words>"`.
2. Show a compact table: `#`, title, labels, and a mark when an open PR's branch already starts with that number (work in progress). Group by app when there are more than ~10.
3. Ask which one to start (AskUserQuestion with up to 4 likely picks; the user can type another number).
4. For the chosen one: `gh issue view <n>`, summarise it in 2-3 lines, then run the `branch` skill with `<n>`.
5. If the current branch has uncommitted changes, say so before switching; never stash.
