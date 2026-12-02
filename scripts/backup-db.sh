#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${AGE_RECIPIENT:?Set the public age recipient}"
archive=${1:?Provide the output path in a private backup directory}
[[ "$archive" == *.dump.age ]] || { echo 'Use a .dump.age output file' >&2; exit 1; }
work=$(mktemp "${archive}.part.XXXXXXXX")
trap 'rm -f -- "$work"' EXIT

# PostgreSQL credentials come from libpq (prefer PGPASSFILE), never shell flags.
pg_dump --format=custom --schema=public --schema=private |
  age --recipient "$AGE_RECIPIENT" --output "$work"
test -s "$work"
# Atomic publication without overwriting any previous backup.
ln -- "$work" "$archive"
