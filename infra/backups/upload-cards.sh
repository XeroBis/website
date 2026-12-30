#!/bin/sh
# Runs inside the rclone container (backup.sh). Uploads the card images as one
# archive, only when they changed: its name carries a fingerprint of every
# file's path, size and date. One archive instead of 51,000 files, because
# Drive takes about 2 new files per second.
set -euo pipefail

cd /cards
list() { find . -type f ! -name '.upload-*' ! -name '*.part' ! -name '*.tmp' | sort; }

if [ -z "$(list | head -n 1)" ]; then
  echo "No card images found, keeping the existing archive." >&2
  exit 1
fi

fingerprint="$(list | tr '\n' '\0' | xargs -0 stat -c '%n %s %Y' | sha256sum | cut -c1-12)"
archive="cards-$fingerprint.tar"

rclone mkdir backup:cards
existing="$(rclone lsf backup:cards)"
if echo "$existing" | grep -x "$archive" > /dev/null; then
  echo "Card images unchanged."
else
  # Under a temporary name until complete: a cut upload never looks finished.
  list > /tmp/files
  tar -cf - -T /tmp/files | rclone rcat backup:cards/partial
  rclone moveto backup:cards/partial "backup:cards/$archive"
  echo "Card images uploaded: $archive"
fi
# Only the current archive stays.
rclone delete backup:cards --exclude "/$archive"
