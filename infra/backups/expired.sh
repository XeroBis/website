#!/bin/bash
# Reads dump names (website-YYYYMMDD.dump) on stdin and prints those to delete.
# Kept: the newest 7, whatever their age, then one dump per tier, 7-14, 15-30
# and 31-60 days old. In each tier the oldest stays, so it ages up to the
# tier's limit before the next one takes over; an empty tier keeps the closest
# older dump instead, so there is no gap while waiting.
#
#   … | infra/backups/expired.sh [today, YYYYMMDD]
set -euo pipefail

TODAY="$(date -u -d "${1:-$(date +%Y%m%d)}" +%s)"

mapfile -t DUMPS < <(grep -E '^website-[0-9]{8}\.dump$' | sort -r)
REST=("${DUMPS[@]:7}")
declare -A KEEP=()

for tier in "6 14" "14 30" "30 60"; do
  read -r min max <<< "$tier"
  in_tier="" older=""
  for name in "${REST[@]}"; do # newest to oldest
    day="${name#website-}"
    age=$(((TODAY - $(date -u -d "${day%.dump}" +%s)) / 86400))
    if ((age > max)); then
      older="${older:-$name}"
    elif ((age > min)); then
      in_tier="$name"
    fi
  done
  kept="${in_tier:-$older}"
  if [ -n "$kept" ]; then KEEP[$kept]=1; fi
done

for name in "${REST[@]}"; do
  if [ -z "${KEEP[$name]:-}" ]; then echo "$name"; fi
done
