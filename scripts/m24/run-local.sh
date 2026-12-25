#!/usr/bin/env bash
# Disposable local M24 verification: dataset, demonstration scenarios D01-D06 and automated accessibility.
#   HARBOROPS_VERIFICATION_ROOT=E:/HarborOps-Verification/g24 bash scripts/m24/run-local.sh RUN_NAME stage...
# Stages: unit load repeat scenarios accessibility release recovery seal
#   load           build the stack, prove the loader refuses it once loaded, load and verify the dataset
#   repeat         destroy the stack, load again and compare the state hash with the first load
#   scenarios      D01-D05 in English and Turkish in every engine
#   accessibility  checker controls, then every signed-in role and main state in every engine
#   release        the existing signed-out final accessibility specification
#   recovery       D06; needs the M19 recovery scripts
# HARBOROPS_M24_COMBINED=1 states that the combined branch is under test: the route map checks of D04 run and a
# missing recovery toolkit is a failure. Without it both are recorded as AWAITING, never as passed.
# HARBOROPS_M24_ENGINES narrows the engines and HARBOROPS_M24_GREP the cases; both mark the run as targeted.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
root="${HARBOROPS_VERIFICATION_ROOT:-}"
case "$root" in [Ee]:/*/g24) ;; *) echo "E: verification root ending in /g24 required (forward slashes)" >&2; exit 2 ;; esac
run="${1:-}"; shift || true
[[ "$run" =~ ^[a-z0-9-]{1,40}$ ]] || { echo "A run name is required" >&2; exit 2; }
(($#)) || { echo "At least one stage is required" >&2; exit 2; }
repo="$(pwd -W)"
sha="$(git rev-parse HEAD)"
dirty=""; [[ -z "$(git status --porcelain)" ]] || dirty="-dirty"
targeted=""; [[ -z "${HARBOROPS_M24_ENGINES:-}${HARBOROPS_M24_GREP:-}" ]] || targeted=" targeted"
evidence="$root/runs/$run-${sha:0:12}$dirty"
private="$root/private/$run"
mkdir -p "$evidence" "$root/tmp" "$root/cache/npm" "$private"
export TMPDIR="$root/tmp" TMP="$root/tmp" TEMP="$root/tmp" npm_config_cache="$root/cache/npm"
export HARBOROPS_SOURCE_SHA="$sha" HARBOROPS_M24_WEB_DOCKERFILE="$private/web.Dockerfile"
project=ho-m24 base=http://localhost:5224
compose_file="$repo/compose.m24.verify.yaml"
browser_image=mcr.microsoft.com/playwright:v1.64.1-noble
engines="${HARBOROPS_M24_ENGINES:-chromium firefox webkit}"
lock=/e/HarborOps-Verification/program/locks/heavy
have_lock=0 stack_started=0 control_pid="" overall=0

take_lock() {
  [[ "$have_lock" == 1 ]] && return 0
  until mkdir "$lock" 2>/dev/null; do sleep 30; done
  have_lock=1
  echo "ho-m24 $(date -Iseconds) $1" > "$lock/holder"
  echo "$(date -Iseconds) lock taken for $1"
}
drop_lock() {
  [[ "$have_lock" == 1 ]] || return 0
  rm -f "$lock/holder"; rmdir "$lock" || true
  have_lock=0
  echo "$(date -Iseconds) lock released"
}
# Functions run by step execute with errexit off, so each of their commands needs its own check.
step() {
  local label="$1" rc=0 start=$SECONDS; shift
  echo "$(date -Iseconds) start $label"
  "$@" > "$evidence/$label.log" 2>&1 || rc=$?
  [[ "$rc" == 0 ]] || overall=1
  printf '%s\t%s\t%s\t%s%s%s\n' "$label" "$rc" "$((SECONDS-start))" "$sha" "$dirty" "$targeted" >> "$evidence/stages.tsv"
  echo "$(date -Iseconds) end $label exit=$rc seconds=$((SECONDS-start))"
  return "$rc"
}
awaiting() { printf '%s\tAWAITING\t0\t%s\t%s\n' "$1" "$sha$dirty" "$2" >> "$evidence/stages.tsv"; echo "AWAITING $1: $2"; }
compose() { docker compose -p "$project" -f "$compose_file" "$@"; }
stop_control() { [[ -z "$control_pid" ]] || { kill "$control_pid" 2>/dev/null || true; wait "$control_pid" 2>/dev/null || true; control_pid=""; }; }
remove_restore() {
  docker rm -f ho-m24-restore-api ho-m24-restore >/dev/null 2>&1 || true
  docker volume rm ho-m24-restore-data >/dev/null 2>&1 || true
}
remove_stack() {
  stop_control
  [[ "$stack_started" == 1 ]] || return 0
  remove_restore
  compose down --volumes --remove-orphans >> "$evidence/compose-down.log" 2>&1 || true
  stack_started=0
}
cleanup() {
  local rc=$?; trap - EXIT INT TERM
  if [[ "$stack_started" == 1 ]]; then compose logs --no-color --timestamps > "$evidence/compose.log" 2>&1 || true; fi
  remove_stack; rm -rf "$private"; drop_lock
  echo "runner exit $rc"; exit "$rc"
}
trap cleanup EXIT INT TERM

random() { node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString(process.argv[1]))' "$1"; }
export HARBOROPS_DB_PASSWORD="$(random hex)" HARBOROPS_API_DB_PASSWORD="$(random hex)" HARBOROPS_WORKER_DB_PASSWORD="$(random hex)"
export HARBOROPS_M10_CORRECTION_PROOF_KEY="$(random base64)" HARBOROPS_M12_EXPORT_PROOF_KEY="$(random base64)"

prepare_web() {
  # The product image leaves the incident interface out, so the same Dockerfile is built with it switched on.
  sed '/^RUN npm run build/i ENV VITE_M18_ENABLED=true' web/Dockerfile > "$HARBOROPS_M24_WEB_DOCKERFILE"
  grep -q '^ENV VITE_M18_ENABLED=true$' "$HARBOROPS_M24_WEB_DOCKERFILE"
}
up() {
  prepare_web || return 1
  [[ -z "$(docker volume ls -q --filter "label=com.docker.compose.project=$project")" ]] || { echo "volumes of an earlier run exist"; return 1; }
  stack_started=1
  compose up -d --build --wait --wait-timeout 300
}
# Restarting the API resets its in-memory request limits.
restart_api() {
  compose restart api || return 1
  for _ in $(seq 1 60); do
    docker exec "$project-web-1" wget -q -O /dev/null http://127.0.0.1/api/v1/system/baseline && return 0
    sleep 1
  done
  return 1
}
load() {
  HARBOROPS_M24_ALLOW_DISPOSABLE_LOAD="$1" HARBOROPS_M24_PROJECT="$project" HARBOROPS_M24_COMPOSE="$compose_file" \
    HARBOROPS_M24_BASE_URL="$base" HARBOROPS_M24_FIXTURE="$2" HARBOROPS_M24_REPORT="$3" node scripts/m24/load-dataset.mjs
}
refused() {
  local output; output="$(load "$@" 2>&1)" && { echo "the loader accepted a stack it must refuse"; return 1; }
  grep "Refusing to load the demonstration dataset" <<< "$output"
}
start_control() {
  [[ -z "$control_pid" ]] || return 0
  rm -rf "$private/control"; mkdir -p "$private/control"
  node scripts/m24/stack-control.mjs "$project" "$compose_file" "$private/control" > "$evidence/control.log" 2>&1 &
  control_pid=$!
  for _ in $(seq 1 50); do [[ -f "$private/control/ready" ]] && return 0; sleep 0.2; done
  return 1
}
ensure_loaded() { [[ -f "$private/fixture.json" ]] || { echo "Run the load stage first" >&2; overall=1; return 1; }; }

# $1 output name, $2 engine, $3 configuration, remaining arguments: specification files
browser() {
  local name="$1" engine="$2" config="$3" rc=0; shift 3
  mkdir -p "$evidence/reports" "$evidence/a11y/$engine" "$evidence/artifacts/$name"
  docker run --rm --name ho-m24-browser --ipc=host --memory 4g --network "container:$project-web-1" \
    -v "$repo:/repo:ro" -w /repo/tests/browser -v "$private:/m24-private" -v "$evidence:/evidence" \
    -e HARBOROPS_BROWSER_BASE_URL=http://localhost -e HARBOROPS_M24_FIXTURE=/m24-private/fixture.json \
    -e HARBOROPS_M24_STATE_DIR="/m24-private/state-$engine" -e HARBOROPS_M24_CONTROL_DIR=/m24-private/control \
    -e HARBOROPS_M24_A11Y_DIR="/evidence/a11y/$engine" -e HARBOROPS_M24_ARTIFACTS="/evidence/artifacts/$name" \
    -e HARBOROPS_M24_JSON_REPORT="/evidence/reports/$name.json" -e HARBOROPS_M24_COMBINED \
    -e PLAYWRIGHT_JSON_OUTPUT_NAME="/evidence/reports/$name.json" \
    "$browser_image" node node_modules/@playwright/test/cli.js test -c "$config" --project="$engine" "$@" || rc=1
  # Zero cases, a skip or a flaky case is a failure, whatever the exit code was.
  node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1])).stats;
    console.log(process.argv[2]+": passed="+s.expected+" failed="+s.unexpected+" flaky="+s.flaky+" skipped="+s.skipped);
    process.exit(s.expected>0&&!s.unexpected&&!s.flaky&&!s.skipped?0:1)' "$evidence/reports/$name.json" "$name" || rc=1
  return "$rc"
}
dependencies() {
  [[ -f tests/browser/node_modules/@playwright/test/cli.js ]] ||
    docker run --rm --name ho-m24-deps --memory 4g -v "$repo:/repo" -v "$root/cache/npm:/npm" -e npm_config_cache=/npm \
      -w /repo/tests/browser "$browser_image" npm ci --no-audit --no-fund --prefer-offline
}

stage_unit() { step unit node --test scripts/m24/tests/*.test.mjs; }
stage_load() {
  take_lock load
  step up up || return 1
  step refuse-without-opt-in refused 0 "$private/refused.json" "$evidence/refused-report.json" || return 1
  step load load 1 "$private/fixture.json" "$evidence/dataset-report-1.json" || return 1
  step refuse-second-load refused 1 "$private/second.json" "$evidence/refused-report.json" || return 1
}
stage_repeat() {
  take_lock repeat
  remove_stack; rm -f "$private/fixture.json"
  step repeat-up up || return 1
  step repeat-load load 1 "$private/fixture.json" "$evidence/dataset-report-2.json" || return 1
  step repeat-compare node -e 'const f=require("node:fs"),[a,b]=process.argv.slice(1).map(x=>JSON.parse(f.readFileSync(x)));
    for (const k of ["contentSha256","stateSha256"]) { console.log(k,a[k],b[k]); if (!a[k]||a[k]!==b[k]) process.exit(1); }' \
    "$evidence/dataset-report-1.json" "$evidence/dataset-report-2.json"
}
each_engine() {
  local label="$1" engine; shift
  ensure_loaded || return 1
  for engine in $engines; do
    take_lock "$label $engine"
    [[ -n "$control_pid" ]] || { start_control || { overall=1; return 1; }; }
    step "$label-$engine-api" restart_api || return 1
    step "$label-$engine" browser "$label-$engine" "$engine" "$@" || true
    drop_lock
  done
}
stage_scenarios() {
  take_lock scenarios; step browser-dependencies dependencies || return 1
  local filter=(); [[ -z "${HARBOROPS_M24_GREP:-}" ]] || filter=(--grep "$HARBOROPS_M24_GREP")
  each_engine scenarios playwright.m24.config.mjs scenarios "${filter[@]}"
  [[ "${HARBOROPS_M24_COMBINED:-}" == 1 ]] || awaiting D04-route-map "the M14 route map is not on this branch"
}
stage_accessibility() {
  take_lock accessibility; step browser-dependencies dependencies || return 1
  local filter=(); [[ -z "${HARBOROPS_M24_GREP:-}" ]] || filter=(--grep "$HARBOROPS_M24_GREP")
  each_engine accessibility playwright.m24.config.mjs checker-controls accessibility "${filter[@]}"
}
stage_release() {
  take_lock release; step browser-dependencies dependencies || return 1
  each_engine release playwright.release.config.mjs --reporter=list,json --output=/tmp/release
}

# D06. Runs on an untouched load, so the tracked expected state is the reference for both databases.
recovery_restore() {
  local scripts="$1" backup
  bash "$scripts/db-backup.sh" --container "$project-postgres-1" --out "$private/backups" || return 1
  backup="$(find "$private/backups" -mindepth 1 -maxdepth 1 -type d | sort | tail -1)"
  [[ -n "$backup" ]] || { echo "no backup was written"; return 1; }
  RESTORE_DB_PASSWORD="$HARBOROPS_DB_PASSWORD" bash "$scripts/db-restore.sh" --backup "$backup" --target ho-m24-restore --create \
    --image ho-m24-postgres:16.15-rootless --network "${project}_internal" \
    --expect-sums-sha256 "$(sha256sum "$backup/SHA256SUMS" | cut -d' ' -f1)" --migrator-image "$project-api" || return 1
  bash "$scripts/db-verify.sh" --backup "$backup" --target ho-m24-restore || return 1
  cp "$backup/data.tsv" "$backup/migrations.txt" "$backup/manifest.txt" "$backup/SHA256SUMS" "$evidence/recovery/"
}
recovery_api() {
  docker run -d --name ho-m24-restore-api --label harborops.m24=disposable --memory 2g --network "${project}_internal" \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true -p 127.0.0.1:5225:8080 \
    -e Identity__AllowInsecureLoopbackHttp=true -e Identity__TrustedLocalHttpPeers=172.30.224.1 -e Identity__KeyRingPath=/tmp/keys \
    -e ConnectionStrings__HarborOps="Host=ho-m24-restore;Port=5432;Database=harborops;Username=harborops_api;Password=$HARBOROPS_API_DB_PASSWORD" \
    -e Cors__AllowedOrigins__0=http://localhost:5225 -e M10CorrectionProof__Key="$HARBOROPS_M10_CORRECTION_PROOF_KEY" \
    -e M12ExportProof__Key="$HARBOROPS_M12_EXPORT_PROOF_KEY" "$project-api" || return 1
  for _ in $(seq 1 60); do curl -fsS -o /dev/null http://localhost:5225/health/ready && return 0; sleep 1; done
  docker logs ho-m24-restore-api; return 1
}
stage_recovery() {
  local scripts="${HARBOROPS_M24_RECOVERY_SCRIPTS:-scripts/m19}"
  if [[ ! -f "$scripts/db-restore.sh" ]]; then
    awaiting D06 "the M19 recovery toolkit is not on this branch"
    [[ "${HARBOROPS_M24_COMBINED:-}" != 1 ]] || { overall=1; return 1; }
    return 0
  fi
  [[ "$scripts" == scripts/m19 ]] || targeted=" rehearsal-with-external-recovery-scripts"
  ensure_loaded || return 1
  take_lock recovery
  mkdir -p "$evidence/recovery"
  step recovery-reference node scripts/m24/verify-state.mjs "$private/fixture.json" "$base" "$evidence/recovery/state-before.json" || return 1
  step recovery-restore recovery_restore "$scripts" || return 1
  step recovery-api recovery_api || return 1
  step recovery-state node scripts/m24/verify-state.mjs "$private/fixture.json" http://localhost:5225 "$evidence/recovery/state-restored.json" || true
  remove_restore
}
stage_seal() {
  [[ "$stack_started" != 1 ]] || compose logs --no-color --timestamps > "$evidence/compose.log" 2>&1 || true
  remove_stack
  (cd "$evidence" && find . -type f ! -name manifest.sha256 -print0 | sort -z | xargs -0 sha256sum > manifest.sha256)
  mkdir -p "$root/archives"
  local name; name="$(basename "$evidence").tar.gz"
  tar --force-local -czf "$root/archives/$name" -C "$root/runs" "$(basename "$evidence")"
  (cd "$root/archives" && sha256sum "$name" | tee "$name.sha256")
  attrib.exe +R "$(cygpath -w "$evidence")\\*" /S /D || true
  attrib.exe +R "$(cygpath -w "$root/archives")\\$name*" || true
}

for name in "$@"; do
  declare -F "stage_$name" >/dev/null || { echo "Unknown stage $name" >&2; exit 2; }
done
for name in "$@"; do
  "stage_$name" || { overall=1; echo "STAGE FAILED: $name"; }
  drop_lock
done
exit "$overall"
