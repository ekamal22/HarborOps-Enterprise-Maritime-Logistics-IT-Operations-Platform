#!/usr/bin/env bash
# Logical backup of one HarborOps database from a running PostgreSQL container.
# Does not modify the source database. The dump, the row hashes and the schema fingerprint
# are all taken from one exported snapshot, so they agree even under live writes.
#
#   db-backup.sh --container NAME --out STORE_DIR [--database harborops] [--user harborops]
set -euo pipefail
source "$(dirname "$0")/lib.sh"
umask 077
container="" out="" database=harborops user=harborops
while (($#)); do
  case "$1" in
    --container) container="$2"; shift 2 ;;
    --out) out="$2"; shift 2 ;;
    --database) database="$2"; shift 2 ;;
    --user) user="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -n "$container" && -n "$out" ]] || die "--container and --out are required"
[[ "$(docker inspect -f '{{.State.Running}}' "$container" 2>/dev/null)" == true ]] ||
  die "source container $container is not running"
# Some tables force row level security, which hides rows from an ordinary owner.
[[ "$(psql_in "$container" "$user" "$database" -c \
  "SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user")" == t ]] ||
  die "backup user $user must bypass row level security"

mkdir -p "$out"
: > "$out/.harborops-backup-store"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
final="$out/harborops-$stamp"
work="$final.partial"
[[ ! -e "$final" && ! -e "$work" ]] || die "backup $final already exists"
mkdir "$work"
holder_pid=""
cleanup() {
  [[ -z "$holder_pid" ]] || { echo "COMMIT;" >&"${HOLDER[1]}" 2>/dev/null || true; }
  [[ ! -d "$work" ]] || rm -rf -- "${work:?}"
}
trap cleanup EXIT

# Hold one transaction open for the life of the export.
coproc HOLDER { psql_in "$container" "$user" "$database"; }
holder_pid="$HOLDER_PID"
echo "BEGIN ISOLATION LEVEL REPEATABLE READ; SELECT pg_export_snapshot();" >&"${HOLDER[1]}"
IFS= read -r -t 60 snapshot <&"${HOLDER[0]}" || die "could not export a snapshot"
[[ -n "$snapshot" ]] || die "empty snapshot identifier"

docker exec "$container" pg_dump -U "$user" -d "$database" --format=custom \
  --snapshot="$snapshot" --exclude-table-data='public.*_proof_keys' > "$work/database.dump"
data_spec "$container" "$user" "$database" "$snapshot" |
  data_hash "$container" "$user" "$database" "$snapshot" > "$work/data.tsv"
schema_fp "$container" "$user" "$database" "$snapshot" > "$work/schema.txt"
{ fp_prelude "$snapshot"
  echo 'SELECT "MigrationId" FROM public."__EFMigrationsHistory" ORDER BY 1; COMMIT;'
} | psql_in "$container" "$user" "$database" > "$work/migrations.txt"
psql_in "$container" "$user" "$database" < "$M19_DIR/sql/roles.sql" > "$work/roles.sql"
psql_in "$container" "$user" "$database" < "$M19_DIR/sql/database-privileges.sql" > "$work/database.txt"
{
  echo "format=1"
  echo "created_utc=$stamp"
  echo "source_revision=${HARBOROPS_SOURCE_SHA:-unrecorded}"
  echo "database=$database"
  echo "owner=$user"
  echo "server_version=$(psql_in "$container" "$user" "$database" -c 'SHOW server_version')"
  echo "migration_head=$(tail -n 1 "$work/migrations.txt")"
  echo "migration_count=$(wc -l < "$work/migrations.txt" | tr -d ' ')"
  echo "tables=$(wc -l < "$work/data.tsv" | tr -d ' ')"
  echo "runtime_roles=$(psql_in "$container" "$user" "$database" -c \
    "SELECT string_agg(rolname, ',' ORDER BY rolname) FROM pg_roles WHERE rolname LIKE 'harborops\\_%' AND NOT rolsuper")"
} > "$work/manifest.txt"
echo "COMMIT;" >&"${HOLDER[1]}"
holder_pid=""

docker exec -i "$container" pg_restore --list < "$work/database.dump" > /dev/null ||
  die "the written dump is not readable"
(cd "$work" && sha256sum database.dump roles.sql database.txt data.tsv schema.txt migrations.txt manifest.txt > SHA256SUMS)
mv "$work" "$final"
chmod -R a-w "$final"
echo "$final"
