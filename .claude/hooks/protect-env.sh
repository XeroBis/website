#!/usr/bin/env bash
# PreToolUse (https://code.claude.com/docs/en/hooks): exit 2 blocks the call, stderr is the reason Claude sees.
# Blocks reading or writing any .env file (except .env.template / .env.example), including through Bash (cat .env…).
input=$(cat)
hint="Variable names and dev defaults are in .env.template, docker-compose.yml and backend/core/config.py; the real values live in .env (untracked, edited by a human)."
tool=$(jq -r '.tool_name' <<<"$input")
is_env() {
  local b
  b=$(basename -- "$1")
  [[ "$b" =~ ^\.env(\..+)?$ && "$b" != ".env.template" && "$b" != ".env.example" ]]
}

case "$tool" in
  Read|Edit|Write|MultiEdit)
    f=$(jq -r '.tool_input.file_path // empty' <<<"$input")
    if [[ -n "$f" ]] && is_env "$f"; then
      echo "Blocked by protect-env: no access to $(basename -- "$f"). $hint" >&2
      exit 2
    fi ;;
  Bash)
    cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
    # Drop the allowed templates, then look for a .env or .env.xxx word.
    rest=${cmd//.env.template/}
    rest=${rest//.env.example/}
    if grep -Eq '(^|[[:space:]/"'"'"'=])\.env(\.[A-Za-z0-9_-]+)?([[:space:]"'"'"';|&)>]|$)' <<<"$rest"; then
      echo "Blocked by protect-env: the command touches a .env file. $hint" >&2
      exit 2
    fi ;;
esac
exit 0
