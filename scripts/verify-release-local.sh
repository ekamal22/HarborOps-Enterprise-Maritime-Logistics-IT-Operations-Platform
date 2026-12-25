#!/usr/bin/env bash
# Combined local verification of one frozen commit for every open gate, derived from scripts/verify-baseline-local.sh.
#   HARBOROPS_VERIFICATION_ROOT=E:/.../combined bash scripts/verify-release-local.sh <phase or stage...>
# Phases: functional, idle (timing-sensitive, on an idle machine only), close (verdict and seal).
#   check               stage list, partition and assertion map; no container, no lock
#   lock-expectations   list every test of this source and write tests/release/expected-tests.json for commit
# Stages and their order are in tests/release/stages.json. A phase resumes: a stage that passed on this commit is not
# repeated, a stage that failed gets a new numbered attempt, and every attempt is kept and reported by the verdict.
# Stages of one group share one hold of the machine lock; between groups the lock is released for 90 seconds.
# Each finished attempt is compared with the locked test names: a missing, skipped, duplicated or unexpected result fails.
#   HARBOROPS_IDLE_MACHINE=1        states that the machine is idle; required for the idle phase
#   HARBOROPS_RELEASE_REPEAT=text   reason to repeat a timing stage that already has a completed attempt; recorded
#   HARBOROPS_M20_TRIAGED=folder    triaged Gitleaks reports, see scripts/verify-m20-local.sh
# The campaign accepts no gate. status.json in the root names the running stage for an external supervisor.
set -uo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
campaign() { node scripts/release/campaign.mjs "$@"; }
[[ $# -gt 0 ]] || { sed -n '2,18p' "$0"; exit 2; }
if [[ "$1" == check ]]; then campaign check; exit; fi
root="${HARBOROPS_VERIFICATION_ROOT:-}"
case "$root" in [Ee]:/*/combined|[Ee]:/*/combined/*) ;; *) echo "E: verification root under /combined required (forward slashes)" >&2; exit 2 ;; esac
repo="$(pwd -W)"
case "$repo" in [Ee]:/*) ;; *) echo "Checkout must be on E:" >&2; exit 2 ;; esac
sha="$(git rev-parse HEAD)"
[[ -z "$(git status --porcelain)" ]] || { echo "Clean checkout required" >&2; exit 2; }
prefix="${HARBOROPS_VERIFICATION_PREFIX:-ho-integ}"
evidence="$root/evidence/$sha"
# Raw evidence of the runners that are called. A short path, because they unpack source trees below it.
delegated="$root/delegated/${sha:0:12}"
private="$root/private"
mkdir -p "$evidence/stages" "$delegated" "$root/cache/"{tmp,npm,nuget,dotnet-home} "$private"
export TMPDIR="$root/cache/tmp" TMP="$root/cache/tmp" TEMP="$root/cache/tmp" npm_config_cache="$root/cache/npm"
export HARBOROPS_SOURCE_SHA="$sha"
lock=/e/HarborOps-Verification/program/locks/heavy
pg="$prefix-pg" runner="$prefix-runner"
sdk_image=mcr.microsoft.com/dotnet/sdk:10.0
browser_image=mcr.microsoft.com/playwright:v1.64.1-noble
pg_image=ho-base-postgres:16.15-rootless
owned=(--label harborops.release=disposable)
have_lock=0 stack_started=0 out="$evidence" stage_failed=0

take_lock() {
  [[ "$have_lock" == 1 ]] && return 0
  until mkdir "$lock" 2>/dev/null; do sleep 30; done
  have_lock=1
  echo "$prefix $(date -Iseconds) $1" > "$lock/holder"
}
drop_lock() {
  [[ "$have_lock" == 1 ]] || return 0
  rm -f "$lock/holder"; rmdir "$lock" || true
  have_lock=0
}
status() { # state stage attempt minutes
  printf '{"state":"%s","stage":"%s","attempt":"%s","expectedMinutes":"%s","pid":%s,"sha":"%s","evidence":"%s","updated":"%s"}\n' \
    "$1" "$2" "$3" "$4" "$$" "$sha" "$evidence" "$(date -Iseconds)" > "$root/status.json"
}
# Functions called by step run with errexit off, so each command that matters needs its own check.
step() {
  local label="$1" rc=0 start=$SECONDS; shift
  echo "$(date -Iseconds) start $label"
  "$@" > "$out/$label.log" 2>&1 || rc=$?
  [[ "$rc" == 0 ]] || stage_failed=1
  printf '%s\t%s\t%s\t%s\n' "$label" "$sha" "$rc" "$((SECONDS-start))" >> "$out/steps.tsv"
  echo "$(date -Iseconds) end $label exit=$rc seconds=$((SECONDS-start))"
  return "$rc"
}

# ---- owned resources, always removed by exact name
remove_pg() { docker rm -f -v "$prefix-sdk" "$prefix-g18-api" "$prefix-g18-web" "$prefix-m9-sdk" "$runner" "$pg" >/dev/null 2>&1 || true; }
remove_volumes() { docker volume rm "$prefix-work" "$prefix-m9-src" "$prefix-g18-private" >/dev/null 2>&1 || true; }
compose() { docker compose -p "$prefix" -f "$repo/compose.baseline.verify.yaml" "$@"; }
remove_stack() {
  [[ "$stack_started" == 1 ]] || return 0
  compose down --volumes --remove-orphans >> "$out/compose-down.log" 2>&1 || true
  stack_started=0
}
cleanup() {
  local rc=$?; trap - EXIT INT TERM
  remove_pg; remove_stack; remove_volumes; rm -rf "$private"; drop_lock
  status "exited $rc" "" "" ""
  echo "runner exit $rc"; exit "$rc"
}
trap cleanup EXIT INT TERM

random() { node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString(process.argv[1]))' "$1"; }
wait_pg() {
  for _ in $(seq 1 45); do
    docker exec "$pg" pg_isready -h 127.0.0.1 -U harborops -d harborops_integration && return 0
    sleep 2
  done
  return 1
}
database=(-e POSTGRES_DB=harborops_integration -e POSTGRES_USER=harborops -e POSTGRES_HOST_AUTH_METHOD=trust)
start_pg() { # the product image, as an unprivileged user
  remove_pg
  docker build -f docker/postgres/Dockerfile -t "$pg_image" . >/dev/null || return 1
  docker run -d --name "$pg" "${owned[@]}" --ulimit core=0 -v /var/lib/postgresql/data --cap-drop ALL \
    --security-opt no-new-privileges "${database[@]}" "$pg_image" || return 1
  wait_pg
}
start_load_pg() { # the official image, which the crash and mutation campaigns look for
  remove_pg
  docker run -d --name "$pg" "${owned[@]}" --ulimit core=0 -v /var/lib/postgresql/data "${database[@]}" postgres:16.15 -c max_connections=300 || return 1
  sleep 3; wait_pg
}

connection="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops"
sdk_env=(-e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages -e NUGET_HTTP_CACHE_PATH=/cache/cache/nuget/http
  -e DOTNET_CLI_HOME=/cache/cache/dotnet-home -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp
  -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G13_EXCLUSIVE_POSTGRES=1)
SDK=()
sdk_command() { # bash command, further docker arguments
  local line="$1"; shift
  SDK=(docker run --rm --name "$prefix-sdk" "${owned[@]}" --memory "${HARBOROPS_RELEASE_MEMORY:-4g}" --ulimit core=0 --network "container:$pg"
    -v "$repo:/src" -v "$root:/cache" -v "$out:/evidence" -w /src "${sdk_env[@]}" -e HARBOROPS_TEST_DB="$connection" "$@" "$sdk_image" bash -c "$line")
}
sdk() { sdk_command "$@"; "${SDK[@]}"; }
test_line() { # project, result name, filter, result folder
  printf "dotnet test tests/HarborOps.%sTests/HarborOps.%sTests.csproj -c Release --no-build %s --logger 'trx;LogFileName=%s.trx' --results-directory /evidence/%s" \
    "$1" "$1" "${3:+--filter '$3'}" "$2" "${4:-trx}"
}
dotnet_test() { local project="$1" name="$2" filter="$3" folder="${4:-trx}"; shift 4; sdk "$(test_line "$project" "$name" "$filter" "$folder")" "$@"; }

# A native checkout of this commit in an owned volume, for campaigns that change source files or need Python and Docker.
start_runner() { # docker network, further docker arguments
  local network="$1"; shift
  git bundle create "$root/cache/tmp/source.bundle" HEAD || return 1
  docker build -f scripts/g18-runner.Dockerfile -t "$prefix-runner:local" scripts >/dev/null || return 1
  docker rm -f "$runner" >/dev/null 2>&1; docker volume rm "$prefix-work" >/dev/null 2>&1
  docker volume create "${owned[@]}" "$prefix-work" >/dev/null || return 1
  docker run -d --name "$runner" "${owned[@]}" --memory 6g --network "$network" -v "$prefix-work:/work" -v "$out:/evidence" -v "$root/cache/tmp:/bundle:ro" \
    -v "$root:/cache" -v /var/run/docker.sock:/var/run/docker.sock "${sdk_env[@]}" -e TMPDIR=/work/tmp -e GITHUB_SHA="$sha" \
    -e HARBOROPS_EXCLUSIVE_PG_CONTAINER="$pg" -e HARBOROPS_TEST_DB="$connection;Pooling=false" "$@" "$prefix-runner:local" sleep infinity || return 1
  in_runner "mkdir -p /work/tmp && git init -q /work/repo && cd /work/repo && git fetch -q /bundle/source.bundle HEAD && git checkout -q --detach $sha &&
    dotnet restore HarborOps.sln --locked-mode && dotnet build HarborOps.sln -c Release --no-restore -warnaserror"
}
in_runner() { docker exec "$runner" bash -c "$1"; }

# ---- functional stages
stage_preflight() {
  campaign check --ready || return 1
  step tools bash -c 'git rev-parse HEAD "HEAD^{tree}"; node --version; npm --version; docker version; docker compose version; df -h .'
  step containers-before docker ps -a --format '{{.Names}}\t{{.Status}}'
  step volumes-before docker volume ls --format '{{.Name}}'
  sha256sum tests/release/*.json scripts/verify-release-local.sh scripts/release/*.mjs > "$out/harness.sha256"
}
list_tests() {
  local project
  for project in Unit Contract Integration; do
    sdk "dotnet test tests/HarborOps.${project}Tests/HarborOps.${project}Tests.csproj -c Release --no-build --list-tests" > "$out/dotnet-$project.txt" || return 1
  done
}
build_source() {
  step database start_pg || return 1
  step build sdk "dotnet restore HarborOps.sln --locked-mode && dotnet build HarborOps.sln -c Release --no-restore -warnaserror" || return 1
  step list-tests list_tests
}
stage_build() {
  build_source || return 1
  step inventory campaign inventory "$out"
}
# The built output must belong to this commit, whichever process built it.
ensure_built() {
  [[ -f src/HarborOps.Api/bin/Release/net10.0/HarborOps.Api.dll ]] && passed build && return 0
  echo "the build stage must pass first" >&2; return 1
}
web_packages() { npm --prefix web ci --no-audit --no-fund && npm --prefix tests/browser ci --no-audit --no-fund; }
web_tests() { (cd web && node --test --test-reporter=junit tests/*.test.mjs) > "$out/web.junit.xml"; }
stage_web() {
  step packages web_packages || return 1
  step web-tests web_tests
  step web-build bash -c 'npm --prefix web run build && ls -l web/dist/assets'
  # The built bundle must not name a tile or font host.
  step bundle-hosts bash -c '! grep -rEhio "https?://[a-z0-9.-]*(tile|openstreetmap|mapbox|maptiler|googleapis|gstatic|cartocdn|arcgis|jsdelivr|unpkg|naturalearthdata)[a-z0-9.-]*" web/dist'
  step web-build-incidents bash -c "cd web && VITE_M18_ENABLED=true npx vite build --outDir '$root/cache/tmp/dist-incidents-$sha' --emptyOutDir"
  step browser-lists campaign lists "$out" && step browser-inventory campaign lists-check "$out"
  [[ "$stage_failed" == 0 ]]
}
node_tests() { node --test --test-reporter=junit scripts/*.test.mjs scripts/m20/*.test.mjs scripts/g21/*.test.mjs scripts/m24/tests/*.test.mjs > "$out/node.junit.xml"; }
stage_node_tests() { step node-tests node_tests; }
stage_source_checks() {
  local name
  for name in check-planning-docs check-m10-contract check-m15-contract check-g5-source-coverage check-g6-source-coverage check-g4-index-contract \
    check-m5-schema-contract check-g6-schema-contract check-m13-csp; do step "$name" node "scripts/$name.mjs"; done
  step execution-graph node scripts/render-execution-graph.mjs --check
  step m18-source node scripts/check-m18-source.mjs --json "$out/m18-source.json"
  step g13-scenarios node scripts/g13-scenario-disposition.mjs --check
  step m9-mutation-anchors node scripts/run-m9-reconciliation-mutations.mjs --check
  step demo-policy node deploy/check-demo-policy.mjs
  [[ "$stage_failed" == 0 ]]
}
stage_unit_contract() {
  ensure_built && step database start_pg || return 1
  step unit dotnet_test Unit unit "" trx
  step contract dotnet_test Contract contract "" trx
}
integration() { # stage: every class of the partition on one fresh database
  local filter; filter="$(campaign filter "$1")" || return 1
  ensure_built && step database start_pg || return 1
  step tests dotnet_test Integration "$1" "$filter" trx
}
stage_integration_1() { integration integration-1; }
stage_integration_2() { integration integration-2; }
stage_integration_3() {
  integration integration-3
  # The allowlist test reads every audit row, so it is repeated after M13 and M18 have written theirs.
  step audit-order-rows audit_order_rows
  step audit-order dotnet_test Integration audit-order "FullyQualifiedName~.AuditHardeningTests.AuditMetadataKeysAndFieldNamesStayWithinTheFixedAllowlist" repeat-audit-order
}
audit_order_rows() {
  local events; events="$(docker exec "$pg" psql -X -U harborops -d harborops_integration -Atc \
    "SELECT event_type, count(*) FROM audit_entries WHERE event_type='analytics.grant_updated' OR event_type LIKE 'incident.%' GROUP BY 1 ORDER BY 1")" || return 1
  echo "$events"; grep -q '^analytics.grant_updated|' <<< "$events" && grep -q '^incident\.' <<< "$events"
}
stage_integration_4() {
  integration integration-4
  step route-map-repeat dotnet_test Integration route-map-repeat "FullyQualifiedName~.RouteMapHttpTests." repeat-route-map-repeat
}
each_alone() { # stage, database function: every method on its own fresh database
  local method methods; methods="$(campaign methods "$1" | tr -d '\r')" && [[ -n "$methods" ]] || return 1
  ensure_built || return 1
  for method in $methods; do
    step "database-${method##*.}" "$2" || return 1
    step "test-${method##*.}" dotnet_test Integration "${method##*.}" "FullyQualifiedName=HarborOps.IntegrationTests.$method" trx
  done
}
stage_isolated() { each_alone isolated start_pg; }
stage_load_probes() {
  ensure_built || return 1
  mkdir -p "$out/m12-plan"
  step database-m12 start_load_pg && step m12-plan dotnet_test Integration m12-plan "FullyQualifiedName~.M12QueryPlanEvidenceTests." trx -e HARBOROPS_PLAN_EVIDENCE_DIR=/evidence/m12-plan
  step database-fanout start_load_pg && step m15-fanout dotnet_test Integration m15-fanout "FullyQualifiedName~.M15FanoutLoadTests." trx -e HARBOROPS_G15_EXCLUSIVE_FANOUT=1
  step database-scale start_load_pg && step m15-scale dotnet_test Integration m15-scale "FullyQualifiedName~.M15ScaleLoadTests." trx -e HARBOROPS_G15_EXCLUSIVE_SCALE=1
}
stage_crash_probe() {
  step database start_load_pg || return 1
  step runner start_runner "container:$pg" -e HARBOROPS_G13_G15_CRASH_PROBE=1 -e HARBOROPS_CRASH_SCOPE=combined || return 1
  step crash-probe in_runner 'cd /work/repo && python3 scripts/g13-g15-process-crash.py'
  step collect in_runner 'mkdir -p /evidence/crash && cp -r /work/repo/.verification/g13-g15-crash/. /evidence/crash/'
  remove_pg; remove_volumes
}

# One stack per engine: an engine can be resumed alone and never sees the records of another.
stack_secrets() {
  mkdir -p "$private/evidence"
  export HARBOROPS_DB_PASSWORD="disposable-release-owner" HARBOROPS_API_DB_PASSWORD="disposable-release-api" HARBOROPS_WORKER_DB_PASSWORD="disposable-release-worker"
  HARBOROPS_M10_CORRECTION_PROOF_KEY="$(random base64)" HARBOROPS_M12_EXPORT_PROOF_KEY="$(random base64)" HARBOROPS_TEST_USER_PASSWORD="$(random hex)"
  export HARBOROPS_M10_CORRECTION_PROOF_KEY HARBOROPS_M12_EXPORT_PROOF_KEY HARBOROPS_TEST_USER_PASSWORD
}
start_stack() {
  stack_secrets; remove_pg
  stack_started=1
  step compose-up compose up -d --build --wait --wait-timeout 300 || return 1
  step web-nonroot web_nonroot || return 1
  step accounts provision_accounts || return 1
  step organizations bootstrap_organizations || return 1
  step browser-fixtures browser "cd /repo && node scripts/prepare-m3-browser-fixtures.mjs && node scripts/prepare-m4-browser-fixtures.mjs && node scripts/prepare-m5-browser-fixtures.mjs && node scripts/prepare-m6-browser-fixtures.mjs" || return 1
  restart_api
  step browser-fixtures-m10 m10_fixtures || return 1
  restart_api
  step browser-fixtures-m14 browser "cd /repo && node scripts/prepare-m14-browser-fixtures.mjs"
}
browsers() { # engine
  local engine="$1" spec main=()
  [[ -d tests/browser/node_modules/@playwright/test ]] || { echo "the web stage must pass first" >&2; return 1; }
  start_stack || { step compose-logs compose logs --no-color --timestamps; remove_stack; return 1; }
  mkdir -p "$out/playwright"
  for spec in $(cd tests/browser/specs && ls *.spec.mjs | sed 's/\.spec\.mjs$//'); do
    case "$spec" in localization|notifications) ;; *) main+=("$spec") ;; esac
  done
  step browsers run_browsers "$engine" "${main[@]}"
  # The M15 live fixture books the shared M5 draft shipment, so the cases that need it run last.
  restart_api
  if step browser-fixtures-m15 browser "cd /repo && node scripts/prepare-m15-browser-fixtures.mjs"; then
    export HARBOROPS_M15_LIVE_FIXTURE=1
    step browsers-notifications run_browsers "$engine" localization notifications
    unset HARBOROPS_M15_LIVE_FIXTURE
  fi
  step compose-logs compose logs --no-color --timestamps
  remove_stack
}
stage_browsers_chromium() { browsers chromium; }
stage_browsers_firefox() { browsers firefox; }
stage_browsers_webkit() { browsers webkit; }
# The web container must run entirely as an unprivileged user on a read-only filesystem.
web_nonroot() {
  local web="$prefix-web-1" uid
  uid="$(docker exec "$web" id -u)" && [[ "$uid" != 0 ]] || return 1
  docker top "$web" -eo uid,pid,args
  docker top "$web" -eo uid,pid,args | awk 'NR>1 && $1==0 {root=1} END {exit root}' || return 1
  docker inspect --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}' "$web" | tee /dev/stderr | grep -qx 'true \[ALL\]'
}
provision_accounts() {
  local entry email display
  for entry in "operator@example.test|Synthetic Operator" "m2-operator@example.test|M2 Synthetic Administrator" \
    "m2-second-admin@example.test|Second Administrator" "m2-outage@example.test|Outage Synthetic Member" \
    "m2-browser-chromium@example.test|Synthetic Browser Chromium Member" "m2-browser-firefox@example.test|Synthetic Browser Firefox Member" \
    "m2-browser-webkit@example.test|Synthetic Browser Webkit Member" \
    "m3-admin-a@example.test|M3 Synthetic North Administrator" "m3-admin-b@example.test|M3 Synthetic East Administrator" \
    "m3-manager@example.test|M3 Synthetic Manager" "m3-analyst@example.test|M3 Synthetic Analyst" \
    "m4-analyst-east@example.test|M4 Synthetic East Analyst" "m4-support@example.test|M4 Synthetic Support" "m4-auditor@example.test|M4 Synthetic Auditor"; do
    IFS='|' read -r email display <<< "$entry"
    printf '%s\n' "$HARBOROPS_TEST_USER_PASSWORD" | compose run --rm -T --no-deps -e HARBOROPS_ALLOW_ACCOUNT_CLI=true api --account-cli provision "$email" "$display" || return 1
  done
}
bootstrap() { compose run --rm -T --no-deps -e HARBOROPS_ALLOW_ORGANIZATION_CLI=true api --organization-cli bootstrap "$1" "$2" "$3"; }
bootstrap_organizations() {
  bootstrap north-terminal "North Terminal" m2-operator@example.test &&
  bootstrap east-terminal "East Terminal" m2-second-admin@example.test &&
  bootstrap m3-north "M3 North Terminal" m3-admin-a@example.test &&
  bootstrap m3-east "M3 East Terminal" m3-admin-b@example.test &&
  bootstrap m3-pagination "M3 Pagination Fixtures" m3-admin-a@example.test &&
  bootstrap m3-revocation-chromium "M3 Revocation chromium" m3-admin-a@example.test &&
  bootstrap m3-revocation-firefox "M3 Revocation firefox" m3-admin-a@example.test &&
  bootstrap m3-revocation-webkit "M3 Revocation webkit" m3-admin-a@example.test &&
  bootstrap m14-map "M14 Map Terminal" m3-admin-a@example.test &&
  bootstrap m14-empty "M14 Empty Terminal" m3-admin-a@example.test
}
# The G10 fixture runs on the host because it also drives the database container.
m10_fixtures() {
  COMPOSE_FILE="$repo/compose.baseline.verify.yaml" G16_PROJECT="$prefix" G16_API_BASE=http://127.0.0.1:8191 \
    HARBOROPS_BROWSER_BASE_URL=http://localhost:5191 HARBOROPS_VERIFICATION_ROOT="$private" node scripts/prepare-m10-browser-fixtures.mjs &&
    cp "$private/evidence/g10-browser-fixture.json" "$out/g10-browser-fixture.json"
}
# The browser shares the web container's network namespace. Session state stays in the private folder.
browser() {
  docker run --rm --name "$prefix-browser" "${owned[@]}" --memory 4g --ipc=host --network "container:$prefix-web-1" -v "$repo:/repo" -w /repo/tests/browser \
    -v "$private:/e/private" -e HARBOROPS_VERIFICATION_ROOT=/e/private -e HARBOROPS_SOURCE_SHA -e HARBOROPS_BROWSER_BASE_URL=http://localhost -e HARBOROPS_TEST_USER_PASSWORD \
    -e HARBOROPS_M3_FIXTURES=1 -e HARBOROPS_M4_FIXTURES=1 -e HARBOROPS_M5_FIXTURES=1 -e HARBOROPS_M6_FIXTURES=1 -e HARBOROPS_M10_FIXTURES=1 -e HARBOROPS_M12_FIXTURES=1 \
    -e HARBOROPS_M13_FIXTURES=1 -e HARBOROPS_M14_FIXTURES=1 -e HARBOROPS_M15_LIVE_FIXTURE -e HARBOROPS_G3_JSON_REPORT "$browser_image" bash -c "$*"
}
# Restarting the API resets its in-memory request limits.
restart_api() {
  compose restart api >/dev/null 2>&1
  for _ in $(seq 1 60); do docker exec "$prefix-web-1" wget -q -O /dev/null http://127.0.0.1/api/v1/system/baseline && return 0; sleep 1; done
  return 1
}
# A live KPI snapshot holds one of two slots per user for ten minutes, across sessions, and every specification signs in
# the same synthetic users. Snapshots left by earlier specifications are removed; the quota is unchanged.
reset_report_snapshots() {
  compose exec -T postgres psql -X -U harborops -d harborops -Atq -v ON_ERROR_STOP=1 \
    -c "WITH d AS (DELETE FROM operational_kpi_reports RETURNING 1) SELECT 'removed kpi snapshots: '||count(*) FROM d"
}
run_browsers() { # engine, specifications
  local engine="$1" name failed=0; shift
  for name in "$@"; do
    restart_api && reset_report_snapshots || failed=1
    # Fixture sessions idle out and the logout case ends one of them.
    if [[ "${HARBOROPS_M15_LIVE_FIXTURE:-}" == 1 ]]; then browser "cd /repo && node scripts/prepare-m15-browser-fixtures.mjs --refresh-sessions-only" || failed=1; fi
    rm -rf tests/browser/test-results
    export HARBOROPS_G3_JSON_REPORT="/repo/tests/browser/test-results/report.json"
    if ! browser "npx playwright test specs/$name.spec.mjs --project=$engine --workers=1"; then
      failed=1; echo "FAILED $engine/$name"
      [[ -d tests/browser/test-results/artifacts ]] && cp -r tests/browser/test-results/artifacts "$out/artifacts-$name"
    fi
    cp tests/browser/test-results/report.json "$out/playwright/$name.json" || failed=1
    # This specification leaves live report snapshots, which the G13 restore check needs.
    if [[ "$engine/$name" == chromium/operational-kpis ]]; then
      bash scripts/check-m13-restore.sh "$prefix-postgres-1" harborops > "$out/m13-restore.log" 2>&1 || { failed=1; cat "$out/m13-restore.log"; }
    fi
  done
  rm -rf tests/browser/test-results
  return "$failed"
}

# M18 journeys with the incident feature on, against their own two-organization fixture. Database, API, web preview and
# browsers share one network namespace; the fixture and the sessions stay in the private folder.
fixture_field() { node -e 'const f=JSON.parse(require("node:fs").readFileSync(process.argv[1]));process.stdout.write(f[process.argv[2]])' "$private/g18/fixture.json" "$1"; }
incident_services() {
  docker run -d --name "$prefix-g18-api" "${owned[@]}" --network "container:$pg" -v "$repo:/src:ro" -w /src/src/HarborOps.Api/bin/Release/net10.0 \
    -e ASPNETCORE_ENVIRONMENT=Development -e ASPNETCORE_URLS=http://127.0.0.1:8080 -e ConnectionStrings__HarborOps="$(fixture_field apiConnection)" \
    -e Identity__AllowInsecureLoopbackHttp=true -e Identity__KeyRingPath=/tmp/keys -e M10CorrectionProof__Key="$(fixture_field correctionKey)" \
    -e M12ExportProof__Key="$(fixture_field exportKey)" -e M18__EnableIncidents=true -e M18__RequestsPerMinute=600 "$sdk_image" dotnet HarborOps.Api.dll >/dev/null || return 1
  docker run -d --name "$prefix-g18-web" "${owned[@]}" --network "container:$pg" -v "$repo:/repo:ro" node:24-bookworm-slim bash -c \
    'set -e; mkdir /tmp/w; cd /repo/web; tar --exclude=node_modules --exclude=dist -cf - . | tar -xf - -C /tmp/w
     cd /tmp/w; npm ci --no-audit --no-fund; VITE_M18_ENABLED=true npx vite build
     exec npx vite preview --host 127.0.0.1 --port 15183 --strictPort' >/dev/null || return 1
  incident_ready
}
incident_ready() {
  for _ in $(seq 1 120); do
    docker exec "$prefix-g18-web" node -e 'fetch("http://127.0.0.1:15183/health/ready").then(()=>fetch("http://127.0.0.1:8080/health/ready")).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' && return 0
    sleep 2
  done
  docker logs "$prefix-g18-web"; docker logs "$prefix-g18-api"
  return 1
}
run_incidents() {
  local engine failed=0
  mkdir -p "$out/playwright"
  for engine in chromium firefox webkit; do
    # The sign-in limiter is in memory, so each engine gets a fresh API process.
    docker restart "$prefix-g18-api" >/dev/null; incident_ready || return 1
    docker run --rm --name "$prefix-browser" "${owned[@]}" --ipc=host --network "container:$pg" -v "$repo:/repo" -w /repo/tests/browser -v "$private:/g18-private" -v "$out/playwright:/out" \
      -e HARBOROPS_BROWSER_BASE_URL=http://127.0.0.1:15183 -e HARBOROPS_G18_FIXTURE=/g18-private/g18/fixture.json -e HARBOROPS_G18_STATE_DIR="/g18-private/g18/state-$engine" \
      -e HARBOROPS_G18_ARTIFACTS="/g18-private/g18/artifacts-$engine" -e HARBOROPS_G18_JSON_REPORT="/out/$engine.json" \
      "$browser_image" node node_modules/@playwright/test/cli.js test -c playwright.g18.config.mjs --project="$engine" || failed=1
    # Screenshots and error context only: traces carry session state.
    if [[ -d "$private/g18/artifacts-$engine" ]]; then
      (cd "$private/g18/artifacts-$engine" && find . -type f \( -name '*.png' -o -name '*.md' \) -exec cp --parents {} "$out" \;)
    fi
  done
  docker logs "$prefix-g18-api" > "$out/incidents-api.log" 2>&1
  return "$failed"
}
stage_incidents() {
  ensure_built || return 1
  rm -rf "$private/g18"; mkdir -p "$private/g18"
  step database start_pg || return 1
  step seed dotnet_test Integration incident-seed "FullyQualifiedName~.M18BrowserSeedTests." trx -v "$private:/g18-private" -e HARBOROPS_G18_BROWSER_FIXTURE=/g18-private/g18/fixture.json || return 1
  step services incident_services || return 1
  step browsers-incidents run_incidents
}
# The G18 runner's own journey stage. It pauses its database, so the runner uses the engine's host network.
stage_g18_journey() {
  step postgres-image docker build -f docker/postgres/Dockerfile -t "$pg_image" . || return 1
  docker volume create "${owned[@]}" "$prefix-g18-private" >/dev/null
  step runner start_runner host -v "$prefix-g18-private:/g18-private" -e HARBOROPS_G18_ROOT=/evidence/g18 -e HARBOROPS_G18_PRIVATE=/g18-private \
    -e HARBOROPS_G18_HOST_ROOT="$out/g18" -e G18_PG_IMAGE="$pg_image" || return 1
  step journey in_runner 'cd /work/repo && bash scripts/run-g18-local.sh release journey'
  step journey-cleanup in_runner 'cd /work/repo && bash scripts/run-g18-local.sh release cleanup'
  cp "$out/g18/evidence/$sha/release/journey.json" "$out/journey.json" || stage_failed=1
  remove_pg; remove_volumes
}
stage_m23_interface() {
  local dist="$root/cache/tmp/dist-incidents-$sha"
  [[ -f "$dist/index.html" ]] || { echo "the web stage must pass first" >&2; return 1; }
  step interface env HARBOROPS_M23_DIST_HOST="$dist" HARBOROPS_M23_TIMEOUT=1500 bash scripts/m23/run-browser.sh "$out" interface
}
# G23 A13: the reference shown for a failed request on the real stack is found in the API log.
stage_m23_outage() {
  start_stack || { remove_stack; return 1; }
  step outage env HARBOROPS_M23_PROJECT="$prefix" HARBOROPS_M23_COMPOSE="$repo/compose.baseline.verify.yaml" bash scripts/m23/run-outage.sh "$out"
  remove_stack
}
m14() { # stages of the M14 runner, which takes the lock itself
  local result=0 work="$delegated/g14-$attempt_name"
  step m14-runner env HARBOROPS_VERIFICATION_ROOT="$work/g14" HARBOROPS_M14_MEMORY=4g bash scripts/verify-m14-local.sh "$@" || result=1
  cp -r "$work/g14/evidence/$sha/." "$out/" || result=1
  return "$result"
}
stage_m14_mutations() { m14 mutations; }
stage_m14_offline() { m14 offline; }
stage_m9_mutations() {
  step database start_pg || return 1
  step source m9_source || return 1
  step mutations node scripts/run-m9-reconciliation-mutations.mjs "$prefix-m9-sdk" "$pg" "$out"
  remove_pg; remove_volumes
}
m9_source() {
  git bundle create "$root/cache/tmp/source.bundle" HEAD || return 1
  docker volume rm "$prefix-m9-src" >/dev/null 2>&1; docker volume create "${owned[@]}" "$prefix-m9-src" >/dev/null || return 1
  docker run -d --name "$prefix-m9-sdk" "${owned[@]}" --memory 4g --ulimit core=0 --network "container:$pg" -v "$prefix-m9-src:/src" -v "$root:/cache" -w /src \
    "${sdk_env[@]}" -e HARBOROPS_TEST_DB="$connection" "$sdk_image" sleep infinity || return 1
  docker exec "$prefix-m9-sdk" bash -c "git init -q /src && git fetch -q /cache/cache/tmp/source.bundle HEAD && git checkout -q --detach $sha && dotnet restore HarborOps.sln --locked-mode"
}
python_campaign() { # script, folder under .verification
  step "$2" in_runner "cd /work/repo && python3 scripts/$1"
  step "collect-$2" in_runner "mkdir -p /evidence/$2 && cp -r /work/repo/.verification/$2/. /evidence/$2/"
}
stage_g13_mutations() {
  step database start_load_pg || return 1
  step runner start_runner "container:$pg" || return 1
  python_campaign g13-security-mutation-campaign.py g13-security-mutations
  python_campaign g13-mutation-campaign.py g13-mutations
  remove_pg; remove_volumes
}
stage_m19_recovery() {
  local work="$delegated/g19-$attempt_name" run
  mkdir -p "$work"
  step rehearsal env HARBOROPS_VERIFICATION_ROOT="$work" M19_BULK_ROWS=400000 bash scripts/m19/rehearse.sh
  run="$(ls -d "$work"/run-* | tail -1)" && cp "$run/results.tsv" "$out/"
}
# The matrix stage of the M20 runner repeats build, contract and integration classes that ran above, so it is left out.
stage_m20_security() {
  local work="$delegated/g20/$attempt_name"
  step m20-runner env HARBOROPS_VERIFICATION_ROOT="$work" HARBOROPS_VERIFICATION_PREFIX="$prefix" \
    HARBOROPS_M20_TRIAGED="${HARBOROPS_M20_TRIAGED:-E:/HarborOps-Verification/g20/run01/reports}" bash scripts/verify-m20-local.sh deps secrets images http
  cp -r "$work/evidence/$sha/." "$out/"
}
stage_m22_static() { step m22-static env HARBOROPS_VERIFICATION_ROOT="$delegated/g22" bash scripts/m22/check-static.sh; }
stage_m22_rehearsal() {
  local run
  export HARBOROPS_VERIFICATION_ROOT="$delegated/g22"
  mkdir -p "$delegated/g22"
  step m22-build bash scripts/m22/rehearse.sh build && step m22-run bash scripts/m22/rehearse.sh run
  export HARBOROPS_VERIFICATION_ROOT="$root"
  run="$(ls -d "$delegated"/g22/run-* | tail -1)" && cp "$run/results.tsv" "$out/"
}
# D06 compares with the untouched dataset, so recovery follows the second load and precedes the scenarios.
stage_m24_scenarios() {
  local work="$delegated/g24"
  mkdir -p "$work"
  step m24-runner env HARBOROPS_VERIFICATION_ROOT="$work" HARBOROPS_M24_COMBINED=1 bash scripts/m24/run-local.sh "release-$attempt_name" load repeat recovery scenarios accessibility release seal
  cp -r "$work/runs/release-$attempt_name-${sha:0:12}/." "$out/"
}
# Accepted records that the campaign does not repeat. They run only when named.
stage_g15_mutations() {
  step database start_load_pg && step runner start_runner "container:$pg" || return 1
  python_campaign g15-mutation-campaign.py g15-mutations
  remove_pg; remove_volumes
}
stage_g18_mutations() {
  step postgres-image docker build -f docker/postgres/Dockerfile -t "$pg_image" . && step runner start_runner host -e G18_PG_IMAGE="$pg_image" || return 1
  step mutations in_runner "cd /work/repo && mkdir -p /evidence/mutations /work/mut && node scripts/run-g18-mutations.mjs --sha $sha --out /evidence/mutations --worktrees /work/mut --port 55630"
  step mutations-as-expected node -e 'const r=require("node:fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(x=>JSON.parse(x));console.log(r.length);process.exit(r.length===28&&r.every(x=>x.matches_expectation)?0:1)' "$out/mutations/mutation-results.jsonl"
  remove_pg; remove_volumes
}

# ---- idle machine stages
idle_machine() {
  [[ "${HARBOROPS_IDLE_MACHINE:-}" == 1 ]] || { echo "timing stages need an idle machine: set HARBOROPS_IDLE_MACHINE=1" >&2; return 1; }
  local running; running="$(docker ps --format '{{.Names}}')" || return 1
  [[ -z "$running" ]] || { echo "other containers are running: $running" >&2; return 1; }
}
# Database CPU and memory are sampled while the test runs.
sampled() { # result name, filter
  sdk_command "$(test_line Integration "$1" "$2" trx)" -e HARBOROPS_EVIDENCE_WORKSPACE=/evidence
  python scripts/sample-g13-database-container.py --container "$pg" --output "$out/samples-$1" --interval 1 -- "${SDK[@]}"
}
sampled_alone() { # stage
  local method methods; methods="$(campaign methods "$1" | tr -d '\r')" && [[ -n "$methods" ]] || return 1
  ensure_built || return 1
  for method in $methods; do
    step "database-${method##*.}" start_load_pg || return 1
    step "test-${method##*.}" sampled "${method##*.}" "FullyQualifiedName=HarborOps.IntegrationTests.$method"
  done
}
stage_g13_reference() { sampled_alone g13-reference; }
stage_g13_concurrent() { sampled_alone g13-concurrent; }
tools=/e/HarborOps-Verification/tools
stage_g17_full() {
  local work; work="$(cygpath -w "$delegated/g17-$attempt_name")"
  step g17-runner env PATH="$tools/dotnet:$tools/pwsh:$PATH" DOTNET_ROOT="$(cygpath -w "$tools/dotnet")" HARBOROPS_DB_PASSWORD="$(random hex)" HARBOROPS_API_DB_PASSWORD="$(random hex)" \
    HARBOROPS_WORKER_DB_PASSWORD="$(random hex)" HARBOROPS_M10_CORRECTION_PROOF_KEY="$(random base64)" HARBOROPS_M17_GRAFANA_PASSWORD="$(random hex)" HARBOROPS_M17_LINK_KEY="$(random base64)" \
    pwsh -NoProfile -File scripts/run-g17-local.ps1 -EvidenceDirectory "$work" -ExpectedSha "$sha" -ProjectName "ho-verify-m17-release-$attempt_name" \
    -StartDisposableStack -FaultProbe -VerifyDisposableWorker -RequireFullG17 -StopOwnedContainers
  cp "$delegated/g17-$attempt_name/g17-technical-assertion-ledger.json" "$out/"
}
# Three counted runs, at least ten minutes apart, all executed whatever the earlier ones gave. Only an aborted run is
# replaced, at most twice in all. The protocol is docs/M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md.
stage_g17_overhead() {
  local work="$delegated/g17-overhead" slot name rc spare=2 replaced dirs=()
  mkdir -p "$work"
  for slot in n1 n2 n3; do
    name="$slot" replaced=0
    while true; do
      [[ "${#dirs[@]}$spare" == 02 ]] || sleep 600
      rc=0; step "overhead-$name" node scripts/g17-overhead-session.mjs run --kind counted --run "$name" --sha "$sha" --out "$(cygpath -w "$work/$name")" || rc=$?
      [[ "$rc" != 0 ]] || { dirs+=("$(cygpath -w "$work/$name")"); break; }
      [[ "$rc" != 3 ]] || { echo "the preflight refused the machine; no attempt was used" >&2; return 1; }
      ((spare > 0)) || return 1
      spare=$((spare - 1)) replaced=$((replaced + 1)) name="$slot-r$replaced"
    done
  done
  node scripts/g17-overhead-session.mjs judge "${dirs[@]}" > "$out/judgement.json"; rc=$?
  cat "$out/judgement.json"; return "$rc"
}
stage_m21_benchmark() {
  local work="$delegated/g21-$attempt_name"
  step m21 node scripts/g21/run.mjs --profile full --evidence "$work"
  cp "$work/verdict.json" "$work/report.md" "$out/"
}

# ---- close
stage_verdict() { step verdict campaign verdict "$evidence" "$out/release-assertion-ledger.json"; cat "$out/verdict.log"; }
# Caches, private folders and unpacked trees are neither evidence nor archived.
manifest() { # folder
  (cd "$1" && find . \( -name cache -o -name private -o -name tmp \) -type d -prune -o -type f ! -name manifest.sha256 ! -path './stages/seal/*' ! -name attempts.tsv -print0 |
    sort -z | xargs -0 -r sha256sum > manifest.sha256)
}
stage_seal() {
  local archive="$root/archives" name; name="release-$sha-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  mkdir -p "$archive"
  cp "$evidence/attempts.tsv" "$evidence/attempts-sealed.tsv"
  manifest "$delegated" && cp "$delegated/manifest.sha256" "$evidence/delegated.sha256" && manifest "$evidence" || return 1
  tar --force-local --exclude=cache --exclude=private --exclude=tmp -czf "$archive/$name" -C "$root" "evidence/$sha" "delegated/${sha:0:12}" || return 1
  (cd "$archive" && sha256sum "$name" | tee "$name.sha256") || return 1
  sha256sum "$evidence/manifest.sha256"
  attrib.exe +R "$(cygpath -w "$archive")\\$name*" || return 1
  attrib.exe +R "$(cygpath -w "$delegated")\\*" /S && attrib.exe +R "$(cygpath -w "$evidence")\\*" /S
}

# ---- dispatcher
last_result() { [[ -f "$evidence/attempts.tsv" ]] && awk -F'\t' -v s="$1" '$1==s {r=$3} END {print r}' "$evidence/attempts.tsv"; }
passed() { [[ "$(last_result "$1")" == 0 ]]; }
run_stage() { # stage: runs one new attempt and records it
  local id="$1" rc=0 start=$SECONDS began number needs once
  [[ -d "$evidence" && ! -f "$evidence/attempts-sealed.tsv" ]] || { echo "the evidence of $sha is sealed" >&2; return 1; }
  needs="$(campaign field "$id" needs)" || return 1
  for need in ${needs//,/ }; do passed "$need" || { [[ "$id" == seal || "$id" == g17-overhead ]] && [[ -n "$(last_result "$need")" ]]; } || { echo "$id needs $need, which has not passed" >&2; return 1; }; done
  once="$(campaign field "$id" once)"
  if [[ "$once" == true && -n "$(last_result "$id")" && -z "${HARBOROPS_RELEASE_REPEAT:-}" ]]; then
    echo "$id has a completed attempt; a timing stage is not repeated without HARBOROPS_RELEASE_REPEAT" >&2; return 1
  fi
  if [[ "$(campaign field "$id" phase)" == idle ]]; then idle_machine || return 1; fi
  number=1; while [[ -e "$evidence/stages/$id/$number" ]]; do number=$((number + 1)); done
  attempt_name="a$number" out="$evidence/stages/$id/$number" stage_failed=0 began="$(date -Iseconds)"
  mkdir -p "$out/trx"
  [[ -z "${HARBOROPS_RELEASE_REPEAT:-}" ]] || echo "$HARBOROPS_RELEASE_REPEAT" > "$out/repeat-reason.txt"
  status running "$id" "$number" "$(campaign field "$id" minutes)"
  echo "=== $id attempt $number"
  "stage_${id//-/_}" || rc=1
  [[ "$stage_failed" == 0 ]] || rc=1
  # The accounting runs even after a failure, so the record says exactly what is missing.
  [[ "$id" == seal ]] || campaign verify "$id" "$out" > "$out/accounting.txt" 2>&1 || { rc=1; tail -5 "$out/accounting.txt"; }
  [[ "$id" == seal && "$rc" == 0 ]] || printf '%s\t%s\t%s\t%s\t%s\n' "$id" "$number" "$rc" "$began" "$((SECONDS-start))" >> "$evidence/attempts.tsv"
  echo "=== $id attempt $number exit=$rc seconds=$((SECONDS-start))"
  return "$rc"
}
run_phase() { # phase: every stage that has not passed, in order
  local id group mode held="" failed=0 list
  list="$(campaign stages "$1" | tr -d '\r')" || return 1
  while IFS=$'\t' read -r id group mode <&3; do
    if passed "$id"; then echo "$id already passed on $sha"; continue; fi
    # The idle phase keeps the lock from its first stage to its last, so nothing else can start between two measurements.
    if [[ "$1" != idle && -n "$held" && "$group" != "$held" ]]; then drop_lock; status waiting "$id" "" ""; sleep "${HARBOROPS_RELEASE_PAUSE:-90}"; fi
    held="$group"
    [[ "$mode" != held ]] || take_lock "$id"
    [[ "$mode" != self ]] || drop_lock
    run_stage "$id" || { failed=1; echo "STAGE FAILED: $id"; case "$id" in preflight|build) break ;; esac; }
  done 3<<< "$list"
  drop_lock
  return "$failed"
}
lock_expectations() {
  out="$root/cache/tmp/expectations-$sha"; rm -rf "$out"; mkdir -p "$out"
  take_lock expectations
  step tools docker version && build_source && step packages web_packages || return 1
  step web-tests web_tests; step node-tests node_tests
  stage_m22_static; drop_lock
  step lists campaign lists "$out" && campaign lock "$out" && campaign check
}

overall=0
for name in "$@"; do
  case "$name" in
    functional|idle|close) run_phase "$name" || overall=1 ;;
    lock-expectations) lock_expectations || overall=1 ;;
    *)
      declare -F "stage_${name//-/_}" >/dev/null || { echo "unknown stage $name" >&2; exit 2; }
      if [[ "$(campaign field "$name" lock)" == held ]]; then take_lock "$name"; fi
      run_stage "$name" || overall=1
      drop_lock ;;
  esac
done
exit "$overall"
