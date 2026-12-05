#!/usr/bin/env bash
# SessionStart (https://code.claude.com/docs/en/hooks#sessionstart): stdout is added to Claude's context.
# Tells Claude which branch it is on and, for a work branch named after an issue (feature/12-…),
# loads that issue so a new session picks the work up without being told.
cd "$CLAUDE_PROJECT_DIR" || exit 0
branch=$(git symbolic-ref --short -q HEAD 2>/dev/null) || exit 0
dirty=$(git status --porcelain 2>/dev/null | wc -l)
echo "Git: on branch '$branch' ($dirty uncommitted file(s))."
if [[ "$branch" == "main" ]]; then
  echo "On main: talk and create issues here (/issue); start work with /issues or /branch."
  exit 0
fi
ahead=$(git rev-list --count origin/main..HEAD 2>/dev/null)
echo "$ahead commit(s) ahead of origin/main."
id=$(sed -nE 's#^[a-z]+/([0-9]+)-.*#\1#p' <<<"$branch")
[[ -n "$id" ]] && command -v gh >/dev/null || exit 0
issue=$(timeout 8 gh issue view "$id" --json number,title,state,labels,body \
  --template '#{{.number}} {{.title}} ({{.state}}){{range .labels}} [{{.name}}]{{end}}
{{.body}}' 2>/dev/null) || exit 0
echo "This branch works on GitHub issue:"
echo "$issue" | head -60
pr=$(timeout 8 gh pr view --json url,isDraft --template '{{.url}}{{if .isDraft}} (draft){{end}}' 2>/dev/null)
[[ -n "$pr" ]] && echo "Open pull request: $pr"
exit 0
