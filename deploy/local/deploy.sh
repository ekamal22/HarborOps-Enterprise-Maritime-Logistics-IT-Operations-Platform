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
HOME_LABEL=ho.harborops.home          # which deployment home created a resource
ATTEMPT_LABEL=ho.harborops.attempt    # which restore attempt created a resource

die() { echo "ERROR: $*" >&2; exit 1; }
say() { echo "deploy: $*"; }
native() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }

action="${1:-}"; shift || true
home="" project="" port=5190 subnet=172.30.190 disposable=false restore_backup=0 images=0 home_id="" restoring=0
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

# Secrets and backups are readable by this account only (and by SYSTEM on Windows, where the
# POSIX modes set by Git Bash have no effect on other accounts).
restrict() { # directory created by this script
  if command -v cygpath >/dev/null; then
    local me
    me="$(powershell.exe -NoProfile -NonInteractive -Command '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value' | tr -d '\r\n')"
    [[ "$me" == S-1-* ]] || return 1
    icacls.exe "$(cygpath -w "$1")" /inheritance:r /grant:r "*$me:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' >/dev/null
  else
    chmod 700 "$1"
  fi
}
is_private() { # directory: read the effective permissions back, including those of everything in it
  [[ -d "$1" ]] || return 1
  if command -v cygpath >/dev/null; then
    PRIVATE_DIRECTORY="$(cygpath -w "$1")" powershell.exe -NoProfile -NonInteractive -Command '
      $ErrorActionPreference = "Stop"
      $type = [Security.Principal.SecurityIdentifier]
      $allowed = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value, "S-1-5-18"
      $top = Get-Item -Force -LiteralPath $env:PRIVATE_DIRECTORY
      if (-not (Get-Acl -LiteralPath $top.FullName).AreAccessRulesProtected) { exit 1 }
      foreach ($item in @($top) + @(Get-ChildItem -Recurse -Force -LiteralPath $top.FullName)) {
        $acl = Get-Acl -LiteralPath $item.FullName
        if (($allowed + "S-1-5-32-544") -notcontains $acl.GetOwner($type).Value) { exit 1 }
        foreach ($rule in $acl.GetAccessRules($true, $true, $type)) {
          if ($rule.AccessControlType -eq "Allow" -and $allowed -notcontains $rule.IdentityReference.Value) { exit 1 }
        }
      }
      exit 0' >/dev/null 2>&1
  else
    [[ -n "$(find "$1" -prune -type d -perm 700 -user "$(id -u)")" ]]
  fi
}
require_private() {
  local name
  for name in secrets backups; do
    is_private "$home/$name" ||
      die "$home/$name is not private: another account can read or change it, or its permissions cannot be read"
  done
}

# Refuses when a container, network, volume or image uses this project name without having been
# created from this deployment home. Compose would otherwise replace or stop another stack.
own_name() {
  local rows ids labels foreign service references=()
  labels="{{.Label \"com.docker.compose.project\"}}|{{.Label \"$LABEL\"}}|{{.Label \"$HOME_LABEL\"}}"
  for service in postgres api web worker; do references+=(--filter "reference=$project-$service"); done
  rows="$(docker ps -a --format "container|{{.Names}}|$labels" &&
    docker network ls --format "network|{{.Name}}|$labels" &&
    docker volume ls --format "volume|{{.Name}}|$labels" &&
    ids="$(docker image ls -q "${references[@]}" | sort -u)" &&
    { [[ -z "$ids" ]] || docker image inspect --format \
      "image|{{join .RepoTags \",\"}}|||{{index .Config.Labels \"$HOME_LABEL\"}}" $ids; })" ||
    die "cannot check whether the project name $project is free"
  foreign="$(awk -F'|' -v name="$project" -v id="$home_id" '
    id != "" && $5 == id { next }
    $1 == "image" || $3 == name || $4 == name { print "  " $1 " " $2; next }
    $3 == "" && $4 == "" && index($2, name) == 1 &&
      substr($2, length(name) + 1) ~ /^[-_](db|keys|postgres|migrator|api|web|worker|backend|edge)([-_]|$)/ { print "  " $1 " " $2 }
  ' <<<"$rows")"
  [[ -z "$foreign" ]] || die "the project name $project is in use by resources that this deployment home did not create:
$foreign
Nothing was changed. Choose another name, or remove them where they were created."
}

init() {
  [[ "$project" =~ ^ho-[a-z0-9][a-z0-9-]{1,30}$ ]] ||
    die "--project must start with ho-; names starting with harborops belong to the retained stack"
  [[ "$port" =~ ^[0-9]+$ ]] && ((port >= 1024 && port <= 65535)) || die "--port must be 1024 to 65535"
  [[ "$subnet" =~ ^(10|172|192)(\.[0-9]{1,3}){2}$ ]] || die "--subnet must be three octets of a private range"
  [[ ! -e "$home/profile.env" ]] || die "$home is already initialized"
  local name
  for name in secrets backups; do
    [[ ! -e "$home/$name" ]] || die "$home/$name already exists; init uses only directories that it creates itself"
  done
  own_name
  mkdir -p "$home"
  if git -C "$(native "$home")" rev-parse --git-dir >/dev/null 2>&1; then
    rmdir "$home" 2>/dev/null || true
    die "the deployment home must be outside any git checkout"
  fi
  mkdir -p "$home/releases"
  for name in secrets backups; do
    (umask 077; mkdir "$home/$name")
    restrict "$home/$name" && is_private "$home/$name" || {
      rmdir "$home/secrets" "$home/backups" 2>/dev/null || true
      die "access to $home/$name cannot be restricted to this account; no secret was written"
    }
  done
  for name in db_password api_db_password worker_db_password; do new_secret > "$home/secrets/$name"; done
  for name in m10_proof_key m12_proof_key; do head -c 32 /dev/urandom | base64 > "$home/secrets/$name"; done
  # The directory is private. The files are readable because containers run under other user ids.
  chmod 444 "$home"/secrets/*
  require_private
  home_id="$(new_secret | cut -c1-24)"
  printf '%s\n' "PROJECT=$project" "HOME_ID=$home_id" "PORT=$port" "SUBNET=$subnet" "DISPOSABLE=$disposable" > "$home/profile.env"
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
  home_id="$(value_of "$home/profile.env" HOME_ID)"
  [[ -n "$home_id" ]] || die "$home/profile.env has no HOME_ID; it was not written by this version of init"
  mkdir "$home/.lock" 2>/dev/null || die "another command is using $home (remove $home/.lock if it was interrupted)"
  trap leave EXIT; trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM
  require_private
  [[ "$action" != status ]] || return 0
  own_name
  [[ ! -f "$home/restore.env" ]] || discard_restore || die "the remains of an interrupted restore could not be removed"
}
leave() {
  local rc=$?
  trap '' HUP INT TERM; set +e
  ((!restoring)) || discard_restore
  rmdir "$home/.lock"
  exit $rc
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
  printf '%s\n' "HARBOROPS_PROJECT=$project" "HARBOROPS_HOME_ID=$home_id" "HARBOROPS_RELEASE=$2" "HARBOROPS_SOURCE_SHA=$3" \
    "HARBOROPS_DB_VOLUME=$4" "HARBOROPS_KEYS_VOLUME=$5" "HARBOROPS_WEB_PORT=$port" \
    "HARBOROPS_SUBNET=$subnet" "HARBOROPS_SECRETS_DIR=$(native "$home/secrets")" > "$1.new"
  mv "$1.new" "$1"
}
# current.started exists only after the selected release has started successfully. It is removed
# whenever another release is selected, so an earlier success of the same release does not count.
select_release() { rm -f "$home/current.started"; write_env "$home/current.env" "$@"; }

make_volume() { # name [extra label ...]
  local name="$1" label extra=(); shift
  for label in "$@"; do extra+=(--label "$label"); done
  set -- "$name"
  ! docker volume inspect "$1" >/dev/null 2>&1 || die "volume $1 already exists; it was not touched"
  docker volume create --label "$LABEL=$project" --label "$HOME_LABEL=$home_id" \
    --label "$DISPOSABLE_LABEL=$disposable" ${extra[@]+"${extra[@]}"} "$1" >/dev/null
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

check_release() { # everything that must hold before any container of the current release starts
  local dir; dir="$home/releases/$(current HARBOROPS_RELEASE)"
  own_name
  check_secrets
  verify_images "$dir" || die "the release images are not the recorded ones"
  dc --profile '*' config --format json |
    node "$(native "$REPO/deploy/local/check-profile.mjs")" "$(native "$dir")" "$(native "$home/secrets")" ||
    die "the profile was refused"
}

start_current() {
  local dir container state i
  dir="$home/releases/$(current HARBOROPS_RELEASE)"
  check_release
  dc up -d --no-build || { dc logs --tail 20 migrator >&2; die "the services did not start"; }
  container="$(container_of web)"
  for i in $(seq 1 60); do
    state="$(docker inspect -f '{{.State.Health.Status}}' "$container")"
    [[ "$state" != healthy ]] || break
    sleep 2
  done
  verify_current
  migrations > "$dir/migrations.txt.new"
  mv "$dir/migrations.txt.new" "$dir/migrations.txt"
  : > "$home/current.started"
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
  own_name
  make_volume "$project-db-$stamp"
  make_volume "$project-keys-$stamp"
  select_release "$release" "$sha" "$project-db-$stamp" "$project-keys-$stamp"
  record "deploy $release $project-db-$stamp"
  start_current
}

upgrade() {
  require_current
  [[ -f "$home/current.started" ]] ||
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
  } > "$home/previous.env.new"
  mv "$home/previous.env.new" "$home/previous.env"
  select_release "$release" "$sha" "$volume" "$(current HARBOROPS_KEYS_VOLUME)"
  record "upgrade $release $volume backup=$(basename "$backup")"
  start_current
  say "roll back with: deploy.sh rollback --home $home"
}

# Sets applied to the migrations in the current database. A stopped database is started alone,
# without migrator, API or web. Fails when the schema cannot be read.
applied="" database_before=running
read_schema() {
  local id state=absent
  id="$(container_of postgres)"
  [[ -z "$id" ]] || state="$(docker inspect -f '{{.State.Status}}' "$id")"
  case "$state" in
    absent) database_before=absent ;;
    running|restarting) ;;
    *) database_before=stopped ;;
  esac
  if [[ "$database_before" != running ]]; then
    say "the database is not running; starting only the database to read its schema"
    (check_release) || return 1
  fi
  dc up -d --no-build --wait --wait-timeout 120 postgres || return 1
  applied="$(migrations)" && [[ -n "$applied" ]]
}
leave_as_found() { # undo what read_schema started
  case "$database_before" in
    absent) dc --profile '*' down ;;
    stopped) dc stop postgres ;;
  esac
}

rollback() {
  require_current
  [[ -f "$home/previous.env" ]] || die "there is no previous release to return to"
  local volume old_release recorded
  volume="$(current HARBOROPS_DB_VOLUME)"
  old_release="$(value_of "$home/previous.env" HARBOROPS_RELEASE)"
  require_named_volume "$volume"
  verify_images "$home/releases/$old_release" || die "the previous release cannot be started"
  check_secrets
  recorded="$(cat "$home/releases/$old_release/migrations.txt")"
  if ! read_schema; then
    leave_as_found
    die "the schema in volume $volume cannot be read, so it is not known whether anything has to be restored.
No release or data was changed. Correct the cause shown above or in the database log, then repeat the command."
  fi
  if [[ "$applied" == "$recorded" ]]; then
    if ((restore_backup)); then
      leave_as_found
      die "the schema is unchanged since $old_release, so there is nothing to restore: a restore would only
discard what was written after the upgrade. Repeat the command without --restore-backup. Nothing was changed."
    fi
    say "the schema is unchanged; returning to $old_release on the same database"
    dc --profile '*' down
    rm -f "$home/current.started"
    grep '^HARBOROPS_' "$home/previous.env" > "$home/current.env.new"
    mv "$home/current.env.new" "$home/current.env"
  else
    if ((!restore_backup)); then
      leave_as_found
      echo "The schema changed after $old_release (< then, > now):" >&2
      diff <(printf '%s\n' "$recorded") <(printf '%s\n' "$applied") >&2 || true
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

# Every resource of a restore carries the label of its attempt, and restore.env names the attempt
# until it has either been taken into use or removed. This removes an unfinished attempt: when the
# command fails or is interrupted, or at the start of the next command if it was killed.
discard_restore() {
  local attempt ids volume i
  attempt="$(value_of "$home/restore.env" ATTEMPT)"
  [[ "$attempt" == "$home_id"-* ]] || { echo "$home/restore.env does not belong to this deployment home" >&2; return 1; }
  say "removing the unfinished restore $attempt" >&2
  ids="$(docker ps -aq --filter "label=$ATTEMPT_LABEL=$attempt")" || return 1
  [[ -z "$ids" ]] || docker rm -f $ids >/dev/null || return 1
  ids="$(docker network ls -q --filter "label=$ATTEMPT_LABEL=$attempt")" || return 1
  if [[ -n "$ids" ]]; then
    # The migrator container of db-restore.sh has no label. It ends by itself once its database is
    # gone, so wait for it instead of removing something that is not marked.
    for i in $(seq 1 60); do
      [[ "$(docker network inspect -f '{{len .Containers}}' $ids)" != 0 ]] || break
      sleep 1
    done
    docker network rm $ids >/dev/null || return 1
  fi
  ids="$(docker volume ls -q --filter "label=$ATTEMPT_LABEL=$attempt")" || return 1
  for volume in $ids; do
    [[ "$volume" != "$(current HARBOROPS_DB_VOLUME)" && "$volume" != "$(current HARBOROPS_KEYS_VOLUME)" ]] || continue
    docker volume rm "$volume" >/dev/null || return 1
  done
  rm "$home/restore.env"
  restoring=0
}

restore_previous() { # old-release current-volume
  local stamp backup target db keys attempt kind release_dir="$home/releases/$1"
  stamp="$(date -u +%Y%m%d%H%M%S)" target="ho-restore-${project#ho-}"
  db="$project-db-$stamp" keys="$project-keys-$stamp" attempt="$home_id-$stamp"
  backup="$home/backups/$(value_of "$home/previous.env" BACKUP)"
  [[ -d "$backup" ]] || { leave_as_found; die "the pre-upgrade backup $backup is missing; nothing was changed"; }
  for kind in container network; do
    ! docker "$kind" inspect "$target" >/dev/null 2>&1 ||
      { leave_as_found; die "$kind $target exists and does not belong to this restore; nothing was changed"; }
  done
  say "stopping the current release; volume $2 is kept"
  echo "ATTEMPT=$attempt" > "$home/restore.env"
  restoring=1
  dc --profile '*' down
  make_volume "$db" "$RESTORE_LABEL=true" "$ATTEMPT_LABEL=$attempt"
  docker network create --internal --label "$HOME_LABEL=$home_id" --label "$ATTEMPT_LABEL=$attempt" "$target" >/dev/null
  if ! restore_into "$1"; then
    die "the restore failed; the current release and volume $2 are unchanged. Run start to bring it back"
  fi
  docker stop --time 60 "$target" >/dev/null
  docker rm "$target" >/dev/null
  docker network rm "$target" >/dev/null
  # Cookies issued before the rollback must not return with the old data (D-008).
  make_volume "$keys" "$ATTEMPT_LABEL=$attempt"
  select_release "$1" "$(value_of "$home/previous.env" HARBOROPS_SOURCE_SHA)" "$db" "$keys"
  restoring=0
  rm "$home/restore.env"
}

# Uses the variables of restore_previous. Known exception: db-restore.sh (M19) gives the secrets to
# its short-lived migrator container as environment variables, so they are visible to whoever can
# use Docker while that container runs. It has no option to take them from files.
restore_into() { # old-release
  docker run -d --name "$target" --label "$RESTORE_LABEL=true" --label "$HOME_LABEL=$home_id" \
    --label "$ATTEMPT_LABEL=$attempt" --network "$target" --user 70:70 --memory 768m \
    --cap-drop ALL --security-opt no-new-privileges:true --ulimit core=0 \
    -e POSTGRES_PASSWORD_FILE=/run/secrets/db_password -e POSTGRES_USER=harborops -e POSTGRES_DB=harborops \
    -v "$(native "$home/secrets/db_password"):/run/secrets/db_password:ro" \
    -v "$db:/var/lib/postgresql/data" "$project-postgres:$1" >/dev/null &&
  (
    read_file() { tr -d '\r\n' < "$home/secrets/$1"; }
    export RESTORE_DB_PASSWORD HARBOROPS_API_DB_PASSWORD HARBOROPS_WORKER_DB_PASSWORD
    export HARBOROPS_M10_CORRECTION_PROOF_KEY HARBOROPS_M12_EXPORT_PROOF_KEY
    RESTORE_DB_PASSWORD="$(read_file db_password)"
    HARBOROPS_API_DB_PASSWORD="$(read_file api_db_password)"
    HARBOROPS_WORKER_DB_PASSWORD="$(read_file worker_db_password)"
    HARBOROPS_M10_CORRECTION_PROOF_KEY="$(read_file m10_proof_key)"
    HARBOROPS_M12_EXPORT_PROOF_KEY="$(read_file m12_proof_key)"
    bash "$release_dir/recovery/db-restore.sh" --backup "$backup" --target "$target" --network "$target" \
      --expect-sums-sha256 "$(value_of "$home/previous.env" BACKUP_SUMS)" --migrator-image "$project-api:$1" &&
      bash "$release_dir/recovery/db-verify-roles.sh" --target "$target"
  )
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
    rm -f "$home/current.env" "$home/previous.env" "$home/current.started"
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
