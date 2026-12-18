#!/bin/sh
# Dev server for the screenshot skill (.claude/skills/screenshot/SKILL.md).
#   preview.sh start <app>   print the base URL serving <app> from this checkout
#   preview.sh stop <app>    stop the preview server `start` may have started
#
# `start` uses the running stack's port when it already serves this checkout's
# code live: the stack runs from this checkout and <app> is its HOT app.
# Otherwise it starts a preview `ng serve` of this checkout's frontend/
# (worktree or not) in the dev frontend image, on the app's port + 10, with
# /api proxied to the running backend, and waits until it has compiled.
set -e

usage() {
  echo "usage: preview.sh start|stop <portfolio|workout|cards|media|auth|tools>" >&2
  exit 1
}

action=$1
app=$2
case "$app" in
  portfolio) port=4600 ;;
  workout) port=4601 ;;
  cards) port=4602 ;;
  media) port=4603 ;;
  auth) port=4604 ;;
  tools) port=4605 ;;
  *) usage ;;
esac
name="screenshot-preview-$app"
preview_port=$((port + 10))

if [ "$action" = stop ]; then
  docker rm -f "$name" >/dev/null 2>&1 && echo "stopped $name" || echo "no $name running"
  exit 0
fi
[ "$action" = start ] || usage

if [ "$(docker inspect -f '{{.State.Running}}' website-backend-1 2>/dev/null)" != true ]; then
  echo "The dev stack isn't running: start it with 'make up HOT=$app' in the main checkout." >&2
  exit 2
fi

checkout=$(git rev-parse --show-toplevel)
stack_dir=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' website-frontend-1 2>/dev/null || true)
stack_hot=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' website-frontend-1 2>/dev/null | sed -n 's/^HOT=//p')
if [ "$stack_dir" = "$checkout" ] && [ "$stack_hot" = "$app" ]; then
  echo "http://localhost:$port"
  exit 0
fi

docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --rm --init --name "$name" --network website_default \
  -p "$preview_port:$preview_port" \
  -e API_TARGET=http://backend:8000 \
  -e NODE_OPTIONS=--max-old-space-size=768 -e NG_BUILD_MAX_WORKERS=1 -e NG_BUILD_PARALLEL_TS=0 \
  -v "$checkout/frontend:/app" -v /app/node_modules -v /app/.angular \
  website-frontend \
  ./node_modules/.bin/ng serve "$app" --host 0.0.0.0 --port "$preview_port" \
  --proxy-config proxy.conf.mjs >/dev/null

# Wait for the first compile (a few minutes at most); a compile error stops it.
i=0
while [ $i -lt 90 ]; do
  logs=$(docker logs "$name" 2>&1 || true)
  case "$logs" in
    *"[ERROR]"*)
      echo "$logs" | tail -30 >&2
      docker rm -f "$name" >/dev/null 2>&1 || true
      exit 3
      ;;
    *"Local:"*)
      echo "http://localhost:$preview_port"
      exit 0
      ;;
  esac
  if [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" != true ]; then
    echo "$logs" | tail -30 >&2
    exit 3
  fi
  sleep 2
  i=$((i + 1))
done
echo "$name didn't finish compiling in 3 minutes; see 'docker logs $name'." >&2
exit 3
