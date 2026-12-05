#!/usr/bin/env bash
# PostToolUse on Edit|Write (https://code.claude.com/docs/en/hooks): exit 2 shows stderr to Claude.
# Prettier (frontend/.prettierrc) on the edited frontend file. The host's Node is too old, so it runs in the
# dev `frontend` container; skipped when that container isn't running.
input=$(cat)
f=$(jq -r '.tool_input.file_path // empty' <<<"$input")
dir="${CLAUDE_PROJECT_DIR}/frontend"
[[ "$f" == "$dir"/projects/* && -f "$f" ]] || exit 0
case "$f" in *.ts|*.html|*.scss|*.css|*.json) ;; *) exit 0 ;; esac
cd "$CLAUDE_PROJECT_DIR" || exit 0
[[ -n $(docker compose ps -q --status running frontend 2>/dev/null) ]] || exit 0
rel=${f#"$dir"/}
out=$(docker compose exec -T frontend node_modules/.bin/prettier --write --log-level warn "$rel" 2>&1) || {
  echo "Prettier could not format frontend/$rel:" >&2
  echo "$out" | tail -20 >&2
  exit 2
}
exit 0
