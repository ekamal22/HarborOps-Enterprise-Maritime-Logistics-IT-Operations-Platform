#!/usr/bin/env bash
# Compares a restored database with the backup it came from and re-checks its
# constraints and inbox and projection invariants. Read-only. Exits non-zero on
# any difference.
#
#   db-verify.sh --backup BACKUP_DIR --target CONTAINER
set -euo pipefail
source "$(dirname "$0")/lib.sh"
backup="" target=""
while (($#)); do
  case "$1" in
    --backup) backup="$2"; shift 2 ;;
    --target) target="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -d "$backup" && -n "$target" ]] || die "--backup and --target are required"
database="$(manifest_value "$backup" database)"
user="$(manifest_value "$backup" owner)"
failed=0
compare() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$expected" == "$actual" ]]; then
    echo "verify: $name match"
  else
    echo "verify: $name MISMATCH" >&2
    diff <(printf '%s\n' "$expected") <(printf '%s\n' "$actual") | head -n 12 | cut -c1-240 >&2 || true
    failed=1
  fi
}
compare "database owner, privileges and settings" "$(cat "$backup/database.txt")" \
  "$(psql_in "$target" "$user" "$database" < "$M19_DIR/sql/database-privileges.sql")"
compare "migration history" "$(cat "$backup/migrations.txt")" \
  "$(migration_history "$target" "$user" "$database")"
compare "row counts and content hashes" "$(cat "$backup/data.tsv")" \
  "$(data_hash "$target" "$user" "$database" < "$backup/data.tsv")"
compare "table and column set" "$(cut -d'|' -f1,2 "$backup/data.tsv")" \
  "$(data_spec "$target" "$user" "$database")"
compare "schema, constraints, triggers, policies and grants" "$(cat "$backup/schema.txt")" \
  "$(schema_fp "$target" "$user" "$database")"
psql_in "$target" "$user" "$database" < "$M19_DIR/sql/integrity.sql" 2>&1 || failed=1
((failed == 0)) || die "verification failed for $target"
echo "verify: PASS"
