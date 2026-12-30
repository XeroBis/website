#!/bin/bash
# Daily backup, run from the host crontab (documentation/deployment.md
# "Backups"):
#   1. pg_dump of the whole `website` database in custom format (compressed,
#      and restore.sh can pull a single schema out of it); newest 7 in dumps/.
#   2. The dump, encrypted, to Google Drive; old ones there pruned by
#      expired.sh.
#   3. The card images, one copy on Drive, when they changed.
# A failure sends an email through msmtp; a success sends nothing.
#
# Not covered: Transfer's files (`tools_data`).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
# Overridable for testing against the dev stack:
#   COMPOSE_FILE=docker-compose.yml NO_EMAIL=1 infra/backups/backup.sh
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
export DUMP_DIR="${DUMP_DIR:-$SCRIPT_DIR/dumps}"
RECIPIENT="${RECIPIENT:-alanbignon2@gmail.com}"
NAME="website-$(date +%Y%m%d).dump"
OUT="$DUMP_DIR/$NAME"
STEP="starting"

on_exit() {
  local status=$?
  if [ "$status" -eq 0 ]; then return; fi
  echo "Backup FAILED while $STEP (exit $status)" >&2
  if [ -n "${NO_EMAIL:-}" ]; then return; fi
  msmtp -a default "$RECIPIENT" <<EOF
From: $RECIPIENT
To: $RECIPIENT
Subject: Website backup FAILED - $(date +%F)

The website backup failed while $STEP (exit $status).

Log on the server: infra/backups/backup.log
Existing backups were left in place.
EOF
}
trap on_exit EXIT

drive() { "$SCRIPT_DIR/rclone.sh" "$@"; }

echo "== $(date '+%F %T')"
mkdir -p "$DUMP_DIR"

STEP="waiting for the previous backup, still running"
exec 9> "$DUMP_DIR/.lock"
flock -n 9

STEP="dumping the database"
# Written to a temp name first, so a failed dump never replaces a good one.
(cd "$REPO_DIR" && docker compose -f "$COMPOSE_FILE" exec -T db \
  pg_dump -U website -Fc website) > "$OUT.partial"
mv "$OUT.partial" "$OUT"
echo "$OUT ($(stat -c %s "$OUT") bytes)"

STEP="removing old dumps from the server"
# keep only the newest 7
ls -1 "$DUMP_DIR"/website-*.dump | sort -r | tail -n +8 | xargs -r rm --

STEP="uploading the dump to Google Drive"
drive copy "/dumps/$NAME" backup:db

STEP="removing old dumps from Google Drive"
EXPIRED="$(drive lsf backup:db | "$SCRIPT_DIR/expired.sh")"
for name in $EXPIRED; do
  drive deletefile "backup:db/$name"
  echo "Removed from Drive: $name"
done

STEP="uploading the card images to Google Drive"
ENTRYPOINT="sh" drive -s < "$SCRIPT_DIR/upload-cards.sh"

echo "Backup complete."
