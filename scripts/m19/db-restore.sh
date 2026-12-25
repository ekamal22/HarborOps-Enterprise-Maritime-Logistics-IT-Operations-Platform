#!/usr/bin/env bash
# Restores a backup into an isolated target only. The target is either created by
# this script (--create) or a container previously labelled as a restore target
# that is still completely empty. Existing databases are never overwritten.
#
#   db-restore.sh --backup DIR --target NAME [--create --image PG_IMAGE] --network NET
#                 [--expect-sums-sha256 HEX] [--migrator-image API_IMAGE]
#
# Environment: RESTORE_DB_PASSWORD (required with --create or --migrator-image).
# With --migrator-image also HARBOROPS_API_DB_PASSWORD, HARBOROPS_WORKER_DB_PASSWORD,
# HARBOROPS_M10_CORRECTION_PROOF_KEY, and optionally HARBOROPS_M12_EXPORT_PROOF_KEY
# and HARBOROPS_PROJECTOR_DB_PASSWORD.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
backup="" target="" create=0 image="" network="" expect="" migrator=""
while (($#)); do
  case "$1" in
    --backup) backup="$2"; shift 2 ;;
    --target) target="$2"; shift 2 ;;
    --create) create=1; shift ;;
    --image) image="$2"; shift 2 ;;
    --network) network="$2"; shift 2 ;;
    --expect-sums-sha256) expect="$2"; shift 2 ;;
    --migrator-image) migrator="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -d "$backup" && -n "$target" ]] || die "--backup and --target are required"
[[ "$target" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ ]] || die "invalid target name"
[[ "$target" != harborops* ]] || die "names starting with harborops are reserved for retained stacks"
started=$(date +%s)

# 1. The backup must be intact before anything is created.
for file in database.dump roles.sql data.tsv schema.txt migrations.txt manifest.txt SHA256SUMS; do
  [[ -f "$backup/$file" ]] || die "backup is incomplete: $file is missing"
done
(($(wc -l < "$backup/SHA256SUMS") == 6)) || die "checksum list is incomplete"
(cd "$backup" && sha256sum --check --strict --quiet SHA256SUMS) || die "backup checksum verification failed"
if [[ -n "$expect" ]]; then
  [[ "$(sha256sum "$backup/SHA256SUMS" | cut -d' ' -f1)" == "$expect" ]] ||
    die "checksum list does not match the separately recorded value"
fi
database="$(manifest_value "$backup" database)"
user="$(manifest_value "$backup" owner)"

# 2. Obtain an isolated, owned, empty target.
if ((create)); then
  [[ -n "$image" && -n "$network" ]] || die "--create needs --image and --network"
  [[ -n "${RESTORE_DB_PASSWORD:-}" ]] || die "RESTORE_DB_PASSWORD is required"
  ! docker container inspect "$target" >/dev/null 2>&1 || die "container $target already exists"
  ! docker volume inspect "$target-data" >/dev/null 2>&1 || die "volume $target-data already exists"
  docker volume create --label "$RESTORE_LABEL=true" "$target-data" >/dev/null
  POSTGRES_PASSWORD="$RESTORE_DB_PASSWORD" docker run -d --name "$target" \
    --label "$RESTORE_LABEL=true" --network "$network" --user 70:70 --cap-drop ALL \
    --security-opt no-new-privileges:true --ulimit core=0 \
    -e POSTGRES_PASSWORD -e POSTGRES_USER="$user" -e POSTGRES_DB="$database" \
    -v "$target-data:/var/lib/postgresql/data" "$image" >/dev/null
fi
[[ "$(docker inspect -f "{{index .Config.Labels \"$RESTORE_LABEL\"}}" "$target" 2>/dev/null)" == true ]] ||
  die "target $target is not labelled as a restore target"
while IFS= read -r volume; do
  [[ -z "$volume" ]] && continue
  [[ "$(docker volume inspect -f "{{index .Labels \"$RESTORE_LABEL\"}}" "$volume")" == true ]] ||
    die "target uses a volume that is not owned by a restore: $volume"
done < <(docker inspect -f '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}' "$target")
wait_ready "$target" "$user" "$database"
[[ "$(psql_in "$target" "$user" "$database" < "$M19_DIR/sql/empty-check.sql")" == 0 ]] ||
  die "target database is not empty; nothing was changed"

# 3. Roles first, then one transaction for the whole database, so that an
#    interrupted restore leaves the target empty and safe to retry.
psql_in "$target" "$user" "$database" < "$backup/roles.sql"
docker exec -i "$target" pg_restore -U "$user" -d "$database" \
  --exit-on-error --single-transaction < "$backup/database.dump" ||
  die "pg_restore failed; the transaction was rolled back"
loaded=$(date +%s)

# 4. Re-establish runtime credentials, grants and verifier keys.
if [[ -n "$migrator" ]]; then
  [[ -n "$network" ]] || die "--migrator-image needs --network"
  for name in RESTORE_DB_PASSWORD HARBOROPS_API_DB_PASSWORD HARBOROPS_WORKER_DB_PASSWORD \
    HARBOROPS_M10_CORRECTION_PROOF_KEY; do
    [[ -n "${!name:-}" ]] || die "$name is required with --migrator-image"
  done
  ConnectionStrings__HarborOps="Host=$target;Port=5432;Database=$database;Username=$user;Password=$RESTORE_DB_PASSWORD" \
  AuditRoles__ApiPassword="$HARBOROPS_API_DB_PASSWORD" \
  AuditRoles__WorkerPassword="$HARBOROPS_WORKER_DB_PASSWORD" \
  M10CorrectionProof__Key="$HARBOROPS_M10_CORRECTION_PROOF_KEY" \
  M12ExportProof__Key="${HARBOROPS_M12_EXPORT_PROOF_KEY:-}" \
    docker run --rm --network "$network" --read-only --tmpfs /tmp --cap-drop ALL \
      --security-opt no-new-privileges:true --ulimit core=0 \
      -e ConnectionStrings__HarborOps -e AuditRoles__ApiPassword -e AuditRoles__WorkerPassword \
      -e M10CorrectionProof__Key -e M12ExportProof__Key \
      -e Identity__KeyRingPath=/tmp/keys -e Identity__AllowInsecureLoopbackHttp=true \
      "$migrator" --migrate > /dev/null || die "role and key provisioning failed"
  if [[ -n "${HARBOROPS_PROJECTOR_DB_PASSWORD:-}" ]]; then
    printf '%s\n' '\getenv p PROJECTOR_PASSWORD' "ALTER ROLE harborops_projector PASSWORD :'p';" |
      PROJECTOR_PASSWORD="$HARBOROPS_PROJECTOR_DB_PASSWORD" docker exec -i -e PROJECTOR_PASSWORD \
        "$target" psql -X -q -v ON_ERROR_STOP=1 -U "$user" -d "$database"
  fi
fi

# 5. Prove the result matches the backup.
bash "$M19_DIR/db-verify.sh" --backup "$backup" --target "$target"
ended=$(date +%s)
echo "restore: PASS target=$target load_seconds=$((loaded - started)) total_seconds=$((ended - started))"
