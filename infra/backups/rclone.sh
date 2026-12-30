#!/bin/bash
# rclone from its Docker image, with what the backups need mounted:
#   /config/rclone  RCLONE_CONFIG_DIR: rclone.conf (Drive access, encryption
#                   passphrase), outside the repo
#   /dumps          the database dumps
#   /cards          the card images volume, read-only unless CARDS_MODE=rw
#
#   infra/backups/rclone.sh ls backup:
#
# Setup and restore: documentation/deployment.md "Backups".
set -euo pipefail

IMAGE="rclone/rclone:1.76.1@sha256:62dae32d3bf7a5d665b6bdb184ae8a154f94a4ef3481de0172d9f25768166134"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RCLONE_CONFIG_DIR="${RCLONE_CONFIG_DIR:-$HOME/.config/website-backup}"
DUMP_DIR="${DUMP_DIR:-$SCRIPT_DIR/dumps}"
CARDS_VOLUME="${CARDS_VOLUME:-website_cards_data}"

# `docker run` would silently create a missing volume, and an empty one would
# then be backed up over the real images.
docker volume inspect "$CARDS_VOLUME" > /dev/null
mkdir -p "$DUMP_DIR" "$RCLONE_CONFIG_DIR"
chmod 700 "$RCLONE_CONFIG_DIR"

TTY=()
if [ -t 0 ] && [ -t 1 ]; then TTY=(-t); fi

# The host's network: Google's sign-in redirects to 127.0.0.1:53682 (setup).
# The caller's uid: rclone rewrites rclone.conf when it renews its token.
exec docker run --rm -i "${TTY[@]}" --network host \
  --user "$(id -u):$(id -g)" \
  -v "$RCLONE_CONFIG_DIR:/config/rclone" \
  -v "$DUMP_DIR:/dumps" \
  -v "$CARDS_VOLUME:/cards:${CARDS_MODE:-ro}" \
  ${ENTRYPOINT:+--entrypoint "$ENTRYPOINT"} \
  "$IMAGE" "$@"
