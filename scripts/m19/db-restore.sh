#!/usr/bin/env bash
# Restores a backup into an isolated target only. The target is either created by
# this script (--create) or a container previously labelled as a restore target
# that is still completely empty. Existing databases are never overwritten.
#
#   db-restore.sh --backup DIR --target NAME [--create --image PG_IMAGE] --network NET
#                 [--secrets-dir DIR] [--expect-sums-sha256 HEX] [--migrator-image API_IMAGE]
#
# Secrets come from files in --secrets-dir or, for any file that is not there, from
# variables of the calling shell:
#   db_password            RESTORE_DB_PASSWORD (needed with --create or --migrator-image)
#   api_db_password        HARBOROPS_API_DB_PASSWORD (with --migrator-image)
#   worker_db_password     HARBOROPS_WORKER_DB_PASSWORD (with --migrator-image)
#   m10_proof_key          HARBOROPS_M10_CORRECTION_PROOF_KEY (with --migrator-image)
#   m12_proof_key          HARBOROPS_M12_EXPORT_PROOF_KEY (optional)
#   projector_db_password  HARBOROPS_PROJECTOR_DB_PASSWORD (optional)
# No container gets a secret in its configuration or environment as Docker records
# it. A created target reads its password from a file in a volume of its own
# (NAME-secret); the migrator receives the values on standard input.
#
# Without --migrator-image, runtime grants and database privileges are not
# re-established, so the closing verification fails for a provisioned source.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
backup="" target="" create=0 image="" network="" expect="" migrator="" secrets=""
while (($#)); do
  case "$1" in
    --backup) backup="$2"; shift 2 ;;
    --target) target="$2"; shift 2 ;;
    --create) create=1; shift ;;
    --image) image="$2"; shift 2 ;;
    --network) network="$2"; shift 2 ;;
    --expect-sums-sha256) expect="$2"; shift 2 ;;
    --migrator-image) migrator="$2"; shift 2 ;;
    --secrets-dir) secrets="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -d "$backup" && -n "$target" ]] || die "--backup and --target are required"
[[ "$target" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]+$ ]] || die "invalid target name"
[[ "$target" != harborops* ]] || die "names starting with harborops are reserved for retained stacks"
[[ -z "$secrets" || -d "$secrets" ]] || die "secrets directory $secrets does not exist"
db_password="$(secret_value "$secrets" RESTORE_DB_PASSWORD db_password)"
api_password="$(secret_value "$secrets" HARBOROPS_API_DB_PASSWORD api_db_password)"
worker_password="$(secret_value "$secrets" HARBOROPS_WORKER_DB_PASSWORD worker_db_password)"
m10_key="$(secret_value "$secrets" HARBOROPS_M10_CORRECTION_PROOF_KEY m10_proof_key)"
m12_key="$(secret_value "$secrets" HARBOROPS_M12_EXPORT_PROOF_KEY m12_proof_key)"
projector_password="$(secret_value "$secrets" HARBOROPS_PROJECTOR_DB_PASSWORD projector_db_password)"
started=$(date +%s)

# 1. The backup must be intact before anything is created.
for file in database.dump roles.sql database.txt data.tsv schema.txt migrations.txt manifest.txt SHA256SUMS; do
  [[ -f "$backup/$file" ]] || die "backup is incomplete: $file is missing"
done
(($(wc -l < "$backup/SHA256SUMS") == 7)) || die "checksum list is incomplete"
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
  [[ -n "$db_password" ]] || die "the database password is required (db_password or RESTORE_DB_PASSWORD)"
  ! docker container inspect "$target" >/dev/null 2>&1 || die "container $target already exists"
  for volume in "$target-data" "$target-secret"; do
    ! docker volume inspect "$volume" >/dev/null 2>&1 || die "volume $volume already exists"
  done
  docker volume create --label "$RESTORE_LABEL=true" "$target-data" >/dev/null
  docker volume create --label "$RESTORE_LABEL=true" "$target-secret" >/dev/null
  # The password file is written from standard input, readable by the server only.
  printf '%s' "$db_password" | docker run -i --rm --network none --user 0:0 --cap-drop ALL --cap-add CHOWN \
    --security-opt no-new-privileges:true -v "$target-secret:/run/restore-secret" --entrypoint /bin/sh "$image" \
    -c 'umask 377; cat > /run/restore-secret/db_password; chown 70:70 /run/restore-secret/db_password'
  docker run -d --name "$target" \
    --label "$RESTORE_LABEL=true" --network "$network" --user 70:70 --cap-drop ALL \
    --security-opt no-new-privileges:true --ulimit core=0 \
    -e POSTGRES_PASSWORD_FILE=/run/restore-secret/db_password -e POSTGRES_USER="$user" -e POSTGRES_DB="$database" \
    -v "$target-secret:/run/restore-secret:ro" \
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

# 4. Re-establish runtime credentials, grants, database privileges and verifier keys.
if [[ -n "$migrator" ]]; then
  [[ -n "$network" ]] || die "--migrator-image needs --network"
  [[ -n "$db_password" && -n "$api_password" && -n "$worker_password" && -n "$m10_key" ]] ||
    die "--migrator-image needs the database, API, worker and correction key secrets"
  printf '%s\n' "$db_password" "$api_password" "$worker_password" "$m10_key" "$m12_key" |
    docker run -i --rm --network "$network" --read-only --tmpfs /tmp --cap-drop ALL \
      --security-opt no-new-privileges:true --ulimit core=0 \
      -e Identity__KeyRingPath=/tmp/keys -e Identity__AllowInsecureLoopbackHttp=true \
      -e MIGRATOR_DATABASE="Host=$target;Port=5432;Database=$database;Username=$user" \
      --entrypoint /bin/sh "$migrator" -c '
        IFS= read -r db; IFS= read -r AuditRoles__ApiPassword; IFS= read -r AuditRoles__WorkerPassword
        IFS= read -r M10CorrectionProof__Key; IFS= read -r M12ExportProof__Key
        export AuditRoles__ApiPassword AuditRoles__WorkerPassword M10CorrectionProof__Key M12ExportProof__Key
        export ConnectionStrings__HarborOps="$MIGRATOR_DATABASE;Password=$db"
        unset db
        exec dotnet HarborOps.Api.dll --migrate' > /dev/null || die "role and key provisioning failed"
  # The projector role is configured by hand, outside the migration entry point.
  psql_in "$target" "$user" "$database" <<'SQL'
DO $projector$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='harborops_projector') THEN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO harborops_projector', current_database());
  END IF;
END $projector$;
SQL
  if [[ -n "$projector_password" ]]; then
    printf '%s\n' "$projector_password" '\getenv p PROJECTOR_PASSWORD' "ALTER ROLE harborops_projector PASSWORD :'p';" |
      docker exec -i "$target" sh -c 'IFS= read -r PROJECTOR_PASSWORD; export PROJECTOR_PASSWORD
        exec psql -X -q -v ON_ERROR_STOP=1 -U "$1" -d "$2"' sh "$user" "$database"
  fi
fi

# 5. Prove the result matches the backup.
bash "$M19_DIR/db-verify.sh" --backup "$backup" --target "$target"
ended=$(date +%s)
echo "restore: PASS target=$target load_seconds=$((loaded - started)) total_seconds=$((ended - started))"
