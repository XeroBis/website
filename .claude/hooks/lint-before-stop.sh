#!/usr/bin/env bash
# Stop hook (https://code.claude.com/docs/en/hooks#stop): exit 2 keeps Claude working and hands it stderr.
# `ruff check` (as in CI, blocking) on the backend .py files changed or added since HEAD.
# Tests are not run here (too slow for every reply): /pr runs them before opening the PR.
input=$(cat)
# Already re-run once by this hook: don't loop.
[[ $(jq -r '.stop_hook_active // false' <<<"$input") == "true" ]] && exit 0
cd "${CLAUDE_PROJECT_DIR}/backend" || exit 0
command -v uv >/dev/null || exit 0
mapfile -t files < <({ git diff --name-only --diff-filter=d --relative HEAD; git ls-files --others --exclude-standard; } 2>/dev/null \
  | grep -E '\.py$' | sort -u)
((${#files[@]})) || exit 0
out=$(uv run --quiet ruff check "${files[@]}" 2>&1) || {
  echo "ruff fails on the changed backend files (blocking in CI). Fix the code, no # noqa:" >&2
  echo "$out" | tail -30 >&2
  exit 2
}
exit 0
