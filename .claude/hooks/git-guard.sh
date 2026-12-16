#!/usr/bin/env bash
# PreToolUse on Bash (https://code.claude.com/docs/en/hooks): exit 2 blocks the call, stderr is the reason Claude sees.
# Workflow rules (.claude/rules/git-github.md): no commit or push on main, no force push, no Co-Authored-By trailer,
# worktrees only under .claude/worktrees/.
# Protected branches: GIT_GUARD_PROTECTED (default "main"), overridable via "env" in settings.local.json.
input=$(cat)
[[ $(jq -r '.tool_name' <<<"$input") == "Bash" ]] || exit 0
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
names="${GIT_GUARD_PROTECTED:-main}"
protected="^(${names})$"
# Read the branch where the git command will run, not the main checkout's: with worktrees
# CLAUDE_PROJECT_DIR stays on the main checkout (often on main) while the command targets a worktree.
# Start from the session cwd (project dir as fallback), then follow a `cd <dir>` and a `git -C <dir>`.
dir=$(jq -r '.cwd // empty' <<<"$input")
dir=${dir:-${CLAUDE_PROJECT_DIR:-.}}
follow() {
  local target=${1//[\"\']/}
  [[ -z "$target" ]] && return
  target=${target/#\~/$HOME}
  [[ "$target" == /* ]] || target="$dir/$target"
  dir=$target
}
follow "$(grep -Eo '(^|[;&|[:space:]])cd[[:space:]]+[^[:space:];&|]+' <<<"$cmd" | tail -n1 | sed -E 's/^.*cd[[:space:]]+//')"
follow "$(grep -Eo 'git[[:space:]]+-C[[:space:]]+[^[:space:];&|]+' <<<"$cmd" | tail -n1 | sed -E 's/^git[[:space:]]+-C[[:space:]]+//')"
branch=$(git -C "$dir" symbolic-ref --short -q HEAD 2>/dev/null)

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

# Worktrees live under <main checkout>/.claude/worktrees/ (Claude Code's default location).
if grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-C[[:space:]]+[^[:space:]]+)?[[:space:]]+worktree[[:space:]]+add([[:space:]]|$)' <<<"$cmd"; then
  read -ra args <<<"$(grep -Eo 'worktree[[:space:]]+add[^;&|]*' <<<"$cmd" | head -n1 | sed -E 's/^worktree[[:space:]]+add//')"
  path="" skip=0
  for a in "${args[@]}"; do
    if ((skip)); then skip=0; continue; fi
    case $a in
      -b|-B|--reason) skip=1 ;;
      -*) ;;
      *) path=${a//[\"\']/}; break ;;
    esac
  done
  path=${path/#\~/$HOME}
  [[ "$path" == /* ]] || path="$dir/$path"
  path=$(realpath -m "$path")
  root=$(dirname "$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)")
  [[ "$path/" == "$root/.claude/worktrees/"?* ]] \
    || block "worktrees go under $root/.claude/worktrees/<name>, not '$path'."
fi

if grep -Eq '(^|[;&|[:space:]])gh[[:space:]]+pr[[:space:]]+merge' <<<"$cmd"; then
  block "merging a pull request is the user's call. Give them the PR link."
fi
exit 0
