#!/usr/bin/env bash
# M22 rehearsal: fresh deployment, hardening checks, upgrade, rollback and teardown of the local
# profile on disposable resources named ho-m22-*. Works on a clone of the committed revision, to
# which it adds rehearsal-only commits: one with an extra migration, one without a schema change
# and one whose migration step fails.
#
#   HARBOROPS_VERIFICATION_ROOT=E:\... rehearse.sh build   images only (heavy; may run on its own)
#   HARBOROPS_VERIFICATION_ROOT=E:\... rehearse.sh run     all checks, then removal of everything
#
# M22_ONLY="L01 U01" runs a selection, to reproduce a finding. A selection is not a rehearsal result.
set -uo pipefail
export MSYS_NO_PATHCONV=1
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
die() { echo "ERROR: $*" >&2; exit 1; }
ROOT="$(cygpath -u "${HARBOROPS_VERIFICATION_ROOT:?}")"
[[ "$(cygpath -m "$ROOT")" == [Ee]:/* ]] || die "verification root must be on E:"
[[ -z "$(git -C "$(cygpath -m "$REPO")" status --porcelain)" ]] || die "clean checkout required"
[[ -f "$REPO/scripts/m19/db-restore.sh" ]] || die "scripts/m19 is required"
SHA="$(git -C "$(cygpath -m "$REPO")" rev-parse HEAD)"
WORK="$ROOT/work-${SHA:0:8}" CLONE="$ROOT/work-${SHA:0:8}/source" HOME_A="$ROOT/work-${SHA:0:8}/home-a" HOME_B="$ROOT/work-${SHA:0:8}/home-b"
HOME_C="$ROOT/work-${SHA:0:8}/home-c" # reserves the project name of A before A is deployed
A=ho-m22-a B=ho-m22-b PORT=5193 SUBNET=172.30.193
mkdir -p "$ROOT/tmp" "$WORK"
export TMPDIR="$ROOT/tmp"; export TMP="$(cygpath -w "$TMPDIR")" TEMP="$(cygpath -w "$TMPDIR")"
g() { git -C "$(cygpath -m "$CLONE")" "$@"; }
at() { g checkout -q "$1"; }
deploy_sh() { local action="$1" home="$2"; shift 2; bash "$CLONE/deploy/local/deploy.sh" "$action" --home "$home" "$@"; }
owned_volumes() { docker volume ls -q --filter "label=ho.harborops.deploy=$1" | LC_ALL=C sort; }

prepare() {
  [[ -d "$CLONE" ]] && return
  git clone -q "$(cygpath -m "$REPO")" "$(cygpath -m "$CLONE")" || die "clone failed"
  g config user.name "M22 rehearsal"; g config user.email rehearsal@localhost
  g config core.autocrlf false
  g checkout -q -B r1 "$SHA"
  g checkout -q -b r2
  cat > "$CLONE/src/HarborOps.Infrastructure/Persistence/Migrations/20991231000000_M22Rehearsal.cs" <<'CS'
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HarborOps.Infrastructure.Persistence.Migrations;

[DbContext(typeof(HarborOpsDbContext))]
[Migration("20991231000000_M22Rehearsal")]
public sealed class M22Rehearsal : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("CREATE TABLE m22_rehearsal (id int PRIMARY KEY, note text NOT NULL);");

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("DROP TABLE m22_rehearsal;");
}
CS
  # The next revision also declares its table, so the earlier release must use its own declaration.
  echo 'table|m22_rehearsal|rls=off|S|-|-' >> "$CLONE/scripts/m19/role-matrix.tsv"
  g add -A; g commit -qm "Rehearsal only: extra migration"
  g checkout -q -b r3
  g commit -q --allow-empty -m "Rehearsal only: no schema change"
  g checkout -q -b r4
  sed -i 's/^  migrator)$/  migrator)\n    refuse "rehearsed migration failure"/' "$CLONE/deploy/local/start.sh"
  g add -A; g commit -qm "Rehearsal only: failing migration step"
  at r1
}

if [[ "${1:-}" == build ]]; then
  prepare
  [[ -f "$HOME_A/profile.env" ]] || deploy_sh init "$HOME_A" --project $A --port $PORT --subnet $SUBNET || exit 1
  [[ -f "$HOME_C/profile.env" ]] || deploy_sh init "$HOME_C" --project $A --port 5195 --subnet 172.30.195 || exit 1
  for revision in ${2:-r1 r2 r3 r4}; do at $revision; deploy_sh build "$HOME_A" || exit 1; done
  at r1
  exit 0
fi
[[ "${1:-}" == run ]] || { sed -n '2,12p' "$0"; exit 2; }
[[ -f "$HOME_A/profile.env" ]] || die "run the build step first"
[[ ! -f "$HOME_A/current.env" && -z "$(owned_volumes $A)$(owned_volumes $B)" ]] || die "an earlier rehearsal is still deployed"

RUN="$ROOT/run-$(date -u +%Y%m%dT%H%M%SZ)-${SHA:0:8}"
mkdir -p "$RUN/logs"
STATE="$(cygpath -m "$WORK/state.json")"
source "$CLONE/scripts/m19/lib.sh"
FAILURES=0
printf '%s\n' "$SHA" > "$RUN/source-sha.txt"
g log --oneline -5 r4 > "$RUN/rehearsal-commits.txt"
docker volume ls -q | LC_ALL=C sort > "$RUN/volumes-before.txt"
docker ps -a --format '{{.Names}}' | LC_ALL=C sort > "$RUN/containers-before.txt"
printf 'id\tresult\tseconds\tdescription\n' > "$RUN/results.tsv"
docker volume create --label ho.m22.bystander=true ho-m22-bystander >/dev/null

check() { # id description function [arguments]; never call this inside a condition
  local id="$1" text="$2" began rc result=PASS; shift 2
  [[ -z "${M22_ONLY:-}" || " $M22_ONLY " == *" $id "* ]] || return 0
  began=$(date +%s)
  ( set -e; "$@" ) > "$RUN/logs/$id.log" 2>&1
  rc=$?
  ((rc == 0)) || { result=FAIL; FAILURES=$((FAILURES + 1)); }
  printf '%s\t%s\t%s\t%s\n' "$id" "$result" "$(($(date +%s) - began))" "$text" | tee -a "$RUN/results.tsv"
  ((rc == 0)) || tail -n 15 "$RUN/logs/$id.log" | cut -c1-300
}
refused() { # expected text, command...
  local text="$1" out; shift
  if out="$("$@" 2>&1)"; then echo "unexpected success: $out"; return 1; fi
  printf '%s\n' "$out"
  grep -qF -- "$text" <<<"$out" || { echo "refused for another reason; expected: $text"; return 1; }
}
cid() { docker ps -a -q --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2"; }
setting() { sed -n "s/^$2=//p" "$1/current.env"; }
hashes() { data_spec "$(cid $A postgres)" harborops harborops | data_hash "$(cid $A postgres)" harborops harborops; }
sql() { psql_in "$(cid $A postgres)" harborops harborops -c "$1"; }
database_privileges() { psql_in "$(cid $A postgres)" harborops harborops < "$CLONE/scripts/m19/sql/database-privileges.sql"; }
journey() { node "$(cygpath -m "$CLONE/scripts/m22/journey.mjs")" "$(cygpath -m "$HOME_A")" "$STATE" "$1"; }
dc_a() { docker compose --env-file "$(cygpath -m "$HOME_A/current.env")" -f "$(cygpath -m "$HOME_A/releases/$(setting "$HOME_A" HARBOROPS_RELEASE)/compose.yaml")" "$@"; }
session_is() { local status; status="$(journey session)"; echo "session status $status"; [[ "$status" == "$1" ]]; }
same_hashes() { hashes > "$WORK/now.tsv"; diff "$WORK/$1" "$WORK/now.tsv" | cut -d'|' -f1,3; diff -q "$WORK/$1" "$WORK/now.tsv" >/dev/null; }

restore_remains() { # containers, networks and volumes of a restore of A
  docker volume ls -q | grep '^ho-restore-m22-a'
  docker ps -a --format '{{.Names}}' | grep '^ho-restore-m22-a'; docker network ls --format '{{.Name}}' | grep '^ho-restore-m22-a'
}
clear_restore() { # harness cleanup, for runs in which a check failed
  docker ps -a --format '{{.Names}}' | { grep '^ho-restore-m22-a' || true; } | xargs -r docker rm -f >/dev/null
  docker network ls --format '{{.Name}}' | { grep '^ho-restore-m22-a' || true; } | xargs -r docker network rm >/dev/null
  return 0
}
finish() {
  local home project
  for project in $A $B; do
    docker ps -aq --filter "label=com.docker.compose.project=$project" | xargs -r docker rm -f >/dev/null
    docker network ls -q --filter "label=com.docker.compose.project=$project" | xargs -r docker network rm >/dev/null
    owned_volumes $project | xargs -r docker volume rm >/dev/null
  done
  clear_restore
  docker rm -f ho-m22-refuse ho-m22-port >/dev/null 2>&1
  docker volume rm ho-m22-bystander >/dev/null 2>&1
  for home in "$HOME_A" "$HOME_B"; do
    [[ -d "$home/releases" ]] || continue
    mkdir -p "$RUN/$(basename "$home")"
    cp -r "$home/releases" "$home/history.tsv" "$RUN/$(basename "$home")/" 2>/dev/null
  done
  [[ -z "${M22_ONLY:-}" ]] || echo "selection=$M22_ONLY" > "$RUN/selection.txt"
  printf 'checks=%s\nfailed=%s\n' "$(($(wc -l < "$RUN/results.tsv") - 1))" "$FAILURES" > "$RUN/summary.txt"
  cat "$RUN/summary.txt"; echo "evidence: $(cygpath -m "$RUN")"
}
trap finish EXIT

builds_pinned() {
  local digest count=0
  for digest in $(grep -ohE 'sha256:[0-9a-f]{64}' "$CLONE/deploy/local/compose.yaml" | sort -u); do
    grep -qhE "^#[0-9]+ \[context [^]]+\] [^ ]+@$digest" "$HOME_A"/releases/"${SHA:0:12}"/build-*.log ||
      { echo "$digest was not used by the build"; return 1; }
    count=$((count + 1))
  done
  echo "pinned base images used: $count"; ((count == 6))
}
hardened() {
  local service id uid
  for service in postgres migrator api web; do
    id="$(cid $A $service)"
    docker inspect -f '{{.Config.User}} ro={{.HostConfig.ReadonlyRootfs}} drop={{.HostConfig.CapDrop}} add={{.HostConfig.CapAdd}} opt={{.HostConfig.SecurityOpt}} priv={{.HostConfig.Privileged}} mem={{.HostConfig.Memory}} cpu={{.HostConfig.NanoCpus}} pids={{.HostConfig.PidsLimit}} log={{.HostConfig.LogConfig}}' "$id" | tee "$WORK/inspect"
    grep -qE '^[1-9][0-9]*:[1-9][0-9]* ro=true drop=\[ALL\] add=(\[\]|<no value>) opt=\[no-new-privileges:true\] priv=false mem=[1-9][0-9]+ cpu=[1-9][0-9]+ pids=[1-9][0-9]+ log=.*max-file:3 max-size:10m\]' "$WORK/inspect"
    docker inspect -f '{{range .HostConfig.Ulimits}}{{.Name}}={{.Soft}}:{{.Hard}} {{end}}' "$id" | tee "$WORK/ulimits"
    grep -q 'core=0:0' "$WORK/ulimits"
    [[ "$service" != migrator ]] || continue   # it has finished; the settings above are the ones it ran with
    docker exec "$id" grep -E '^Max core file size +0 +0 ' /proc/1/limits
    uid="$(docker exec "$id" id -u)"; [[ "$uid" != 0 ]]
    docker exec "$id" grep -E '^(CapEff|NoNewPrivs):' /proc/1/status | tr -d '\t' | tee "$WORK/caps"
    grep -qx 'CapEff:0000000000000000' "$WORK/caps"; grep -qx 'NoNewPrivs:1' "$WORK/caps"
    refused "Read-only file system" docker exec "$id" sh -c 'echo x > /probe'
  done
}
ports() {
  local published address
  published="$(docker ps --filter "label=com.docker.compose.project=$A" --format '{{.Names}} {{.Ports}}' | grep -- '->')"
  echo "$published"
  [[ "$published" == "$A-web-1 127.0.0.1:$PORT->80/tcp" ]]
  for address in $(node -p 'Object.values(require("os").networkInterfaces()).flat().filter(a=>a.family==="IPv4"&&!a.internal).map(a=>a.address).join(" ")'); do
    ! curl --silent --max-time 3 "http://$address:$PORT/" >/dev/null || { echo "reachable on $address"; return 1; }
    echo "not reachable on $address"
  done
}
no_egress() { # every probe has a control that shows the same tool can connect where a route exists
  local probe='exec 3<>/dev/tcp/1.1.1.1/443'
  docker exec "$(cid $A api)" bash -c 'exec 3<>/dev/tcp/postgres/5432'; echo "control: API reaches the database"
  docker exec "$(cid $A postgres)" nc -w 3 -z api 8080; echo "control: nc in the database container reaches the API"
  docker run --rm --name ho-m22-refuse --network ${A}_edge --entrypoint timeout "$A-api:${SHA:0:12}" 10 bash -c "$probe"; echo "control: the same probe connects from the edge network"
  if docker exec "$(cid $A api)" timeout 5 bash -c "$probe"; then echo "API reached the internet"; return 1; fi
  if docker exec "$(cid $A postgres)" timeout 5 nc -w 3 -z 1.1.1.1 443; then echo "database reached the internet"; return 1; fi
  echo "neither the API nor the database connected"
}
secrets_hidden() {
  local id
  : > "$WORK/exposed"
  for id in $(docker ps -aq --filter "label=com.docker.compose.project=$A"); do
    docker inspect "$id" >> "$WORK/exposed"; docker logs "$id" >> "$WORK/exposed" 2>&1
  done
  for id in $(docker images -q --filter "reference=$A-*"); do
    docker image inspect "$id" >> "$WORK/exposed"; docker history --no-trunc "$id" >> "$WORK/exposed"
  done
  # Both containers of the restore were seen: the database and the migrator of db-restore.sh.
  grep -q '"Name": "/ho-restore-m22-a"' "$WORK/during-restore"; grep -q -- '--migrate' "$WORK/during-restore"; cat "$WORK/during-restore" >> "$WORK/exposed"
  cat "$HOME_A"/*.env "$HOME_A"/history.tsv "$HOME_A"/releases/*/*.* "$HOME_A"/backups/*/*.txt "$HOME_A"/backups/*/*.tsv "$HOME_A"/backups/*/*.sql "$RUN"/logs/*.log >> "$WORK/exposed" 2>/dev/null
  grep -q POSTGRES_PASSWORD_FILE "$WORK/exposed"; grep -q "Application started" "$WORK/exposed" # the material was collected
  local name value
  for name in "$HOME_A"/secrets/*; do
    value="$(tr -d '\r\n' < "$name")"; ((${#value} >= 24))
    ! grep -qF -- "$value" "$WORK/exposed" || { echo "$(basename "$name") is visible"; return 1; }
    printf '"x=%s"\n' "$value" > "$WORK/planted"; grep -qF -- "$value" "$WORK/planted" # the search itself works
  done
  rm "$WORK/exposed" "$WORK/planted" "$WORK/during-restore"
}
example_refused() { # start each image directly, bypassing deploy.sh
  local bad="$WORK/bad-secrets" pair
  rm -rf "$bad"; cp -r "$HOME_A/secrets" "$bad"; chmod -R u+w "$bad"
  echo replace-with-a-unique-local-password > "$bad/db_password"
  echo replace-with-a-distinct-api-password > "$bad/api_db_password"
  for pair in postgres:postgres api:api api:migrator; do
    refused "still has its example value" docker run --rm --name ho-m22-refuse --network none --read-only \
      --user 1654:1654 --cap-drop ALL -v "$(cygpath -m "$bad"):/run/secrets:ro" \
      -v "$(cygpath -m "$CLONE/deploy/local/start.sh"):/start.sh:ro" --entrypoint /bin/sh \
      "$A-${pair%:*}:${SHA:0:12}" /start.sh "${pair#*:}"
  done
  rm -rf "$bad"
}
data_survives_restart() {
  hashes > "$WORK/before.tsv"
  deploy_sh stop "$HOME_A"; deploy_sh start "$HOME_A"
  same_hashes before.tsv; session_is 200
}
down_v_keeps_data() { # Compose itself cannot delete the data
  hashes > "$WORK/before.tsv"
  docker compose --env-file "$(cygpath -m "$HOME_A/current.env")" -f "$(cygpath -m "$HOME_A/releases/$(setting "$HOME_A" HARBOROPS_RELEASE)/compose.yaml")" down -v
  docker volume inspect "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)" >/dev/null
  deploy_sh start "$HOME_A"; same_hashes before.tsv
}
worker_profile() {
  local file env i id
  env="$(cygpath -m "$HOME_A/current.env")" file="$(cygpath -m "$HOME_A/releases/${SHA:0:12}/compose.yaml")"
  [[ -z "$(cid $A worker)" ]]
  docker compose --env-file "$env" -f "$file" --profile worker up -d --no-build worker
  for i in $(seq 1 30); do
    id="$(cid $A worker)"; [[ "$(docker inspect -f '{{.State.Health.Status}}' "$id")" != healthy ]] || break; sleep 2
  done
  docker inspect -f '{{.State.Health.Status}} {{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}' "$id" | tee "$WORK/worker"
  grep -qx 'healthy 1654:1654 true \[ALL\]' "$WORK/worker"
  docker compose --env-file "$env" -f "$file" --profile worker rm -sf worker
}
idle_cleanup() { # what the cleanup removes is verified by the M13 tests; here only that the profile leaves it on
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$(cid $A api)" | tr -d '\r' | grep -x 'M13__EnableIdleCleanup=true'
}
upgrade_schema() {
  hashes > "$WORK/before.tsv"; sql 'SELECT "MigrationId" FROM "__EFMigrationsHistory" ORDER BY 1' > "$WORK/schema-before.txt"
  setting "$HOME_A" HARBOROPS_DB_VOLUME > "$WORK/volume-1"
  database_privileges > "$WORK/privileges-before.txt"; [[ -s "$WORK/privileges-before.txt" ]]
  at r2; deploy_sh upgrade "$HOME_A"
  sql "SELECT count(*) FROM m22_rehearsal"
  [[ "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)" == "$(cat "$WORK/volume-1")" ]]
  hashes | grep -vE '^public\.(m22_rehearsal|"__EFMigrationsHistory")\|' > "$WORK/now.tsv"
  grep -vF '"__EFMigrationsHistory"' "$WORK/before.tsv" | diff - "$WORK/now.tsv"
  session_is 200
  sql "INSERT INTO m22_rehearsal VALUES (1,'written after the upgrade')"
  journey port
  hashes > "$WORK/after-upgrade.tsv"
  owned_volumes $A > "$WORK/volumes-upgraded"
}
unchanged_by() { # command that must be refused without effect
  local text="$1" before after; shift
  before="$(docker ps -q --no-trunc --filter "label=com.docker.compose.project=$A" | sort; cat "$HOME_A/current.env"; owned_volumes $A)"
  refused "$text" "$@"
  after="$(docker ps -q --no-trunc --filter "label=com.docker.compose.project=$A" | sort; cat "$HOME_A/current.env"; owned_volumes $A)"
  [[ "$before" == "$after" ]]
}
tampered_backup() {
  cp "$HOME_A/previous.env" "$WORK/previous.good"
  sed -i 's/^BACKUP_SUMS=.*/BACKUP_SUMS=0000000000000000000000000000000000000000000000000000000000000000/' "$HOME_A/previous.env"
  refused "the restore failed" deploy_sh rollback "$HOME_A" --restore-backup --volume "$(cat "$WORK/volume-1")"
  cp "$WORK/previous.good" "$HOME_A/previous.env"
  [[ "$(owned_volumes $A | wc -l)" == 2 ]]
  deploy_sh start "$HOME_A"; same_hashes after-upgrade.tsv
}
restoring() { docker ps -q --filter network=ho-restore-m22-a | wc -l; } # containers of a running restore
interrupted() { # signal containers: 1 stops a restore while loading, 2 while the roles are provisioned
  local pid i
  set -m
  deploy_sh rollback "$HOME_A" --restore-backup --volume "$(cat "$WORK/volume-1")" & pid=$!
  set +m
  for i in $(seq 1 600); do
    (($(restoring) < $2)) || break
    kill -0 $pid 2>/dev/null || break; sleep 0.1
  done
  i="$(restoring)"; echo "containers of the restore when stopped: $i"; ((i >= $2))
  kill -"$1" -- -$pid; wait $pid || true
  sleep 3; echo "stopped with $1; remains:"; restore_remains || true
  [[ "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)" == "$(cat "$WORK/volume-1")" ]]
}
interrupted_softly() { # the script cleans up after itself and the upgraded release returns
  interrupted TERM "$1"
  for i in $(seq 1 90); do [[ -d "$HOME_A/.lock" ]] || break; sleep 1; done
  [[ -z "$(restore_remains)" && ! -d "$HOME_A/.lock" ]]
  [[ "$(owned_volumes $A)" == "$(cat "$WORK/volumes-upgraded")" ]]
  deploy_sh start "$HOME_A"; same_hashes after-upgrade.tsv
}
interrupted_hard() { # no cleanup is possible; the next command has to deal with what is left
  interrupted KILL 1
  rmdir "$HOME_A/.lock"
}
rollback_schema() {
  # Records the configuration of every container of the restore. Containers end while they are being
  # read, so the sampler ignores errors; that it lived until the end is checked below.
  ( set +e; while :; do
      for id in $(docker ps -q --filter network=ho-restore-m22-a); do docker inspect "$id" 2>/dev/null; done; sleep 0.3
    done > "$WORK/during-restore" ) & local sampler=$!
  trap "kill $sampler 2>/dev/null || true" EXIT
  deploy_sh rollback "$HOME_A" --restore-backup --volume "$(cat "$WORK/volume-1")"
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "${SHA:0:12}" ]]
  sql 'SELECT "MigrationId" FROM "__EFMigrationsHistory" ORDER BY 1' | diff "$WORK/schema-before.txt" -
  same_hashes before.tsv
  mkdir -p "$RUN/restored-data"; cp "$WORK/before.tsv" "$RUN/restored-data/before-upgrade.tsv"; cp "$WORK/now.tsv" "$RUN/restored-data/after-restore.tsv"
  awk -F'|' '{ rows += $3 } END { print "tables compared: " NR ", rows: " rows; exit !rows }' "$WORK/now.tsv"
  # Roles were provisioned on the restored volume before the API connected.
  database_privileges | diff "$WORK/privileges-before.txt" -
  local migrator api
  migrator="$(docker inspect -f '{{.State.ExitCode}} {{.State.FinishedAt}}' "$(cid $A migrator)")"; api="$(docker inspect -f '{{.State.StartedAt}}' "$(cid $A api)")"
  echo "migrator $migrator, API started $api"; [[ "$migrator" == "0 "* && "${migrator#0 }" < "$api" ]]
  [[ -z "$(restore_remains)" ]]
  owned_volumes $A | tee "$WORK/volumes-restored"
  # The two volumes of the deployment and the two of the restore; nothing from an interrupted attempt.
  [[ "$(wc -l < "$WORK/volumes-restored")" == 4 ]]
  kill -0 $sampler || { echo "the sampler ended early, so the secret check would be incomplete"; return 1; }
}
second_release() { # settle on r2, whatever an earlier check left behind
  clear_restore; rmdir "$HOME_A/.lock" 2>/dev/null || true
  deploy_sh start "$HOME_A"
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "$(g rev-parse --short=12 r2)" ]] ||
    deploy_sh rollback "$HOME_A" --volume "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "$(g rev-parse --short=12 r2)" ]]
}
stopped_rollback() { # F1: the schema did not change, so later writes must survive although the database is stopped
  local volume; second_release; volume="$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  at r3; deploy_sh upgrade "$HOME_A"
  sql "INSERT INTO m22_rehearsal VALUES (3,'written before the stop')"
  hashes > "$WORK/newest.tsv"
  deploy_sh stop "$HOME_A"
  deploy_sh rollback "$HOME_A" --volume "$volume"
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "$(g rev-parse --short=12 r2)" && "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)" == "$volume" ]]
  same_hashes newest.tsv
}
restore_not_accepted() { # F1: without a schema change --restore-backup is refused, running or stopped
  local volume; second_release; volume="$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  at r3; deploy_sh upgrade "$HOME_A"
  sql "INSERT INTO m22_rehearsal VALUES (4,'written before the refusal')"
  hashes > "$WORK/newest.tsv"
  deploy_sh stop "$HOME_A"
  refused "schema is unchanged" deploy_sh rollback "$HOME_A" --restore-backup --volume "$volume"
  [[ -z "$(docker ps -q --filter "label=com.docker.compose.project=$A")" ]]  # stopped again after the refusal
  deploy_sh start "$HOME_A"
  unchanged_by "schema is unchanged" deploy_sh rollback "$HOME_A" --restore-backup --volume "$volume"
  same_hashes newest.tsv
}
unreadable_rollback() { # F1: a database that cannot be started is a reason to stop, not to restore
  local volume image; second_release; volume="$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  at r3; deploy_sh upgrade "$HOME_A"; hashes > "$WORK/newest.tsv"
  deploy_sh teardown "$HOME_A"
  image="$A-postgres:$(setting "$HOME_A" HARBOROPS_RELEASE)"
  docker tag "$image" "$A-postgres:hidden"; docker image rm "$image" >/dev/null
  refused "cannot be read" deploy_sh rollback "$HOME_A" --volume "$volume" > "$WORK/unreadable" || { cat "$WORK/unreadable"; docker tag "$A-postgres:hidden" "$image"; return 1; }
  cat "$WORK/unreadable"
  if grep -q -- "Repeat the command with --restore-backup" "$WORK/unreadable"; then docker tag "$A-postgres:hidden" "$image"; return 1; fi
  refused "cannot be read" deploy_sh rollback "$HOME_A" --restore-backup --volume "$volume" || { docker tag "$A-postgres:hidden" "$image"; return 1; }
  docker tag "$A-postgres:hidden" "$image"; docker image rm "$A-postgres:hidden" >/dev/null
  deploy_sh start "$HOME_A"; same_hashes newest.tsv
}
failed_repeat() { # F11: r3 started once, was rolled back, and fails when it is installed again
  second_release; hashes > "$WORK/before.tsv"
  at r3; deploy_sh upgrade "$HOME_A"; second_release
  deploy_sh stop "$HOME_A"
  dc_a rm -sf web
  docker run -d --name ho-m22-port -p "127.0.0.1:$PORT:80" --entrypoint sleep "$A-web:${SHA:0:12}" 900 >/dev/null
  dc_a up -d --no-build postgres
  refused "the services did not start" deploy_sh upgrade "$HOME_A"
  [[ "$(docker inspect -f '{{.State.Running}}' ho-m22-port)" == true ]]
  docker rm -f ho-m22-port >/dev/null
  cp "$HOME_A/previous.env" "$WORK/previous.good"
  at r4; refused "never started successfully" deploy_sh upgrade "$HOME_A"
  diff "$WORK/previous.good" "$HOME_A/previous.env"
  deploy_sh rollback "$HOME_A" --volume "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "$(g rev-parse --short=12 r2)" ]]; same_hashes before.tsv
}
failed_backup() { # the backup step fails: the release in use has to be running afterwards
  local script; second_release; hashes > "$WORK/before.tsv"
  script="$HOME_A/releases/$(setting "$HOME_A" HARBOROPS_RELEASE)/recovery/db-backup.sh"
  cp "$script" "$WORK/db-backup.good"; printf 'echo rehearsed backup failure >&2; exit 1\n' > "$script"
  at r3; refused "the previous release was started again" deploy_sh upgrade "$HOME_A" || { cp "$WORK/db-backup.good" "$script"; return 1; }
  cp "$WORK/db-backup.good" "$script"
  local i; for i in $(seq 1 30); do [[ "$(docker inspect -f '{{.State.Health.Status}}' "$(cid $A web)")" != healthy ]] || break; sleep 2; done
  deploy_sh verify "$HOME_A"; same_hashes before.tsv
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "$(g rev-parse --short=12 r2)" ]]
}
second_home() { # F5: another home that chose the same project name before this one was deployed
  at r1; local action
  for action in deploy build stop teardown; do unchanged_by "in use" deploy_sh $action "$HOME_C"; done
  [[ ! -f "$HOME_C/current.env" ]]
}
upgraded_volume_kept() { # read the kept volume with a separate, unpublished database container
  local volume rows; volume="$(cat "$WORK/volume-1")"
  [[ "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)" != "$volume" ]]
  docker run -d --name ho-m22-refuse --network none --user 70:70 -v "$volume:/var/lib/postgresql/data" "$A-postgres:${SHA:0:12}" >/dev/null
  wait_ready ho-m22-refuse harborops harborops
  data_spec ho-m22-refuse harborops harborops | data_hash ho-m22-refuse harborops harborops > "$WORK/kept.tsv"
  docker stop ho-m22-refuse >/dev/null; docker rm ho-m22-refuse >/dev/null
  diff "$WORK/after-upgrade.tsv" "$WORK/kept.tsv" && echo "kept volume matches the upgraded database"
}
second_cycle() { # repeat the upgrade, then move on without a schema change and return
  at r2; deploy_sh upgrade "$HOME_A"
  [[ "$(sql 'SELECT count(*) FROM m22_rehearsal')" == 0 ]]
  at r3; deploy_sh upgrade "$HOME_A"
  sql "INSERT INTO m22_rehearsal VALUES (2,'written on the newest release')"
  hashes > "$WORK/newest.tsv"
  local volume; volume="$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  deploy_sh rollback "$HOME_A" --volume "$volume"
  [[ "$(setting "$HOME_A" HARBOROPS_RELEASE)" == "$(g rev-parse --short=12 r2)" && "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)" == "$volume" ]]
  same_hashes newest.tsv
}
failed_upgrade() {
  hashes > "$WORK/before.tsv"
  at r4; refused "the services did not start" deploy_sh upgrade "$HOME_A"
  at r3; refused "never started successfully" deploy_sh upgrade "$HOME_A"
  deploy_sh rollback "$HOME_A" --volume "$(setting "$HOME_A" HARBOROPS_DB_VOLUME)"
  same_hashes before.tsv
}
teardown_keeps() {
  owned_volumes $A > "$WORK/volumes"
  hashes > "$WORK/before.tsv"
  deploy_sh teardown "$HOME_A"
  owned_volumes $A | diff "$WORK/volumes" -
  [[ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$A")" ]]
  sed -i "s/$PORT/5194/" "$HOME_A/profile.env" "$HOME_A/current.env"
  sed -i "s/$SUBNET/172.30.194/" "$HOME_A/profile.env" "$HOME_A/current.env"
  deploy_sh start "$HOME_A"; same_hashes before.tsv
}
teardown_named() {
  local arguments=() volume
  while read -r volume; do arguments+=(--volume "$volume"); done < "$WORK/volumes"
  deploy_sh teardown "$HOME_A" --images "${arguments[@]}"
  [[ -z "$(owned_volumes $A)" && ! -f "$HOME_A/current.env" ]]
  [[ -z "$(docker images -q --filter "reference=$A-*")" ]]
  docker volume inspect ho-m22-bystander >/dev/null
}
disposable_cycle() { # a second environment whose first deployment fails, then succeeds, removed without naming anything
  at r4
  deploy_sh init "$HOME_B" --project $B --port $PORT --subnet $SUBNET --disposable
  refused "the services did not start" deploy_sh deploy "$HOME_B"
  deploy_sh teardown "$HOME_B"
  at r1; deploy_sh deploy "$HOME_B"
  [[ "$(psql_in "$(cid $B postgres)" harborops harborops -c 'SELECT count(*) FROM users')" == 0 ]]
  deploy_sh teardown "$HOME_B" --images
  [[ -z "$(owned_volumes $B)$(docker images -q --filter "reference=$B-*")$(docker ps -aq --filter "label=com.docker.compose.project=$B")" ]]
}
no_leftovers() {
  docker volume rm ho-m22-bystander >/dev/null
  docker volume ls -q | LC_ALL=C sort | comm -13 "$RUN/volumes-before.txt" - | grep -E '^ho-m22' && return 1
  docker ps -a --format '{{.Names}}' | grep -E '^ho-(m22|restore)' && return 1
  docker network ls --format '{{.Name}}' | grep -E '^ho-(m22|restore)' && return 1
  comm -23 "$RUN/volumes-before.txt" <(docker volume ls -q | LC_ALL=C sort) | grep '^harborops' && return 1
  return 0
}

at r1
check L01 "fresh deployment from an empty home starts, migrates and answers" deploy_sh deploy "$HOME_A"
check L02 "every pinned base image digest was the one built from" builds_pinned
check L03 "containers run unprivileged, read-only, without capabilities and with limits" hardened
check L04 "one port, loopback only" ports
check L05 "database and API have no outbound route" no_egress
check L06 "sign-in and a tenant write work through the published port" journey seed
check L07 "a port can be created" journey port
check L08 "images refuse example secrets when started directly" example_refused
check L09 "a second deploy into the same home is refused" unchanged_by "already deployed" deploy_sh deploy "$HOME_A"
check L10 "stop and start keep every row and the session" data_survives_restart
check L11 "compose down -v cannot delete the data" down_v_keeps_data
check L12 "the opt-in worker is off by default and runs hardened when requested" worker_profile
check L14 "removal of expired report snapshots is enabled in the running API" idle_cleanup
check U01 "upgrade with a schema change keeps existing rows and the session" upgrade_schema
check R01 "rollback without the volume name is refused" unchanged_by "repeat the command with --volume" deploy_sh rollback "$HOME_A"
check R02 "rollback naming another volume is refused" unchanged_by "repeat the command with --volume" deploy_sh rollback "$HOME_A" --volume ho-m22-bystander
check R03 "rollback across a schema change needs the restore acknowledged" unchanged_by "Repeat the command with --restore-backup" deploy_sh rollback "$HOME_A" --volume "$(cat "$WORK/volume-1")"
check R04 "a backup that fails its recorded hash is refused and the release returns" tampered_backup
check R08 "a restore stopped by a signal cleans up and the upgraded release returns" interrupted_softly 1
check R13 "the same while the restored roles are provisioned" interrupted_softly 2
check R09 "a restore that is killed leaves the upgraded volume in place" interrupted_hard
check R05 "after the killed attempt, rollback restores the earlier schema and every pre-upgrade row" rollback_schema
check R06 "the upgraded volume still holds everything written after the upgrade" upgraded_volume_kept
check R07 "a session from before the rollback is rejected" session_is 401
check U02 "repeated upgrade, then rollback without a schema change keeps newer rows" second_cycle
check R10 "a stopped database with an unchanged schema is rolled back in place and keeps later writes" stopped_rollback
check R12 "a restore is refused when the schema is unchanged, stopped or running" restore_not_accepted
check R11 "a database that cannot be read stops the rollback without offering a restore" unreadable_rollback
check U04 "a failed backup leaves the release in use running" failed_backup
check U05 "a release that worked before and now fails does not cost the way back" failed_repeat
check U03 "a failed upgrade is contained and rolled back without data loss" failed_upgrade
check L13 "a second home with the same project name cannot touch the running one" second_home
check S01 "no secret in container or image metadata, logs, release records or any container of a restore" secrets_hidden
check T01 "teardown keeps data that is not disposable, and start brings it back on another port" teardown_keeps
check T02 "teardown naming a foreign volume removes nothing" unchanged_by "does not belong to" deploy_sh teardown "$HOME_A" --volume ho-m22-bystander
check T03 "teardown with every volume named removes this project only" teardown_named
check T04 "a failed first deployment is removed and repeated, and a disposable environment goes completely" disposable_cycle
check T05 "nothing is left behind and no retained volume is missing" no_leftovers
((FAILURES == 0))
