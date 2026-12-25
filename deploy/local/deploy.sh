#!/usr/bin/env bash
# Local deployment, upgrade, rollback and teardown of the hardened profile (D-007).
# Runbook: docs/M22_DEPLOYMENT_RUNBOOK.md. Uses only the local Docker engine: nothing is pushed,
# hosted or published beyond 127.0.0.1.
#
#   deploy.sh init     --home DIR --project NAME [--port 5190] [--subnet 172.30.190] [--disposable]
#   deploy.sh build    --home DIR      optional: build this revision before deploy or upgrade
#   deploy.sh deploy   --home DIR      first start of the revision this script belongs to
#   deploy.sh upgrade  --home DIR      backup, then move to the revision this script belongs to
#   deploy.sh rollback --home DIR [--restore-backup] [--volume CURRENT_DATABASE_VOLUME]
#   deploy.sh start | stop | verify | status --home DIR
#   deploy.sh teardown --home DIR [--images] [--volume NAME ...]
#
# DIR holds the secrets, release records and backups and must be outside any git checkout.
set -euo pipefail
export MSYS_NO_PATHCONV=1
# Values come only from the deployment home, never from the calling shell.
# shellcheck disable=SC2086
unset ${!HARBOROPS_@} ${!COMPOSE_@}

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL=ho.harborops.deploy
DISPOSABLE_LABEL=ho.harborops.disposable
RESTORE_LABEL=ho.harborops.restore-target

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "deploy: $*"; }
native() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

action="${1:-}"; shift || true
home="" project="" port=5190 subnet=172.30.190 disposable=false restore_backup=0 images=0
volumes=()
while (($#)); do
  case "$1" in
    --home) home="${2:?}"; shift 2 ;;
    --project) project="${2:?}"; shift 2 ;;
    --port) port="${2:?}"; shift 2 ;;
    --subnet) subnet="${2:?}"; shift 2 ;;
    --disposable) disposable=true; shift ;;
    --restore-backup) restore_backup=1; shift ;;
    --volume) volumes+=("${2:?}"); shift 2 ;;
    --images) images=1; shift ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -n "$home" ]] || die "--home is required"
if command -v cygpath >/dev/null; then
  home="$(cygpath -u "$home")"
  [[ "$(cygpath -m "$home")" == [Ee]:/* ]] || die "the deployment home must be on E: (docs/LOCAL_STORAGE_POLICY.md)"
fi
[[ "$home" == /* ]] || die "--home must be an absolute path"

context_host="$(docker context inspect --format '{{ (index .Endpoints "docker").Host }}')"
case "${DOCKER_HOST:-$context_host}" in
  unix://*|npipe://*) ;;
  *) die "refusing a Docker engine that is not on this machine" ;;
esac

new_secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }

init() {
  [[ "$project" =~ ^ho-[a-z0-9][a-z0-9-]{1,30}$ ]] ||
    die "--project must start with ho-; names starting with harborops belong to the retained stack"
  [[ "$port" =~ ^[0-9]+$ ]] && ((port >= 1024 && port <= 65535)) || die "--port must be 1024 to 65535"
  [[ "$subnet" =~ ^(10|172|192)(\.[0-9]{1,3}){2}$ ]] || die "--subnet must be three octets of a private range"
  [[ ! -e "$home/profile.env" ]] || die "$home is already initialized"
  [[ -z "$(docker volume ls -q --filter "label=$LABEL=$project")" ]] ||
    die "project $project already owns volumes; choose another name"
  mkdir -p "$home"
  if git -C "$(native "$home")" rev-parse --git-dir >/dev/null 2>&1; then
    rmdir "$home" 2>/dev/null || true
    die "the deployment home must be outside any git checkout"
  fi
  mkdir -p "$home/releases" "$home/backups"
  (umask 077; mkdir -p "$home/secrets")
  local name
  for name in db_password api_db_password worker_db_password; do new_secret > "$home/secrets/$name"; done
  for name in m10_proof_key m12_proof_key; do head -c 32 /dev/urandom | base64 > "$home/secrets/$name"; done
  # The directory is private. The files are readable because containers run under other user ids.
  chmod 444 "$home"/secrets/*
  printf '%s\n' "PROJECT=$project" "PORT=$port" "SUBNET=$subnet" "DISPOSABLE=$disposable" > "$home/profile.env"
  say "initialized $project (disposable=$disposable) in $home"
}

value_of() { sed -n "s/^$2=//p" "$1"; }                       # file key
record() { printf '%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$home/history.tsv"; }

load() {
  [[ -f "$home/profile.env" ]] || die "$home is not initialized; run init first"
  project="$(value_of "$home/profile.env" PROJECT)"
  port="$(value_of "$home/profile.env" PORT)"
  subnet="$(value_of "$home/profile.env" SUBNET)"
  disposable="$(value_of "$home/profile.env" DISPOSABLE)"
  mkdir "$home/.lock" 2>/dev/null || die "another command is using $home (remove $home/.lock if it was interrupted)"
  trap 'rmdir "$home/.lock"' EXIT
}
current() { value_of "$home/current.env" "$1"; }
require_current() { [[ -f "$home/current.env" ]] || die "nothing is deployed in $home"; }

# Compose for the current release, from the profile files saved with that release.
dc() {
  docker compose --env-file "$(native "$home/current.env")" \
    -f "$(native "$home/releases/$(current HARBOROPS_RELEASE)/compose.yaml")" "$@"
}
container_of() { dc ps -a -q "$1" 2>/dev/null; }

check_secrets() { sh "$REPO/deploy/local/start.sh" check "$home/secrets" || die "secrets were refused"; }

write_env() { # file release sha database-volume keys-volume
  printf '%s\n' "HARBOROPS_PROJECT=$project" "HARBOROPS_RELEASE=$2" "HARBOROPS_SOURCE_SHA=$3" \
    "HARBOROPS_DB_VOLUME=$4" "HARBOROPS_KEYS_VOLUME=$5" "HARBOROPS_WEB_PORT=$port" \
    "HARBOROPS_SUBNET=$subnet" "HARBOROPS_SECRETS_DIR=$(native "$home/secrets")" > "$1"
}

make_volume() { # name [extra label]
  ! docker volume inspect "$1" >/dev/null 2>&1 || die "volume $1 already exists; it was not touched"
  docker volume create --label "$LABEL=$project" --label "$DISPOSABLE_LABEL=$disposable" \
    ${2:+--label "$2"} "$1" >/dev/null
}
volume_label() { docker volume inspect -f "{{index .Labels \"$2\"}}" "$1" 2>/dev/null; }
require_named_volume() { # volume: permission to run a command against data that is not disposable
  [[ "$(volume_label "$1" "$LABEL")" == "$project" ]] || die "volume $1 does not belong to $project"
  [[ "$(volume_label "$1" "$DISPOSABLE_LABEL")" == true ]] && return 0
  local named
  for named in ${volumes[@]+"${volumes[@]}"}; do [[ "$named" == "$1" ]] && return 0; done
  die "volume $1 is not disposable; repeat the command with --volume $1"
}

build_release() { # sets release and sha from this checkout
  [[ -z "$(git -C "$(native "$REPO")" status --porcelain)" ]] || die "the checkout has uncommitted changes"
  sha="$(git -C "$(native "$REPO")" rev-parse HEAD)" release="${sha:0:12}"
  local dir="$home/releases/$release" service
  if [[ -f "$dir/images.txt" ]] && verify_images "$dir" 2>/dev/null; then say "release $release is already built"; return; fi
  [[ -f "$REPO/scripts/m19/db-backup.sh" ]] || die "the M19 recovery scripts are required"
  mkdir -p "$dir/recovery"
  cp "$REPO/deploy/local/compose.yaml" "$REPO/deploy/local/start.sh" "$dir/"
  # The recovery scripts declare the roles and schema of their own revision, so a release is
  # always backed up and restored with the copy it was built with.
  cp -r "$REPO"/scripts/m19/*.sh "$REPO"/scripts/m19/*.tsv "$REPO/scripts/m19/sql" "$dir/recovery/"
  write_env "$dir/build.env" "$release" "$sha" build-only build-only
  for service in postgres api web worker; do   # one at a time to bound memory use
    say "building $service for $release"
    docker compose --progress plain --env-file "$(native "$dir/build.env")" \
      -f "$(native "$REPO/deploy/local/compose.yaml")" build "$service" > "$dir/build-$service.log" 2>&1 ||
      { tail -n 30 "$dir/build-$service.log" >&2; die "building $service failed; see $dir/build-$service.log"; }
  done
  rm "$dir/build.env"
  for service in postgres api web worker; do
    printf '%s %s\n' "$project-$service:$release" \
      "$(docker image inspect -f '{{.Id}}' "$project-$service:$release")"
  done > "$dir/images.txt.new"
  mv "$dir/images.txt.new" "$dir/images.txt"
}

verify_images() { # release directory: tags must still name the images recorded at build time
  local tag id
  while read -r tag id; do
    [[ "$(docker image inspect -f '{{.Id}}' "$tag" 2>/dev/null)" == "$id" ]] ||
      { echo "image $tag is missing or differs from the recorded build" >&2; return 1; }
  done < "$1/images.txt"
}

migrations() { # applied migrations of the running database
  docker exec "$(container_of postgres)" psql -X -q -At -U harborops -d harborops \
    -c 'SELECT "MigrationId" FROM public."__EFMigrationsHistory" ORDER BY 1'
}

start_current() {
  local dir container state i
  dir="$home/releases/$(current HARBOROPS_RELEASE)"
  check_secrets
  verify_images "$dir" || die "the release images are not the recorded ones"
  dc --profile '*' config --format json | node "$(native "$REPO/deploy/local/check-profile.mjs")" ||
    die "the profile was refused"
  dc up -d --no-build || { dc logs --tail 20 migrator >&2; die "the services did not start"; }
  container="$(container_of web)"
  for i in $(seq 1 60); do
    state="$(docker inspect -f '{{.State.Health.Status}}' "$container")"
    [[ "$state" != healthy ]] || break
    sleep 2
  done
  verify_current
  migrations > "$dir/migrations.txt"
}

verify_current() {
  local service container expected url
  for service in postgres api web; do
    container="$(container_of "$service")"
    [[ -n "$container" && "$(docker inspect -f '{{.State.Health.Status}}' "$container")" == healthy ]] ||
      die "$service is not healthy"
    expected="$(sed -n "s/^$project-$service:[^ ]* //p" "$home/releases/$(current HARBOROPS_RELEASE)/images.txt")"
    [[ "$(docker inspect -f '{{.Image}}' "$container")" == "$expected" ]] || die "$service runs an unrecorded image"
  done
  url="http://127.0.0.1:$port"
  curl --silent --show-error --fail --max-time 10 "$url/" >/dev/null || die "the web page does not answer"
  curl --silent --show-error --fail --max-time 10 "$url/api/v1/system/baseline" >/dev/null ||
    die "the API does not answer through the web service"
  say "verified $(current HARBOROPS_RELEASE) at $url (database volume $(current HARBOROPS_DB_VOLUME))"
}

deploy() {
  [[ ! -f "$home/current.env" ]] || die "already deployed; use upgrade or start"
  local stamp; stamp="$(date -u +%Y%m%d%H%M%S)"
  check_secrets
  build_release
  make_volume "$project-db-$stamp"
  make_volume "$project-keys-$stamp"
  write_env "$home/current.env" "$release" "$sha" "$project-db-$stamp" "$project-keys-$stamp"
  record "deploy $release $project-db-$stamp"
  start_current
}

upgrade() {
  require_current
  [[ -f "$home/releases/$(current HARBOROPS_RELEASE)/migrations.txt" ]] ||
    die "the current release never started successfully; roll back or start it first"
  build_release
  [[ "$release" != "$(current HARBOROPS_RELEASE)" ]] || die "release $release is already deployed"
  local backup volume
  volume="$(current HARBOROPS_DB_VOLUME)"
  say "stopping writers and taking a backup"
  dc --profile '*' stop web api worker
  if ! backup="$(HARBOROPS_SOURCE_SHA="$(current HARBOROPS_SOURCE_SHA)" bash "$home/releases/$(current HARBOROPS_RELEASE)/recovery/db-backup.sh" \
      --container "$(container_of postgres)" --out "$home/backups")"; then
    dc up -d --no-build
    die "the backup failed; the previous release was started again"
  fi
  { cat "$home/current.env"
    echo "BACKUP=$(basename "$backup")"
    echo "BACKUP_SUMS=$(sha256sum "$backup/SHA256SUMS" | cut -d' ' -f1)"
  } > "$home/previous.env"
  write_env "$home/current.env" "$release" "$sha" "$volume" "$(current HARBOROPS_KEYS_VOLUME)"
  record "upgrade $release $volume backup=$(basename "$backup")"
  start_current
  say "roll back with: deploy.sh rollback --home $home"
}

rollback() {
  require_current
  [[ -f "$home/previous.env" ]] || die "there is no previous release to return to"
  local volume old_release applied=unreadable
  volume="$(current HARBOROPS_DB_VOLUME)"
  old_release="$(value_of "$home/previous.env" HARBOROPS_RELEASE)"
  require_named_volume "$volume"
  verify_images "$home/releases/$old_release" || die "the previous release cannot be started"
  check_secrets
  applied="$(migrations 2>/dev/null)" || applied=unreadable
  if [[ "$applied" == "$(cat "$home/releases/$old_release/migrations.txt")" ]]; then
    say "the schema is unchanged; returning to $old_release on the same database"
    dc --profile '*' down
    grep '^HARBOROPS_' "$home/previous.env" > "$home/current.env"
  else
    if ((!restore_backup)); then
      echo "The schema changed after $old_release, or the database cannot be read:" >&2
      diff "$home/releases/$old_release/migrations.txt" <(printf '%s\n' "$applied") >&2 || true
      die "a schema change is undone only by restoring the pre-upgrade backup into a new volume.
Writes made after the upgrade stay in volume $volume and are not carried over.
Repeat the command with --restore-backup to accept that. Nothing was changed."
    fi
    restore_previous "$old_release" "$volume"
  fi
  mv "$home/previous.env" "$home/previous.used.env"
  record "rollback $old_release $(current HARBOROPS_DB_VOLUME) kept=$volume"
  start_current
  [[ "$(current HARBOROPS_DB_VOLUME)" == "$volume" ]] ||
    say "kept volume $volume with everything written after the upgrade"
}

restore_previous() { # old-release current-volume
  local stamp backup target net db keys rc=0
  stamp="$(date -u +%Y%m%d%H%M%S)" target="ho-restore-${project#ho-}" net="ho-restore-${project#ho-}"
  db="$project-db-$stamp" keys="$project-keys-$stamp"
  backup="$home/backups/$(value_of "$home/previous.env" BACKUP)"
  ! docker container inspect "$target" >/dev/null 2>&1 || die "container $target already exists"
  say "stopping the current release; volume $2 is kept"
  dc --profile '*' down
  make_volume "$db" "$RESTORE_LABEL=true"
  docker network create --internal --label "$LABEL=$project" "$net" >/dev/null
  docker run -d --name "$target" --label "$RESTORE_LABEL=true" --network "$net" --user 70:70 \
    --cap-drop ALL --security-opt no-new-privileges:true --ulimit core=0 --memory 768m \
    -e POSTGRES_PASSWORD_FILE=/run/secrets/db_password -e POSTGRES_USER=harborops -e POSTGRES_DB=harborops \
    -v "$(native "$home/secrets/db_password"):/run/secrets/db_password:ro" \
    -v "$db:/var/lib/postgresql/data" "$project-postgres:$1" >/dev/null || rc=1
  if ((rc == 0)); then
    (
      read_file() { tr -d '\r\n' < "$home/secrets/$1"; }
      export RESTORE_DB_PASSWORD HARBOROPS_API_DB_PASSWORD HARBOROPS_WORKER_DB_PASSWORD
      export HARBOROPS_M10_CORRECTION_PROOF_KEY HARBOROPS_M12_EXPORT_PROOF_KEY
      RESTORE_DB_PASSWORD="$(read_file db_password)"
      HARBOROPS_API_DB_PASSWORD="$(read_file api_db_password)"
      HARBOROPS_WORKER_DB_PASSWORD="$(read_file worker_db_password)"
      HARBOROPS_M10_CORRECTION_PROOF_KEY="$(read_file m10_proof_key)"
      HARBOROPS_M12_EXPORT_PROOF_KEY="$(read_file m12_proof_key)"
      bash "$home/releases/$1/recovery/db-restore.sh" --backup "$backup" --target "$target" --network "$net" \
        --expect-sums-sha256 "$(value_of "$home/previous.env" BACKUP_SUMS)" \
        --migrator-image "$project-api:$1" &&
        bash "$home/releases/$1/recovery/db-verify-roles.sh" --target "$target"
    ) || rc=1
  fi
  docker stop --time 60 "$target" >/dev/null 2>&1 || true
  docker rm "$target" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null
  if ((rc)); then
    docker volume rm "$db" >/dev/null
    die "the restore failed; the current release and volume $2 are unchanged. Run start to bring it back"
  fi
  # Cookies issued before the rollback must not return with the old data (D-008).
  make_volume "$keys"
  write_env "$home/current.env" "$1" "$(value_of "$home/previous.env" HARBOROPS_SOURCE_SHA)" "$db" "$keys"
}

teardown() {
  local volume named keep=() remove=() tag id file
  for named in ${volumes[@]+"${volumes[@]}"}; do
    [[ "$(volume_label "$named" "$LABEL")" == "$project" ]] || die "volume $named does not belong to $project; nothing was removed"
  done
  while read -r volume; do
    [[ -n "$volume" ]] || continue
    if (require_named_volume "$volume") 2>/dev/null; then remove+=("$volume"); else keep+=("$volume"); fi
  done < <(docker volume ls -q --filter "label=$LABEL=$project")
  [[ ! -f "$home/current.env" ]] || dc --profile '*' down
  for volume in ${remove[@]+"${remove[@]}"}; do docker volume rm "$volume" >/dev/null; say "removed volume $volume"; done
  for volume in ${keep[@]+"${keep[@]}"}; do
    say "kept volume $volume (not disposable; delete it with teardown --volume $volume)"
  done
  if ((images)); then
    for file in "$home"/releases/*/images.txt; do
      [[ -f "$file" ]] || continue
      while read -r tag id; do docker image rm "$tag" >/dev/null 2>&1 && say "removed image $tag" || true; done < "$file"
    done
  fi
  record "teardown removed=${remove[*]-} kept=${keep[*]-}"
  if [[ -f "$home/current.env" ]] && ! docker volume inspect "$(current HARBOROPS_DB_VOLUME)" >/dev/null 2>&1; then
    rm -f "$home/current.env" "$home/previous.env"
  fi
  say "secrets, release records and backups remain in $home"
}

status() {
  if [[ -f "$home/current.env" ]]; then
    say "release $(current HARBOROPS_RELEASE), database volume $(current HARBOROPS_DB_VOLUME)"
    dc --profile '*' ps -a
  else
    say "nothing is deployed"
  fi
  docker volume ls --filter "label=$LABEL=$project" --format "{{.Name}} disposable={{.Label \"$DISPOSABLE_LABEL\"}}"
}

case "$action" in
  init) init ;;
  deploy|upgrade|rollback|teardown|status) load; "$action" ;;
  start) load; require_current; start_current ;;
  build) load; build_release ;;
  stop) load; require_current; dc --profile '*' stop ;;
  verify) load; require_current; verify_current ;;
  *) sed -n '2,16p' "${BASH_SOURCE[0]}"; exit 2 ;;
esac
