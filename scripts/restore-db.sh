#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${AGE_IDENTITY:?Set the path to the private age identity file}"
archive=${1:?Provide the encrypted .dump.age archive}
target=${2:?Provide the name of a disposable zomoruda_restore_ database}
if [[ ! "$target" =~ ^zomoruda_restore_[a-z0-9_]+$ ]]; then
  echo 'Restore is restricted to a disposable zomoruda_restore_ database' >&2
  exit 1
fi
export PGDATABASE=$target
empty=$(psql -XAt -v ON_ERROR_STOP=1 -c "select current_database() = '$target' and not exists (
  select 1 from pg_class where relnamespace in (to_regnamespace('public'),to_regnamespace('private'))
  and relkind in ('r','p','v','m','S'))")
[[ "$empty" == t ]] || { echo 'Destination is not an empty restore database' >&2; exit 1; }

# The application archive contains public's CREATE SCHEMA. The target already owns it.
toc=$(mktemp)
trap 'rm -f -- "$toc"' EXIT
age --decrypt --identity "$AGE_IDENTITY" "$archive" | { pg_restore --list; cat > /dev/null; } |
  sed '/ SCHEMA - public /s/^/;/' > "$toc"
age --decrypt --identity "$AGE_IDENTITY" "$archive" |
  pg_restore --no-owner --exit-on-error --single-transaction --use-list "$toc" --dbname "$target"
