#!/bin/sh
# Dev `frontend` container (docker-compose.yml). The app named in $HOT runs
# `ng serve` with hot reload; every other app is built once, one after another,
# into dist/dev/<app> and served by dev-static.mjs. Each app keeps its port
# from angular.json (4600-4605).
#   ./dev.sh          container entry point
#   ./dev.sh build    rebuild the static apps (`make f-rebuild`)
set -e
APPS="portfolio workout cards media tools auth"
case " $APPS " in
  *" ${HOT:-none} "*) ;;
  *) echo "HOT must name the app to hot-reload, one of: $APPS (got '${HOT:-}')" >&2; exit 1 ;;
esac

# Keep each compiler small (tune the heap if a rebuild runs out of memory).
export NODE_OPTIONS="--max-old-space-size=768" NG_BUILD_MAX_WORKERS=1 NG_BUILD_PARALLEL_TS=0
NG=./node_modules/.bin/ng

build_static() {
  for app in $APPS; do
    [ "$app" = "$HOT" ] && continue
    echo "[dev] building $app (static)"
    "$NG" build "$app" --configuration development --output-path "dist/dev/$app" \
      || echo "[dev] $app build failed" >&2
  done
  echo "[dev] static apps built"
}

if [ "$1" = build ]; then
  build_static
  exit
fi

"$NG" serve "$HOT" --host 0.0.0.0 &
node dev-static.mjs &
build_static
wait -n
