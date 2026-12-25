#!/usr/bin/env bash
# M19 recovery and migration rehearsal on disposable containers. Creates only
# resources named ho-m19-* and removes exactly those on exit.
#
#   HARBOROPS_VERIFICATION_ROOT=E:\... [M19_BULK_ROWS=400000] rehearse.sh
set -uo pipefail
source "$(dirname "$0")/lib.sh"
REPO="$(cd "$M19_DIR/../.." && pwd)"
root_input="${HARBOROPS_VERIFICATION_ROOT:-}"
[[ -n "$root_input" ]] || die "HARBOROPS_VERIFICATION_ROOT is required"
command -v cygpath >/dev/null || die "Windows Git Bash required"
case "$(cygpath -m "$root_input")" in [Ee]:/*) ;; *) die "verification root must be on E:" ;; esac
ROOT="$(cygpath -u "$root_input")"
cd "$REPO"
[[ -z "$(git status --porcelain)" || "${M19_ALLOW_DIRTY:-0}" == 1 ]] || die "clean checkout required"
SHA="$(git rev-parse HEAD)"
export HARBOROPS_SOURCE_SHA="$SHA"
RUN="$ROOT/run-$(date -u +%Y%m%dT%H%M%SZ)-${SHA:0:8}"
mkdir -p "$RUN/logs" "$RUN/backups" "$RUN/stepper" "$ROOT/cache/tmp" "$ROOT/cache/nuget"
export TMPDIR="$ROOT/cache/tmp"
export TMP="$(cygpath -w "$TMPDIR")" TEMP="$(cygpath -w "$TMPDIR")"
BULK_ROWS="${M19_BULK_ROWS:-400000}"
NET=ho-m19-net SRC=ho-m19-src PG_IMAGE=ho-m19-postgres:16.15 API_IMAGE="ho-m19-api:${SHA:0:8}"
TARGETS=(ho-m19-r1 ho-m19-bulk ho-m19-neg ho-m19-unowned)
SEEDS="$M19_DIR/seed"
FAILURES=0 WRITER=""
SECRET_FILES="$ROOT/cache/tmp/secrets-$$" SAMPLE="$ROOT/cache/tmp/inspect-$$.json"
secret() { openssl rand -hex 18; }
key_hex() { printf '%s' "$1" | base64 -d | od -An -tx1 | tr -d ' \n'; }
export RESTORE_DB_PASSWORD="$(secret)"
export HARBOROPS_API_DB_PASSWORD="$(secret)" HARBOROPS_WORKER_DB_PASSWORD="$(secret)"
export HARBOROPS_PROJECTOR_DB_PASSWORD="$(secret)"
export HARBOROPS_M10_CORRECTION_PROOF_KEY="$(openssl rand -base64 32)"
export HARBOROPS_M12_EXPORT_PROOF_KEY="$(openssl rand -base64 32)"

# Refuse to adopt anything that already exists.
for name in "$SRC" "${TARGETS[@]}" ho-m19-migrator-int ho-m19-api-smoke; do
  ! docker container inspect "$name" >/dev/null 2>&1 || die "existing container $name, refusing takeover"
  ! docker volume inspect "$name-data" >/dev/null 2>&1 || die "existing volume $name-data, refusing takeover"
  ! docker volume inspect "$name-secret" >/dev/null 2>&1 || die "existing volume $name-secret, refusing takeover"
done
! docker network inspect "$NET" >/dev/null 2>&1 || die "existing network $NET"

cleanup() {
  [[ -z "$WRITER" ]] || kill "$WRITER" 2>/dev/null
  local name
  for name in ho-m19-api-smoke ho-m19-migrator-int "$SRC" "${TARGETS[@]}"; do
    docker rm -f "$name" >/dev/null 2>&1
    docker volume rm "$name-data" "$name-secret" >/dev/null 2>&1
  done
  # Secret files and the inspection sample never stay with the evidence.
  rm -f "$SECRET_FILES"/* "$SAMPLE"
  rmdir "$SECRET_FILES" 2>/dev/null
  docker network rm "$NET" >/dev/null 2>&1
}
trap cleanup EXIT

printf '%s\n' "$SHA" > "$RUN/source-sha.txt"
git status --porcelain > "$RUN/worktree-status.txt"
date -u +%Y-%m-%dT%H:%M:%SZ > "$RUN/started-utc.txt"
printf 'id\tresult\tseconds\tdescription\n' > "$RUN/results.tsv"

check() { # id description function [args]
  local id="$1" text="$2" began rc; shift 2
  (($# > 0)) || die "check $id has no command to run"
  began=$(date +%s)
  ( set -e; "$@" ) > "$RUN/logs/$id.log" 2>&1
  rc=$?
  local result=PASS
  ((rc == 0)) || { result=FAIL; FAILURES=$((FAILURES + 1)); }
  printf '%s\t%s\t%s\t%s\n' "$id" "$result" "$(($(date +%s) - began))" "$text" | tee -a "$RUN/results.tsv"
  ((rc == 0)) || tail -n 15 "$RUN/logs/$id.log" | cut -c1-300
  return $rc
}
# check must never run on the left of || or inside an if condition: bash would
# then ignore errexit inside the checked function and hide mid-function failures.
require() {
  check "$@"
  local rc=$?
  if ((rc != 0)); then echo "required stage failed: $1" >&2; finish; exit 1; fi
}
expect_fail() { # expected-text command...
  local needle="$1" out; shift
  if out="$("$@" 2>&1)"; then echo "command unexpectedly succeeded: $out"; return 1; fi
  echo "$out"
  grep -qF -- "$needle" <<<"$out" || { echo "failed for a different reason; wanted: $needle"; return 1; }
}
finish() {
  date -u +%Y-%m-%dT%H:%M:%SZ > "$RUN/finished-utc.txt"
  printf 'checks=%s\nfailed=%s\n' "$(($(wc -l < "$RUN/results.tsv") - 1))" "$FAILURES" > "$RUN/summary.txt"
  cat "$RUN/summary.txt"
  echo "evidence: $(cygpath -m "$RUN")"
}

# Standard input is detached so that a call inside a read loop cannot consume it.
q() { psql_in "$SRC" harborops "$1" -c "$2" < /dev/null; }          # database sql
createdb() { q postgres "CREATE DATABASE $1 TEMPLATE ${2:-template1}" ; }
step() { # database target-migration
  STEPPER_DB="Host=$SRC;Database=$1;Username=harborops;Password=$RESTORE_DB_PASSWORD" \
    docker run --rm --network "$NET" -e STEPPER_DB -v "$(cygpath -w "$RUN/stepper"):/stepper:ro" \
    --entrypoint dotnet "$API_IMAGE" /stepper/MigrationStepper.dll to "$2"
}
migrator_env() { # database, runs "docker run <args> IMAGE --migrate" with secrets from env
  local database="$1"; shift
  ConnectionStrings__HarborOps="Host=$SRC;Port=5432;Database=$database;Username=harborops;Password=$RESTORE_DB_PASSWORD" \
  AuditRoles__ApiPassword="$HARBOROPS_API_DB_PASSWORD" AuditRoles__WorkerPassword="$HARBOROPS_WORKER_DB_PASSWORD" \
  M10CorrectionProof__Key="$HARBOROPS_M10_CORRECTION_PROOF_KEY" M12ExportProof__Key="$HARBOROPS_M12_EXPORT_PROOF_KEY" \
    docker run "$@" --network "$NET" --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true \
      -e ConnectionStrings__HarborOps -e AuditRoles__ApiPassword -e AuditRoles__WorkerPassword \
      -e M10CorrectionProof__Key -e M12ExportProof__Key -e Identity__KeyRingPath=/tmp/keys \
      -e Identity__AllowInsecureLoopbackHttp=true "$API_IMAGE" --migrate
}
migrate() { migrator_env "$1" --rm; }
history() { migration_history "$SRC" harborops "$1"; }
spec_hash() { data_spec "$SRC" harborops "$1" | grep -v '__EFMigrationsHistory' | data_hash "$SRC" harborops "$1"; }
full_hash() { data_spec "$SRC" harborops "$1" | data_hash "$SRC" harborops "$1"; }
preserved() { # database file-with-earlier-hashes
  local now
  now="$(data_hash "$SRC" harborops "$1" < "$2")"
  diff <(cat "$2") <(printf '%s\n' "$now")
}
integrity() { psql_in "$SRC" harborops "$1" < "$M19_DIR/sql/integrity.sql"; }
schema_is_fresh() { diff "$RUN/schema-fresh.txt" <(schema_fp "$SRC" harborops "$1"); }

# ---------------------------------------------------------------- build
build_artifacts() {
  docker build -f docker/postgres/Dockerfile --build-arg SOURCE_REVISION="$SHA" -t "$PG_IMAGE" .
  docker build -f src/HarborOps.Api/Dockerfile --build-arg SOURCE_REVISION="$SHA" -t "$API_IMAGE" .
  docker run --rm --name ho-m19-build --memory 4g \
    -v "$(cygpath -w "$REPO"):/repo:ro" -v "$(cygpath -w "$RUN/stepper"):/out" \
    -v "$(cygpath -w "$ROOT/cache/nuget"):/root/.nuget/packages" mcr.microsoft.com/dotnet/sdk:10.0 bash -ec '
      mkdir -p /tmp/b/scripts/m19 && cp /repo/Directory.Build.props /repo/global.json /tmp/b/
      cp -r /repo/src /tmp/b/ && cp -r /repo/scripts/m19/MigrationStepper /tmp/b/scripts/m19/
      find /tmp/b -type d \( -name bin -o -name obj \) -prune -exec rm -rf -- {} +
      dotnet publish /tmp/b/scripts/m19/MigrationStepper/MigrationStepper.csproj -c Release -o /out'
  docker image inspect -f '{{.RepoTags}} {{.Id}}' "$PG_IMAGE" "$API_IMAGE" > "$RUN/images.txt"
  docker run --rm -v "$(cygpath -w "$RUN/stepper"):/stepper:ro" --entrypoint dotnet "$API_IMAGE" \
    /stepper/MigrationStepper.dll list | tr -d '\r' > "$RUN/migrations.txt"
  [[ -s "$RUN/migrations.txt" ]]
}
start_source() {
  docker network create "$NET"
  docker volume create "$SRC-data"
  POSTGRES_PASSWORD="$RESTORE_DB_PASSWORD" docker run -d --name "$SRC" --network "$NET" --user 70:70 \
    --cap-drop ALL --security-opt no-new-privileges:true --ulimit core=0 -e POSTGRES_PASSWORD \
    -e POSTGRES_USER=harborops -e POSTGRES_DB=harborops -v "$SRC-data:/var/lib/postgresql/data" "$PG_IMAGE"
  wait_ready "$SRC" harborops harborops
}
canary() { false; true; }
( set -e; canary )
(($? != 0)) || die "harness cannot detect a failing step"
require B01 "build database, API/migrator and stepper from the source revision" build_artifacts
require B02 "start disposable source database" start_source
mapfile -t IDS < "$RUN/migrations.txt"
N=${#IDS[@]}
echo "migrations: $N, head ${IDS[N-1]}"

# Every compiled migration needs its own data seed, so that a migration added on
# another branch cannot reach a pass without populated coverage.
seed_files_cover() { # migrations-file seed-directory
  local id file gaps=0
  while IFS= read -r id; do
    file="$2/$id.sql"
    if [[ ! -f "$file" ]] || ! grep -qiE '^[[:space:]]*(INSERT|UPDATE|DELETE|SELECT)' "$file"; then
      echo "migration without seed data: $id"; gaps=1
    fi
  done < "$1"
  for file in "$2"/*.sql; do
    id="$(basename "$file" .sql)"
    grep -qx -- "$id" "$1" || { echo "seed for an unknown migration: $id"; gaps=1; }
  done
  ((gaps == 0))
}
require C01 "every compiled migration has a data seed and every seed has a migration" \
  seed_files_cover "$RUN/migrations.txt" "$SEEDS"
position_of() { grep -n -- "_$1\$" "$RUN/migrations.txt" | cut -d: -f1; }
M18_AT="$(position_of M18IncidentLifecycle)" M14_AT="$(position_of M14PortCoordinates)"
[[ -n "$M18_AT" && -n "$M14_AT" ]] || die "M18 and M14 migrations are expected in this source"

# ---------------------------------------------------------------- fresh and idempotent
fresh_init() {
  createdb fresh
  migrate fresh
  diff "$RUN/migrations.txt" <(history fresh)
  [[ "$(q fresh 'SELECT count(*) FROM bootstrap_records')" == 1 ]]
  docker run --rm -v "$(cygpath -w "$RUN/stepper"):/stepper:ro" --entrypoint dotnet "$API_IMAGE" \
    /stepper/MigrationStepper.dll model-check
  integrity fresh
  schema_fp "$SRC" harborops fresh > "$RUN/schema-fresh.txt"
}
idempotent() {
  local before_schema before_data
  before_data="$(full_hash fresh)"
  migrate fresh
  migrate fresh
  diff <(printf '%s\n' "$before_data") <(full_hash fresh)
  schema_is_fresh fresh
  diff "$RUN/migrations.txt" <(history fresh)
  [[ "$(q fresh 'SELECT count(*) FROM m10_correction_proof_keys')" == 1 ]]
  [[ "$(q fresh 'SELECT count(*) FROM m12_export_proof_keys')" == 1 ]]
}
require F01 "fresh initialization through the product migrator" fresh_init
check F02 "migrator re-run twice changes no schema, grants or data" idempotent
check F03 "fresh installation privileges equal the declared role matrix" \
  bash "$M19_DIR/db-verify-roles.sh" --target "$SRC" --database fresh

# ---------------------------------------------------------------- stepwise population
# Lists tables and columns that a migration added and its seed left without data.
stage_gaps() { # database column-list-before-the-migration
  local table list old column gaps=0
  while IFS='|' read -r table list; do
    [[ -n "$table" && "$table" != *'"__EFMigrationsHistory"' ]] || continue
    old="$(awk -F'|' -v t="$table" '$1 == t {print $2}' "$2")"
    if [[ -z "$old" ]]; then
      [[ "$(q "$1" "SELECT count(*) > 0 FROM $table")" == t ]] ||
        { echo "new table without seed data: $table"; gaps=1; }
      continue
    fi
    for column in ${list//,/ }; do
      [[ ",$old," == *",$column,"* ]] && continue
      [[ "$(q "$1" "SELECT count($column) > 0 FROM $table")" == t ]] ||
        { echo "new column without seed data: $table.$column"; gaps=1; }
    done
  done < <(data_spec "$SRC" harborops "$1")
  ((gaps == 0))
}
apply_stage() { # database migration-id seed-directory
  local before spec="$RUN/stage-$1.spec"
  data_spec "$SRC" harborops "$1" > "$spec"
  step "$1" "$2"
  before="$(spec_hash "$1")"
  psql_in "$SRC" harborops "$1" < "$3/$2.sql" > /dev/null
  if [[ "$before" == "$(spec_hash "$1")" ]]; then echo "seed changed no data: $2"; return 1; fi
  stage_gaps "$1" "$spec"
}
populate() {
  local i
  for ((i = 0; i < N; i++)); do
    apply_stage harborops "${IDS[i]}" "$SEEDS"
    createdb "tpl_$((i + 1))" harborops
  done
  diff "$RUN/migrations.txt" <(history harborops)
}
coverage() {
  local empty
  empty="$(spec_hash harborops | awk -F'|' '$3 == 0 {print $1}')"
  echo "unpopulated tables: ${empty:-none}"
  [[ -z "$empty" || "${M19_ALLOW_UNSEEDED:-0}" == 1 ]]
}
require U01 "step through every migration with data added at each historical point" populate
check U02 "every application table is populated at head" coverage

upgrade_from() { # index
  local i="$1" db="up_$1"
  createdb "$db" "tpl_$i"
  history "$db" > "$RUN/upgrade-$i.history-before"
  diff <(head -n "$i" "$RUN/migrations.txt") "$RUN/upgrade-$i.history-before"
  spec_hash "$db" > "$RUN/upgrade-$i.before.tsv"
  migrate "$db"
  diff "$RUN/migrations.txt" <(history "$db")
  preserved "$db" "$RUN/upgrade-$i.before.tsv"
  schema_is_fresh "$db"
  integrity "$db"
  # Ports that existed before the coordinate migration stay unknown; nothing is derived.
  if ((i < M14_AT)); then
    [[ "$(q "$db" 'SELECT count(*) FROM ports WHERE latitude IS NOT NULL OR longitude IS NOT NULL')" == 0 ]]
  fi
  awk -F'|' -v p="$i" '{t++; r+=$3} END {printf "point=%s tables=%d rows=%d\n", p, t, r}' "$RUN/upgrade-$i.before.tsv"
  q postgres "DROP DATABASE $db"
}
for ((i = 1; i <= N; i++)); do
  check "U$(printf '%02d' "$((i + 2))")" "upgrade from ${IDS[i-1]}: history, rows, hashes, schema equals fresh" upgrade_from "$i"
done

rollback_survey() {
  local i target out
  printf 'migration\tdown_on_populated_copy\n' > "$RUN/rollback-risk.tsv"
  for ((i = N; i >= 1; i--)); do
    target=0; ((i == 1)) || target="${IDS[i-2]}"
    createdb "down_$i" "tpl_$i"
    if out="$(step "down_$i" "$target" 2>&1)"; then
      printf '%s\treverts (discards anything stored only by it)\n' "${IDS[i-1]}" >> "$RUN/rollback-risk.tsv"
    else
      printf '%s\trefused: %s\n' "${IDS[i-1]}" \
        "$(grep -m1 -oE '(MessageText: |ERROR: |[0-9A-Z]{5}: ).*' <<<"$out" | tr -d '\r' | cut -c1-160)" >> "$RUN/rollback-risk.tsv"
    fi
    q postgres "DROP DATABASE down_$i"
  done
  cat "$RUN/rollback-risk.tsv"
  [[ "$(wc -l < "$RUN/rollback-risk.tsv")" == "$((N + 1))" ]]
}
check D01 "record down-migration behaviour per migration on populated copies (survey)" rollback_survey

# ---------------------------------------------------------------- interrupted migration
# Holds an exclusive lock so a later migration blocks at a known place.
interrupt() { # database mode start-point locked-table expected-blocked-statement
  local db="$1" mode="$2" point="$3" i applied holder blocked
  createdb "$db" "tpl_$point"
  spec_hash "$db" > "$RUN/$db.before.tsv"
  docker exec -d "$SRC" psql -X -U harborops -d "$db" \
    -c "BEGIN; LOCK TABLE $4 IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(600);"
  for i in $(seq 1 60); do
    holder="$(q postgres "SELECT pid FROM pg_stat_activity WHERE datname='$db' AND wait_event='PgSleep'")"
    [[ -n "$holder" ]] && break; sleep 0.5
  done
  [[ -n "$holder" ]]
  migrator_env "$db" -d --name ho-m19-migrator-int > /dev/null
  for i in $(seq 1 240); do
    [[ "$(q postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='$db' AND wait_event_type='Lock'")" != 0 ]] && break
    sleep 0.5
  done
  blocked="$(q postgres "SELECT regexp_replace(query,'\s+',' ','g') FROM pg_stat_activity WHERE datname='$db' AND wait_event_type='Lock'")"
  echo "blocked statement: ${blocked:0:240}"
  grep -q -- "$5" <<<"$blocked"
  if [[ "$mode" == migrator ]]; then
    docker kill ho-m19-migrator-int
    q postgres "SELECT pg_terminate_backend($holder)"
  else
    docker kill "$SRC"
    docker kill ho-m19-migrator-int || true
    docker start "$SRC"
    wait_ready "$SRC" harborops harborops
  fi
  docker rm -f ho-m19-migrator-int
  for i in $(seq 1 120); do
    [[ "$(q postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='$db'")" == 0 ]] && break; sleep 0.5
  done
  applied="$(history "$db" | wc -l | tr -d ' ')"
  echo "migrations recorded after interruption: $applied of $N (started at $point)"
  ((applied >= point && applied < N))
  diff <(head -n "$applied" "$RUN/migrations.txt") <(history "$db")
  preserved "$db" "$RUN/$db.before.tsv"
  integrity "$db"
  # The partial schema must be exactly the schema of that history point.
  createdb "${db}_ref" "tpl_$applied"
  diff <(schema_fp "$SRC" harborops "${db}_ref" | grep -E '^(relation|column|constraint|index|trigger|policy)\|' | sed 's/|acl=[^|]*$//') \
       <(schema_fp "$SRC" harborops "$db" | grep -E '^(relation|column|constraint|index|trigger|policy)\|' | sed 's/|acl=[^|]*$//')
  migrate "$db"
  diff "$RUN/migrations.txt" <(history "$db")
  preserved "$db" "$RUN/$db.before.tsv"
  schema_is_fresh "$db"
  integrity "$db"
}
check I01 "migrator killed mid-upgrade: consistent history, rerun completes with data intact" \
  interrupt int_migrator migrator 11 audit_entries uq_m12_export_prepared_correlation
check I02 "database killed mid-upgrade: crash recovery, rerun completes with data intact" \
  interrupt int_database database 11 audit_entries uq_m12_export_prepared_correlation
check I03 "migrator killed during the coordinate migration after the incident migration" \
  interrupt int_head migrator "$((M18_AT - 1))" ports "ADD COLUMN latitude"

# ---------------------------------------------------------------- source preparation and backup
prepare_source() {
  migrate harborops
  psql_in "$SRC" harborops harborops < "$REPO/scripts/configure-m10-projector-db.sql" > /dev/null
  printf '%s\n' '\getenv p PROJECTOR_PASSWORD' "ALTER ROLE harborops_projector PASSWORD :'p';" |
    PROJECTOR_PASSWORD="$HARBOROPS_PROJECTOR_DB_PASSWORD" docker exec -i -e PROJECTOR_PASSWORD "$SRC" \
      psql -X -q -v ON_ERROR_STOP=1 -U harborops -d harborops
  integrity harborops
  bash "$M19_DIR/db-verify-roles.sh" --target "$SRC"
}
require R01 "provision the populated source and verify its role boundaries" prepare_source

writer_sql="INSERT INTO audit_entries SELECT (jsonb_populate_record(a, jsonb_build_object('id',gen_random_uuid(),'correlation_id','m19-live','event_type','m19.live_write'))).* FROM audit_entries a WHERE event_type<>'shipment.export_prepared' LIMIT 1"
( while :; do q harborops "$writer_sql" >/dev/null 2>&1 || break; done ) &
WRITER=$!
backup_live() {
  sleep 2
  local before during
  before="$(q harborops "SELECT count(*) FROM audit_entries WHERE correlation_id='m19-live'")"
  bash "$M19_DIR/db-backup.sh" --container "$SRC" --out "$RUN/backups/small" | tail -n 1 > "$RUN/backup-small.path"
  sleep 2
  during="$(q harborops "SELECT count(*) FROM audit_entries WHERE correlation_id='m19-live'")"
  echo "live writes before=$before after=$during"
  ((before > 0 && during > before))
}
require K01 "backup under concurrent writes completes with checksums and manifest" backup_live
kill "$WRITER" 2>/dev/null; wait "$WRITER" 2>/dev/null; WRITER=""
BACKUP="$(cat "$RUN/backup-small.path")"
SUMS="$(sha256sum "$BACKUP/SHA256SUMS" | cut -d' ' -f1)"
echo "$SUMS" > "$RUN/backup-small.sums-sha256"

restore() { # backup target extra...
  local backup="$1" target="$2"; shift 2
  bash "$M19_DIR/db-restore.sh" --backup "$backup" --target "$target" --network "$NET" "$@"
}
# Records the configuration of every container the restore starts, while it runs.
sample_containers() {
  set +e # a container may exit between listing and inspection
  local id
  while :; do
    for id in $(docker ps -q --filter "network=$NET"); do
      [[ "$(docker inspect -f '{{.Name}}' "$id" 2>/dev/null)" == "/$SRC" ]] || docker inspect "$id" 2>/dev/null
    done
    sleep 0.2
  done
}
restore_from_files() { # backup target extra...; secrets come from files only
  mkdir -p "$SECRET_FILES"
  printf '%s\n' "$RESTORE_DB_PASSWORD" > "$SECRET_FILES/db_password"
  printf '%s\n' "$HARBOROPS_API_DB_PASSWORD" > "$SECRET_FILES/api_db_password"
  printf '%s\n' "$HARBOROPS_WORKER_DB_PASSWORD" > "$SECRET_FILES/worker_db_password"
  printf '%s\n' "$HARBOROPS_M10_CORRECTION_PROOF_KEY" > "$SECRET_FILES/m10_proof_key"
  printf '%s\n' "$HARBOROPS_M12_EXPORT_PROOF_KEY" > "$SECRET_FILES/m12_proof_key"
  printf '%s\n' "$HARBOROPS_PROJECTOR_DB_PASSWORD" > "$SECRET_FILES/projector_db_password"
  local backup="$1" target="$2"; shift 2
  env -u RESTORE_DB_PASSWORD -u HARBOROPS_API_DB_PASSWORD -u HARBOROPS_WORKER_DB_PASSWORD \
    -u HARBOROPS_M10_CORRECTION_PROOF_KEY -u HARBOROPS_M12_EXPORT_PROOF_KEY -u HARBOROPS_PROJECTOR_DB_PASSWORD \
    bash "$M19_DIR/db-restore.sh" --backup "$backup" --target "$target" --network "$NET" \
    --secrets-dir "$SECRET_FILES" "$@"
}
restore_small() {
  sample_containers > "$SAMPLE" &
  local sampler=$!
  trap "kill $sampler 2>/dev/null || true" EXIT
  restore "$BACKUP" ho-m19-r1 --create --image "$PG_IMAGE" --expect-sums-sha256 "$SUMS" --migrator-image "$API_IMAGE" |
    tee "$RUN/restore-small.txt"
  kill "$sampler"
  wait "$sampler" 2>/dev/null || true
}
require X01 "restore into a new isolated target; history, counts, hashes, schema and grants match" restore_small
no_secret_in_configuration() {
  local value
  # The sample must really contain the migrator and the created target.
  grep -q -- '--migrate' "$SAMPLE"
  grep -q 'POSTGRES_PASSWORD_FILE' "$SAMPLE"
  for value in "$RESTORE_DB_PASSWORD" "$HARBOROPS_API_DB_PASSWORD" "$HARBOROPS_WORKER_DB_PASSWORD" \
    "$HARBOROPS_PROJECTOR_DB_PASSWORD" "$HARBOROPS_M10_CORRECTION_PROOF_KEY" "$HARBOROPS_M12_EXPORT_PROOF_KEY"; do
    [[ ${#value} -ge 24 ]]
    if grep -qF -- "$value" "$SAMPLE"; then echo "a secret is visible in container configuration"; return 1; fi
    if docker logs ho-m19-r1 2>&1 | grep -qF -- "$value"; then echo "a secret is in the target log"; return 1; fi
  done
}
check S02 "no secret appears in the configuration of any container a restore starts, or in its log" \
  no_secret_in_configuration
t() { psql_in ho-m19-r1 harborops harborops -c "$1"; }
check X02 "runtime roles and privilege boundaries verified on the restored target" \
  bash "$M19_DIR/db-verify-roles.sh" --target ho-m19-r1
verifier_keys() {
  [[ "$(t 'SELECT count(*) FROM m10_correction_proof_keys')" == 1 ]]
  [[ "$(t 'SELECT count(*) FROM m12_export_proof_keys')" == 1 ]]
  local table expected tables
  tables="$(t "SELECT relname FROM pg_class WHERE relkind='r' AND relname LIKE '%\\_proof\\_keys' ORDER BY relname")"
  # A further key table needs its own configured source before it can pass here.
  [[ "$tables" == $'m10_correction_proof_keys\nm12_export_proof_keys' ]]
  for table in $tables; do
    expected="$(key_hex "$HARBOROPS_M10_CORRECTION_PROOF_KEY")"
    [[ "$table" == m10_* ]] || expected="$(key_hex "$HARBOROPS_M12_EXPORT_PROOF_KEY")"
    [[ ${#expected} == 64 ]]
    [[ "$(t "SELECT encode(secret,'hex') FROM $table")" == "$expected" ]]
  done
}
check X03 "verifier keys are re-provisioned from configuration, not from the backup" verifier_keys
immutability() {
  local table out code
  local tables="audit_entries tracking_inbox_receipts tracking_accepted_events tracking_receipt_conflicts
    tracking_work_attempt_events tracking_processing_effects shipment_status_changes
    shipment_tracking_timeline_entries shipment_tracking_corrections shipment_tracking_operation_replays
    m10_correction_proof_nonces shipment_exception_history shipment_exception_replays
    it_incident_events it_incident_notes it_incident_action_events it_incident_evidence"
  # The list must match the catalog, so a new append-only table has to be added here.
  diff <(printf '%s\n' $tables | LC_ALL=C sort) <(t "SELECT DISTINCT c.relname FROM pg_trigger g
    JOIN pg_class c ON c.oid=g.tgrelid JOIN pg_proc p ON p.oid=g.tgfoid
    WHERE NOT g.tgisinternal AND (g.tgtype & 24) <> 0 AND p.proname IN ('m8_guard_append_only',
      'm16_audit_guard','m10_append_only','m18_history_immutable','harborops_shipment_history_guard')" | LC_ALL=C sort)
  for table in $tables; do
    [[ "$(t "SELECT count(*) > 0 FROM $table")" == t ]]
    code=23514; [[ "$table" != it_incident_* ]] || code=P0001
    for statement in "UPDATE $table SET organization_id=organization_id WHERE ctid=(SELECT ctid FROM $table LIMIT 1)" \
                     "DELETE FROM $table WHERE ctid=(SELECT ctid FROM $table LIMIT 1)"; do
      out="$(docker exec -i ho-m19-r1 psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U harborops -d harborops \
        -c "BEGIN; $statement; ROLLBACK" 2>&1)" && { echo "mutable: $statement"; return 1; }
      grep -q "$code" <<<"$out" || { echo "unexpected: $statement :: $out"; return 1; }
    done
    echo "immutable: $table"
  done
}
check X04 "immutable event, history and audit tables still reject update and delete" immutability
tx_expect() { # sqlstate sql
  local out
  out="$(docker exec -i ho-m19-r1 psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U harborops -d harborops \
    -c "BEGIN; $2; ROLLBACK" 2>&1)" && { echo "accepted: $2"; return 1; }
  grep -q "$1" <<<"$out" || { echo "unexpected: $out"; return 1; }
}
replay_safety() {
  tx_expect 23505 "INSERT INTO tracking_inbox_receipts SELECT (jsonb_populate_record(r, jsonb_build_object('id',gen_random_uuid()))).* FROM tracking_inbox_receipts r LIMIT 1"
  tx_expect 23505 "INSERT INTO tracking_processing_effects SELECT * FROM tracking_processing_effects LIMIT 1"
  tx_expect 23514 "UPDATE tracking_inbox_work_items SET state='Pending', attempt_count=0 WHERE state='Processed'"
  # A lease that was held at backup time can be reclaimed exactly once afterwards.
  [[ "$(t "BEGIN; UPDATE tracking_inbox_work_items SET lease_token=gen_random_uuid(), lease_epoch=lease_epoch+1, attempt_count=attempt_count+1, lease_expires_at_utc=clock_timestamp()+interval '1 minute', updated_at_utc=clock_timestamp() WHERE state='Leased' AND lease_expires_at_utc<=clock_timestamp() RETURNING 'reclaimed'; ROLLBACK")" == reclaimed ]]
}
check X05 "replayed delivery and reprocessing stay rejected; expired lease is recoverable" replay_safety
representative() {
  t "SELECT s.reference_code||'/'||p.observed_state||'/'||p.event_count FROM shipment_tracking_projections p JOIN shipments s ON s.id=p.shipment_id AND s.organization_id=p.organization_id" | grep -x 'SHIP-001/EquipmentIn/4'
  t "SELECT string_agg(state||'='||n, ',' ORDER BY state) FROM (SELECT state,count(*) n FROM tracking_inbox_work_items GROUP BY state) s" | grep -x 'DeadLetter=1,Leased=1,Pending=3,Processed=4,RetryWaiting=1'
  t "SELECT from_status||'>'||to_status FROM shipment_status_changes WHERE shipment_id='00000000-0000-4000-8000-000000000071' ORDER BY version DESC LIMIT 1" | grep -x 'Booked>InTransit'
  [[ "$(t 'SELECT count(*) FROM audit_entries')" -gt 10 ]]
  t "SELECT string_agg(state||'/'||peak_severity, ',' ORDER BY id) FROM it_incidents" |
    grep -x 'Closed/SEV-2,Investigating/SEV-3,New/SEV-4'
}
check X06 "representative projection, inbox, history and audit queries return the seeded facts" representative
ORG_A=00000000-0000-4000-8000-000000000041
as_api() { # SQL on stdin, on the restored target over TCP with the restricted login
  PGPASSWORD="$HARBOROPS_API_DB_PASSWORD" docker exec -i -e PGPASSWORD ho-m19-r1 \
    psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -h ho-m19-r1 -U harborops_api -d harborops 2>&1
}
# Signed read scope of the seeded live session, built as the application builds it.
signed_scope() { # organization key-hex
  local actor=00000000-0000-4000-8000-000000000011 session=00000000-0000-4000-8000-000000000023
  local expires message signature
  expires=$(($(t 'SELECT floor(extract(epoch FROM clock_timestamp()))::bigint') + 40))
  message="m11-read-v1|${1//-/}|${actor//-/}|${session//-/}|$expires"
  signature="$(printf '%s' "$message" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$2" | awk '{print $NF}')"
  echo "SELECT set_config('harborops.m11_read_scope','$1|$actor|$session|$expires|$signature',true);"
}
scoped() { # key-hex statement
  local scope; scope="$(signed_scope "$ORG_A" "$1")"
  printf '%s\n' 'BEGIN;' "$scope" "$2;" 'ROLLBACK;' | as_api
}
scoped_expect() { # wanted-text statement
  local out
  out="$(scoped "$(key_hex "$HARBOROPS_M10_CORRECTION_PROOF_KEY")" "$2" || true)"
  grep -q -- "$1" <<<"$out" || { echo "wanted $1 from: $2 :: $out"; return 1; }
}
incident_scope() {
  local key inc=00000000-0000-4000-8000-000000001802 count
  key="$(key_hex "$HARBOROPS_M10_CORRECTION_PROOF_KEY")"
  count="SELECT 'visible=' || count(*) || ' foreign=' || count(*) FILTER (WHERE organization_id <> '$ORG_A') FROM it_incidents"
  [[ "$(echo 'SELECT count(*) FROM it_incidents' | as_api)" == 0 ]]
  scoped "$key" "$count" | grep -x 'visible=2 foreign=0'
  scoped "$(printf '%064d' 0)" "$count" | grep -x 'visible=0 foreign=0'
  scoped_expect '^notes=1$' "SELECT 'notes=' || count(*) FROM it_incident_notes"
  scoped_expect '^events=7$' "SELECT 'events=' || count(*) FROM it_incident_events"
  scoped_expect '^moved=Mitigated$' "UPDATE it_incidents SET state='Mitigated', version=version+1, updated_at_utc=clock_timestamp() WHERE id='$inc' RETURNING 'moved=' || state"
  scoped_expect 23514 "UPDATE it_incidents SET state='Closed', version=version+1 WHERE id='$inc'"
  scoped_expect 'permission denied' "UPDATE it_incidents SET title='changed' WHERE id='$inc'"
  scoped_expect '^noted$' "INSERT INTO it_incident_notes (organization_id,incident_id,body,actor_user_id) VALUES ('$ORG_A','$inc','probe','00000000-0000-4000-8000-000000000011') RETURNING 'noted'"
  scoped_expect 'row-level security' "INSERT INTO it_incident_notes (organization_id,incident_id,body,actor_user_id) VALUES ('00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000001803','probe','00000000-0000-4000-8000-000000000011')"
}
check X10 "restored incident row security accepts only a scope signed with the re-provisioned key" incident_scope
coordinates() {
  [[ "$(t "SELECT string_agg(reference_code || '=' || latitude || ',' || longitude, ';' ORDER BY id) FROM ports WHERE latitude IS NOT NULL")" == 'PORT-A=51.922500,4.479170;PORT-B=-90.000000,180.000000' ]]
  [[ "$(t 'SELECT count(*) FROM ports WHERE latitude IS NULL AND longitude IS NULL')" == 2 ]]
  [[ "$(t "SELECT count(*) FROM audit_entries WHERE resource_type='ports' AND metadata->'changedFields' ?& array['latitude','longitude']")" == 2 ]]
  [[ "$(t "SELECT count(*) FROM audit_entries WHERE metadata::text ~ '51[.]92|4[.]479'")" == 0 ]]
  tx_expect 23514 "UPDATE ports SET latitude=NULL WHERE latitude IS NOT NULL"
  tx_expect 23514 "UPDATE ports SET latitude=90.000001 WHERE latitude IS NOT NULL"
}
check X11 "restored port coordinates, their pair and range rule, and names-only audit" coordinates
report_members() {
  local member="INSERT INTO operational_kpi_members (organization_id,report_id,metric_code,member_key,shipment_id) VALUES ('$ORG_A'"
  local report=00000000-0000-4000-8000-0000000000f6 shipment=00000000-0000-4000-8000-000000000071
  local missing=00000000-0000-4000-8000-0000000000ef
  tx_expect 23503 "$member,'$missing','K01','$shipment','$shipment')"
  tx_expect 23503 "$member,'$report','K01','$missing','$missing')"
  [[ "$(t "BEGIN; DELETE FROM operational_kpi_reports WHERE id='$report'; SELECT 'left=' || count(*) FROM operational_kpi_members WHERE report_id='$report'; ROLLBACK")" == left=0 ]]
}
check X12 "restored report members stay tied to their report and shipment without foreign keys" report_members

api_smoke() {
  local i
  ConnectionStrings__HarborOps="Host=ho-m19-r1;Database=harborops;Username=harborops_api;Password=$HARBOROPS_API_DB_PASSWORD" \
  M10CorrectionProof__Key="$HARBOROPS_M10_CORRECTION_PROOF_KEY" \
    docker run -d --name ho-m19-api-smoke --network "$NET" --read-only --tmpfs /tmp --cap-drop ALL \
      -e ConnectionStrings__HarborOps -e M10CorrectionProof__Key -e Identity__KeyRingPath=/tmp/keys \
      -e Identity__AllowInsecureLoopbackHttp=true -e M13__EnableIdleCleanup=false "$API_IMAGE"
  for i in $(seq 1 60); do
    docker exec ho-m19-r1 wget --header "Host: localhost" -qO- http://ho-m19-api-smoke:8080/health/ready && break; sleep 1
  done
  echo
  docker exec ho-m19-r1 wget --header "Host: localhost" -qO- http://ho-m19-api-smoke:8080/health/ready | grep -q .
  docker exec ho-m19-r1 wget --header "Host: localhost" -qO- http://ho-m19-api-smoke:8080/api/v1/system/baseline | grep m0-synthetic-v1
  docker rm -f ho-m19-api-smoke
}
check X07 "API starts on the restored database with the restricted role and serves a fresh key ring" api_smoke

no_secrets() {
  local text value
  text="$(docker exec -i "$SRC" pg_restore -f - < "$BACKUP/database.dump"; cat "$BACKUP/roles.sql" "$BACKUP/manifest.txt")"
  for value in "$RESTORE_DB_PASSWORD" "$HARBOROPS_API_DB_PASSWORD" "$HARBOROPS_WORKER_DB_PASSWORD" \
    "$HARBOROPS_PROJECTOR_DB_PASSWORD" "$HARBOROPS_M10_CORRECTION_PROOF_KEY" "$HARBOROPS_M12_EXPORT_PROOF_KEY" \
    "$(key_hex "$HARBOROPS_M10_CORRECTION_PROOF_KEY")" "$(key_hex "$HARBOROPS_M12_EXPORT_PROOF_KEY")" \
    'SCRAM-SHA-256'; do
    [[ ${#value} -ge 13 ]] || { echo "empty search value"; return 1; }
    ! grep -qF -- "$value" <<<"$text" || { echo "a secret value is present in the backup"; return 1; }
    ! grep -rqF -- "$value" "$RUN/logs" "$RUN/results.tsv" || { echo "a secret value is present in the logs"; return 1; }
  done
}
check S01 "backup artifacts and logs contain no database password or verifier key" no_secrets

# ---------------------------------------------------------------- safeguards and negative controls
damaged() { # name -> writable copy of the small backup
  local copy="$RUN/negative/$1"
  mkdir -p "$copy"; cp "$BACKUP"/* "$copy/"; chmod u+w "$copy"/*
  echo "$copy"
}
reseal() { (cd "$1" && sha256sum database.dump roles.sql database.txt data.tsv schema.txt migrations.txt manifest.txt > SHA256SUMS); }
no_target() {
  if docker container inspect ho-m19-neg >/dev/null 2>&1; then return 1; fi
  if docker volume inspect ho-m19-neg-data >/dev/null 2>&1; then return 1; fi
  if docker volume inspect ho-m19-neg-secret >/dev/null 2>&1; then return 1; fi
}
drop_neg() { docker rm -f ho-m19-neg >/dev/null; docker volume rm ho-m19-neg-data ho-m19-neg-secret >/dev/null; }
corrupt() {
  local c; c="$(damaged corrupt)"
  printf 'XXXXXXXX' | dd of="$c/database.dump" bs=1 seek=$(($(stat -c %s "$c/database.dump") / 2)) conv=notrunc
  expect_fail "checksum verification failed" restore "$c" ho-m19-neg --create --image "$PG_IMAGE"
  no_target
}
truncated() {
  local c; c="$(damaged truncated)"
  truncate -s $(($(stat -c %s "$c/database.dump") / 2)) "$c/database.dump"; reseal "$c"
  expect_fail "rolled back" restore "$c" ho-m19-neg --create --image "$PG_IMAGE"
  [[ "$(psql_in ho-m19-neg harborops harborops < "$M19_DIR/sql/empty-check.sql")" == 0 ]]
  drop_neg
}
resealed() {
  local c; c="$(damaged resealed)"
  sed -i 's/^source_revision=.*/source_revision=forged/' "$c/manifest.txt"; reseal "$c"
  expect_fail "separately recorded value" restore "$c" ho-m19-neg --create --image "$PG_IMAGE" --expect-sums-sha256 "$SUMS"
  no_target
}
missing_role() {
  local c; c="$(damaged missing-role)"
  psql_in "$SRC" harborops harborops < "$M19_DIR/sql/roles.sql" |
    awk '{block = block $0 "\n"} /^ALTER ROLE /{if (block !~ /harborops_worker/) printf "%s", block; block = ""}' > "$c/roles.sql"
  grep -q harborops_api "$c/roles.sql"
  if grep -q harborops_worker "$c/roles.sql"; then return 1; fi
  reseal "$c"
  expect_fail 'role "harborops_worker" does not exist' restore "$c" ho-m19-neg --create --image "$PG_IMAGE"
  [[ "$(psql_in ho-m19-neg harborops harborops < "$M19_DIR/sql/empty-check.sql")" == 0 ]]
  drop_neg
}
refusals() {
  expect_fail "target database is not empty" restore "$BACKUP" ho-m19-r1
  expect_fail "already exists" restore "$BACKUP" ho-m19-r1 --create --image "$PG_IMAGE"
  expect_fail "not labelled as a restore target" restore "$BACKUP" "$SRC"
  expect_fail "reserved for retained stacks" restore "$BACKUP" harborops-postgres-1
  docker volume create ho-m19-unowned-data >/dev/null
  POSTGRES_PASSWORD="$RESTORE_DB_PASSWORD" docker run -d --name ho-m19-unowned --network "$NET" \
    --label ho.harborops.restore-target=true -e POSTGRES_PASSWORD -e POSTGRES_USER=harborops -e POSTGRES_DB=harborops \
    -v ho-m19-unowned-data:/var/lib/postgresql/data "$PG_IMAGE" >/dev/null
  expect_fail "not owned by a restore" restore "$BACKUP" ho-m19-unowned
  docker rm -f ho-m19-unowned >/dev/null; docker volume rm ho-m19-unowned-data >/dev/null
  expect_fail "must bypass row level security" bash "$M19_DIR/db-backup.sh" --container "$SRC" \
    --out "$RUN/negative/no-bypass" --user harborops_api
}
check N01 "corrupted dump is rejected before any target is created" corrupt
check N02 "truncated dump with recomputed checksums fails and leaves the target empty" truncated
check N03 "substituted backup is rejected against the separately recorded checksum" resealed
check N04 "backup without a required role fails and leaves the target empty" missing_role
check N05 "non-empty, existing, unlabelled, reserved and unowned targets are refused" refusals

verify_now() { bash "$M19_DIR/db-verify.sh" --backup "$BACKUP" --target ho-m19-r1; }
as_replica() { t "BEGIN; SET LOCAL session_replication_role=replica; $1; COMMIT"; }
tampered_row() {
  local before; before="$(t "SELECT display_name FROM organizations WHERE slug='synthetic-alpha'")"
  as_replica "UPDATE organizations SET display_name='Tampered' WHERE slug='synthetic-alpha'"
  expect_fail "row counts and content hashes MISMATCH" verify_now
  as_replica "UPDATE organizations SET display_name='$before' WHERE slug='synthetic-alpha'"
  verify_now
}
orphan_row() {
  as_replica "INSERT INTO auth_sessions SELECT (jsonb_populate_record(s, jsonb_build_object('id','00000000-0000-4000-8000-0000000000ee','user_id','00000000-0000-4000-8000-0000000000ef'))).* FROM auth_sessions s LIMIT 1"
  expect_fail "orphan rows" verify_now
  as_replica "DELETE FROM auth_sessions WHERE id='00000000-0000-4000-8000-0000000000ee'"
  # Members without foreign keys, one for a missing report and one for a missing
  # shipment. A K01 member must keep member_key equal to shipment_id.
  local key=00000000-0000-4000-8000-0000000000ee
  local copy="INSERT INTO operational_kpi_members SELECT (jsonb_populate_record(m, jsonb_build_object("
  local source="))).* FROM operational_kpi_members m WHERE metric_code='K01' LIMIT 1"
  as_replica "$copy'report_id','$key'$source"
  expect_fail "report members without their report" verify_now
  as_replica "DELETE FROM operational_kpi_members WHERE report_id='$key'"
  as_replica "$copy'shipment_id','$key','member_key','$key'$source"
  expect_fail "report members without their shipment" verify_now
  as_replica "DELETE FROM operational_kpi_members WHERE member_key='$key'"
  verify_now
}
extra_grant() {
  t "GRANT DELETE ON audit_entries TO harborops_api"
  expect_fail "grants MISMATCH" verify_now
  expect_fail 'should be denied: DELETE FROM public."audit_entries"' bash "$M19_DIR/db-verify-roles.sh" --target ho-m19-r1
  t "REVOKE DELETE ON audit_entries FROM harborops_api"
  verify_now
}
disabled_trigger() {
  t "ALTER TABLE audit_entries DISABLE TRIGGER m16_audit_no_change"
  expect_fail "disabled trigger present" verify_now
  t "ALTER TABLE audit_entries ENABLE TRIGGER m16_audit_no_change"
  verify_now
}
roles_now() { bash "$M19_DIR/db-verify-roles.sh" --target ho-m19-r1; }
undeclared_table() {
  t "CREATE TABLE public.m19_uncovered (id int)"
  expect_fail "table|m19_uncovered" roles_now
  t "DROP TABLE public.m19_uncovered"
  roles_now
}
undeclared_function() {
  t "CREATE FUNCTION public.m19_uncovered_fn() RETURNS int LANGUAGE sql AS 'SELECT 1'"
  expect_fail "function|m19_uncovered_fn" roles_now
  t "DROP FUNCTION public.m19_uncovered_fn()"
  roles_now
}
uncovered_migration() {
  local list="$RUN/negative/migrations-plus-one.txt" seeds="$RUN/negative/seeds" next=20990101000000_FutureMigration
  mkdir -p "$seeds"; cp "$SEEDS"/*.sql "$seeds/"
  cp "$RUN/migrations.txt" "$list"; echo "$next" >> "$list"
  expect_fail "migration without seed data: $next" seed_files_cover "$list" "$seeds"
  echo "-- no data" > "$seeds/$next.sql"
  expect_fail "migration without seed data: $next" seed_files_cover "$list" "$seeds"
  expect_fail "seed for an unknown migration: $next" seed_files_cover "$RUN/migrations.txt" "$seeds"
}
weak_seed() { # database start-point migration-id seed-sql expected-text
  local seeds="$RUN/negative/$1"
  mkdir -p "$seeds"; printf '%s\n' "$4" > "$seeds/$3.sql"
  createdb "$1" "tpl_$2"
  expect_fail "$5" apply_stage "$1" "$3" "$seeds"
}
idle_seed() {
  weak_seed neg_idle $((M14_AT - 1)) "${IDS[M14_AT-1]}" 'SELECT 1;' "seed changed no data"
}
unfilled_additions() {
  local other="UPDATE organizations SET display_name=display_name || ' x', version=version+1;"
  weak_seed neg_column $((M14_AT - 1)) "${IDS[M14_AT-1]}" "$other" 'new column without seed data: public.ports.latitude'
  weak_seed neg_table $((M18_AT - 1)) "${IDS[M18_AT-1]}" "$other" 'new table without seed data: public.it_incidents'
}
check N11 "a table that the role matrix does not declare fails the role verification" undeclared_table
check N12 "a function that the role matrix does not declare fails the role verification" undeclared_function
check N13 "a migration without a data seed, or a seed without a migration, fails" uncovered_migration
check N14 "a seed that changes no data fails" idle_seed
check N15 "a new table or column left without data fails" unfilled_additions
database_privilege() {
  t "REVOKE TEMPORARY ON DATABASE harborops FROM PUBLIC"
  expect_fail "database owner, privileges and settings MISMATCH" verify_now
  t "GRANT TEMPORARY ON DATABASE harborops TO PUBLIC"
  verify_now
}
check N16 "a changed database privilege, which no dump carries, is detected" database_privilege
role_gone() {
  t "ALTER ROLE harborops_worker RENAME TO harborops_gone"
  expect_fail "missing role harborops_worker" bash "$M19_DIR/db-verify-roles.sh" --target ho-m19-r1
  expect_fail "grants MISMATCH" verify_now
}
check N06 "tampered row is detected by content hash" tampered_row
check N07 "orphaned rows are detected, with or without a declared foreign key" orphan_row
check N08 "extra runtime grant is detected by fingerprint and by live probe" extra_grant
check N09 "disabled immutability trigger is detected" disabled_trigger
check N10 "missing runtime role is detected" role_gone

# ---------------------------------------------------------------- volume, interrupted restore, timing
bulk_backup() {
  q harborops "INSERT INTO audit_entries SELECT r.* FROM (SELECT * FROM audit_entries WHERE event_type<>'shipment.export_prepared' LIMIT 1) a CROSS JOIN generate_series(1,$BULK_ROWS) g CROSS JOIN LATERAL jsonb_populate_record(NULL::audit_entries, to_jsonb(a) || jsonb_build_object('id',gen_random_uuid(),'correlation_id','m19-bulk-'||g,'event_type','m19.bulk')) r"
  local began; began=$(date +%s)
  bash "$M19_DIR/db-backup.sh" --container "$SRC" --out "$RUN/backups/bulk" | tail -n 1 > "$RUN/backup-bulk.path"
  echo "bulk_backup_seconds=$(($(date +%s) - began)) rows_added=$BULK_ROWS"
  q harborops "SELECT 'database_bytes=' || pg_database_size(current_database())"
  echo "dump_bytes=$(stat -c %s "$(cat "$RUN/backup-bulk.path")/database.dump")"
}
require K02 "backup of the volume dataset" bulk_backup
BULK="$(cat "$RUN/backup-bulk.path")"
interrupted_restore() {
  local pid seen=0 i
  restore_from_files "$BULK" ho-m19-bulk --create --image "$PG_IMAGE" --migrator-image "$API_IMAGE" > "$RUN/logs/X08.first.log" 2>&1 &
  pid=$!
  for i in $(seq 1 600); do
    if [[ "$(docker exec ho-m19-bulk psql -XAtq -U harborops -d postgres -c \
      "SELECT count(*) FROM pg_stat_activity WHERE datname='harborops' AND application_name='pg_restore' AND state='active' AND (query LIKE 'COPY %audit_entries%' OR query LIKE 'CREATE %INDEX%' OR query LIKE 'ALTER TABLE%')" 2>/dev/null)" == 1 ]]; then
      seen=1; break
    fi
    sleep 0.1
  done
  ((seen == 1))
  docker kill ho-m19-bulk
  if wait "$pid"; then echo "restore unexpectedly succeeded"; return 1; fi
  tail -n 3 "$RUN/logs/X08.first.log"
  docker start ho-m19-bulk
  wait_ready ho-m19-bulk harborops harborops
  [[ "$(psql_in ho-m19-bulk harborops harborops < "$M19_DIR/sql/empty-check.sql")" == 0 ]]
  echo "target empty after interruption"
  restore_from_files "$BULK" ho-m19-bulk --migrator-image "$API_IMAGE" | tee "$RUN/restore-bulk-retry.txt"
  bash "$M19_DIR/db-verify-roles.sh" --target ho-m19-bulk
}
check X08 "restore killed mid-load leaves an empty target; retry into it succeeds" interrupted_restore
timed_restore() {
  docker rm -f ho-m19-bulk >/dev/null; docker volume rm ho-m19-bulk-data ho-m19-bulk-secret >/dev/null
  local began elapsed; began=$(date +%s)
  restore_from_files "$BULK" ho-m19-bulk --create --image "$PG_IMAGE" --migrator-image "$API_IMAGE" | tee "$RUN/restore-bulk.txt"
  env -u HARBOROPS_API_DB_PASSWORD -u HARBOROPS_WORKER_DB_PASSWORD -u HARBOROPS_PROJECTOR_DB_PASSWORD \
    bash "$M19_DIR/db-verify-roles.sh" --target ho-m19-bulk --secrets-dir "$SECRET_FILES"
  elapsed=$(($(date +%s) - began))
  echo "measured_recovery_seconds=$elapsed rto_seconds=1800" | tee "$RUN/recovery-time.txt"
  ((elapsed <= 1800))
}
check X09 "clean volume restore including role verification is inside the 30 minute objective" timed_restore

retention() {
  local store="$RUN/negative/retention" d out
  mkdir -p "$store"; : > "$store/.harborops-backup-store"
  # 40 consecutive days, two backups on the newest day, plus unrelated content.
  for d in $(seq 0 39); do
    n="harborops-$(date -u -d "2026-12-24 -$d day" +%Y%m%d)T010000Z"; mkdir "$store/$n"; : > "$store/$n/manifest.txt"
  done
  mkdir "$store/harborops-20261224T000000Z" "$store/unrelated" "$store/harborops-20260101T000000Z.partial"
  : > "$store/harborops-20261224T000000Z/manifest.txt"
  out="$(bash "$M19_DIR/db-retention.sh" --store "$store")"
  [[ "$(find "$store" -mindepth 1 -maxdepth 1 -type d | wc -l)" == 43 ]]
  bash "$M19_DIR/db-retention.sh" --store "$store" --apply
  diff <(ls -1 "$store" | LC_ALL=C sort) <(printf '%s\n' \
    harborops-20260101T000000Z.partial \
    harborops-20261206T010000Z harborops-20261213T010000Z \
    harborops-20261218T010000Z harborops-20261219T010000Z harborops-20261220T010000Z \
    harborops-20261221T010000Z harborops-20261222T010000Z harborops-20261223T010000Z \
    harborops-20261224T010000Z unrelated | LC_ALL=C sort)
  expect_fail "is not a backup store" bash "$M19_DIR/db-retention.sh" --store "$RUN" --apply
}
check T01 "retention keeps 7 daily and 4 weekly, is dry-run by default and ignores other content" retention

finish
((FAILURES == 0))
