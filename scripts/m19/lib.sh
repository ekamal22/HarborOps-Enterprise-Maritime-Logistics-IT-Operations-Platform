# Shared helpers for the HarborOps database backup and isolated restore scripts.
# Sourced, not executed. All SQL runs inside the database container over stdin, so
# no host path is ever handed to a container and no password appears in an argument.
export MSYS_NO_PATHCONV=1

M19_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RESTORE_LABEL="ho.harborops.restore-target"

die() { echo "ERROR: $*" >&2; exit 1; }

# psql_in CONTAINER USER DATABASE [psql args...]; SQL on stdin or via -c.
psql_in() {
  local container="$1" user="$2" database="$3"; shift 3
  docker exec -i "$container" psql -X -q -At -v ON_ERROR_STOP=1 -U "$user" -d "$database" "$@"
}

# Session settings that make row text independent of server or client defaults.
fp_prelude() {
  local snapshot="${1:-}"
  echo "BEGIN ISOLATION LEVEL REPEATABLE READ;"
  [[ -z "$snapshot" ]] || echo "SET TRANSACTION SNAPSHOT '$snapshot';"
  echo "SET LOCAL TimeZone='UTC'; SET LOCAL DateStyle='ISO'; SET LOCAL IntervalStyle='postgres';"
  echo "SET LOCAL bytea_output='hex'; SET LOCAL extra_float_digits=1; SET LOCAL search_path=pg_catalog;"
  echo "SET LOCAL row_security=off;"
}

# data_spec CONTAINER USER DATABASE [snapshot] -> "schema.table|col,col" per table.
# Tables holding provisioned verifier keys are never exported or fingerprinted.
data_spec() {
  { fp_prelude "${4:-}"; cat "$M19_DIR/sql/data-spec.sql"; echo "COMMIT;"; } |
    psql_in "$1" "$2" "$3"
}

# data_hash CONTAINER USER DATABASE [snapshot] ; spec on stdin ->
# "schema.table|col,col|rows|sha256" per table, restricted to the listed columns.
data_hash() {
  local spec table cols
  spec="$(cat)"
  {
    fp_prelude "${4:-}"
    while IFS='|' read -r table cols _; do
      [[ -n "$table" ]] || continue
      printf "SELECT '%s|%s|' || count(*) || '|' || encode(sha256(convert_to(coalesce(string_agg(r, E'\\\\n' ORDER BY r COLLATE \"C\"),''),'UTF8')),'hex') FROM (SELECT ROW(%s)::text AS r FROM %s) q;\n" \
        "$table" "$cols" "$cols" "$table"
    done <<<"$spec"
    echo "COMMIT;"
  } | psql_in "$1" "$2" "$3"
}

# schema_fp CONTAINER USER DATABASE [snapshot] -> one sorted line per schema object.
schema_fp() {
  { fp_prelude "${4:-}"; cat "$M19_DIR/sql/schema-fingerprint.sql"; echo "COMMIT;"; } |
    psql_in "$1" "$2" "$3" | LC_ALL=C sort
}

migration_history() {
  local exists
  exists="$(psql_in "$1" "$2" "$3" -c "SELECT to_regclass('public.\"__EFMigrationsHistory\"') IS NOT NULL")"
  [[ "$exists" == t ]] || return 0
  psql_in "$1" "$2" "$3" -c 'SELECT "MigrationId" FROM public."__EFMigrationsHistory" ORDER BY 1'
}

# secret_value DIR VARIABLE FILE: the file in DIR when one is there, otherwise the
# variable of the calling shell. Line endings are stripped.
secret_value() {
  if [[ -n "$1" && -f "$1/$3" ]]; then tr -d '\r\n' < "$1/$3"; else printf '%s' "${!2:-}"; fi
}

manifest_value() { sed -n "s/^$2=//p" "$1/manifest.txt"; }

# Waits for the final server (TCP), not the temporary socket-only init server.
wait_ready() {
  local i
  for i in $(seq 1 120); do
    docker exec "$1" pg_isready -h 127.0.0.1 -U "$2" -d "$3" >/dev/null 2>&1 && return 0
    sleep 1
  done
  die "database in $1 did not become ready"
}
