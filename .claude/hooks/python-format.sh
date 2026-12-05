#!/usr/bin/env bash
# PostToolUse on Edit|Write (https://code.claude.com/docs/en/hooks): exit 2 shows stderr to Claude.
# Auto-fixes the edited backend file like `make lint` and .githooks/pre-commit: ruff --fix (imports, pyupgrade) then black.
# Lint errors ruff can't fix are left to lint-before-stop.sh.
input=$(cat)
f=$(jq -r '.tool_input.file_path // empty' <<<"$input")
backend="${CLAUDE_PROJECT_DIR}/backend"
[[ "$f" == "$backend"/*.py && -f "$f" ]] || exit 0
case "$f" in */.venv/*) exit 0 ;; esac
command -v uv >/dev/null || exit 0
rel=${f#"$backend"/}
cd "$backend" || exit 0
uv run --quiet ruff check --fix --exit-zero --quiet "$rel" >/dev/null 2>&1
out=$(uv run --quiet black --quiet "$rel" 2>&1) || {
  echo "black could not format backend/$rel (syntax error?):" >&2
  echo "$out" | tail -20 >&2
  exit 2
}
exit 0
