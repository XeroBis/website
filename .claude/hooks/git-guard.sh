#!/usr/bin/env bash
# PreToolUse on Bash (https://code.claude.com/docs/en/hooks): exit 2 blocks the call, stderr is the reason Claude sees.
# Workflow rules (.claude/rules/git-github.md): no commit or push on main, no force push, no Co-Authored-By trailer.
# Protected branches: GIT_GUARD_PROTECTED (default "main"), overridable via "env" in settings.local.json.
input=$(cat)
[[ $(jq -r '.tool_name' <<<"$input") == "Bash" ]] || exit 0
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
names="${GIT_GUARD_PROTECTED:-main}"
protected="^(${names})$"
branch=$(git -C "${CLAUDE_PROJECT_DIR:-.}" symbolic-ref --short -q HEAD 2>/dev/null)

block() { echo "Blocked by git-guard: $1" >&2; exit 2; }

if grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+commit([[:space:]]|$)' <<<"$cmd"; then
  grep -qi 'co-authored-by' <<<"$cmd" && block "no Co-Authored-By trailer in commits."
  [[ "$branch" =~ $protected ]] && block "no commit on '$branch'. Create a work branch first (/branch)."
fi

if grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+push([[:space:]]|$)' <<<"$cmd"; then
  # --force-with-lease is allowed, plain --force / -f is not.
  grep -Eq '[[:space:]](--force([[:space:]]|$)|-f([[:space:]]|$)|\+[^[:space:]]+)' <<<"$cmd" \
    && block "no force push. Add commits instead (review fixes go in new commits)."
  # Explicit refspec to a protected branch: `git push origin main`, `git push origin HEAD:main`.
  grep -Eq "git[[:space:]]+push([[:space:]]+-[^[:space:]]+)*[[:space:]]+[^[:space:]-]+[[:space:]]+([^[:space:]]*:)?(${names})([[:space:]]|$)" <<<"$cmd" \
    && block "no direct push to a protected branch. Open a pull request (/pr)."
  # Bare `git push` while on a protected branch.
  if [[ "$branch" =~ $protected ]] && ! grep -Eq 'git[[:space:]]+push([[:space:]]+-[^[:space:]]+)*[[:space:]]+[^[:space:]-]+[[:space:]]+[^[:space:]-]+' <<<"$cmd"; then
    block "you are on '$branch' (protected), push refused. Work on a branch (/branch)."
  fi
fi

if grep -Eq '(^|[;&|[:space:]])gh[[:space:]]+pr[[:space:]]+merge' <<<"$cmd"; then
  block "merging a pull request is the user's call. Give them the PR link."
fi
exit 0
