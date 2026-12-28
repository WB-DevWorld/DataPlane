#!/bin/bash
# A copy of the database: "once" makes one now; otherwise one at the start and then every night at 02:30 UTC.
# There are KEEP_DAYS places, and each night takes the next one, so the oldest copy makes room for the newest.
set -uo pipefail
copy() {
  local place file
  place=$(( $(date -u +%s) / 86400 % KEEP_DAYS ))
  file=/backups/data-$place.dump
  # The old copy in this place stays until the new one is whole and can be read.
  if pg_dump -h db -U postgres -Fc data > /backups/unfinished.dump && pg_restore -l /backups/unfinished.dump > /dev/null; then
    mv -f /backups/unfinished.dump "$file"
    echo "$(date -u +%FT%TZ) backup made: $file, $(stat -c %s "$file") bytes"
  else
    echo "$(date -u +%FT%TZ) BACKUP FAILED"
    return 1
  fi
}
if [ "${1:-}" = once ]; then copy; exit; fi
trap 'exit 0' TERM INT
copy
while true; do
  now=$(date -u +%s); next=$(date -u -d '02:30' +%s)
  [ "$next" -gt "$now" ] || next=$(date -u -d 'tomorrow 02:30' +%s)
  sleep $((next - now)) & wait $!
  copy
done
