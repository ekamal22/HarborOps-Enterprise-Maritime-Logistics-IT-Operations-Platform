#!/usr/bin/env bash
# Disposable local full-regression verification. Usage:
#   HARBOROPS_VERIFICATION_ROOT=E:/.../baseline-fix bash scripts/verify-baseline-local.sh [stage...]
# Stages: build web tests isolated browsers incidents seal. All run when none is named.
# HARBOROPS_BASE_REHEARSAL=1 permits a dirty checkout and the narrowing variables
# HARBOROPS_BASE_FILTER, HARBOROPS_BASE_ENGINES, HARBOROPS_BASE_SPECS; such a run is never evidence.
# G15 fanout/scale, plan probe, crash probe and the G13 realistic-volume budget
# (M13ScaleLoadTests) need dedicated runners and are not run here.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
root="${HARBOROPS_VERIFICATION_ROOT:-}"
case "$root" in [Ee]:/*/baseline-fix|[Ee]:/*/baseline-fix/*) ;; *) echo "E: verification root under /baseline-fix required (forward slashes)" >&2; exit 2 ;; esac
repo="$(pwd -W)"
case "$repo" in [Ee]:/*) ;; *) echo "Checkout must be on E:" >&2; exit 2 ;; esac
sha="$(git rev-parse HEAD)"
rehearsal="${HARBOROPS_BASE_REHEARSAL:-0}"
if [[ "$rehearsal" != 1 && -n "$(git status --porcelain)" ]]; then echo "Clean checkout required" >&2; exit 2; fi
if [[ "$rehearsal" != 1 && -n "${HARBOROPS_BASE_FILTER:-}${HARBOROPS_BASE_ENGINES:-}${HARBOROPS_BASE_SPECS:-}" ]]; then
  echo "Narrowing variables are rehearsal only" >&2; exit 2
fi
evidence="$root/evidence/$sha"
[[ "$rehearsal" == 1 ]] && evidence="$root/dev"
private="$root/private"
mkdir -p "$evidence/trx" "$root/cache/tmp" "$root/cache/npm" "$root/cache/nuget" "$root/cache/dotnet-home" "$private"
export TMPDIR="$root/cache/tmp" TMP="$root/cache/tmp" TEMP="$root/cache/tmp" npm_config_cache="$root/cache/npm"
lock=/e/HarborOps-Verification/program/locks/heavy
# Container, project and holder name. Each workstream sets its own.
prefix="${HARBOROPS_VERIFICATION_PREFIX:-ho-base}"
pg="$prefix-pg"
sdk_image=mcr.microsoft.com/dotnet/sdk:10.0
browser_image=mcr.microsoft.com/playwright:v1.64.1-noble
# Cases whose outcome depends on how much the shared database already holds. Each
# runs on its own fresh database (see the verification record).
isolated_cases=(
  M13ConcurrentAcceptanceTests.RealisticSkewedFortyThousandShipmentTenantAdmitsFourOfEightBuildersAndRefusesTheRestPromptly
  M13ConcurrentAcceptanceTests.RealisticSkewed170kShipmentTenantIsRefusedAsOverCapacityWithoutTimeouts
  M11ResidualRuntimeTests.MissedCheckpointIsRecoveredAfterRestartAndDatabaseOutageWithoutDuplicates
  M11ClosureRuntimeTests.CheckpointCrossedInRealTimeWhileTheHostIsDownIsRecoveredOnRestart
)
have_lock=0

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
record() { printf '%s\t%s\t%s\t%s\n' "$1" "$sha" "$2" "$3" >> "$evidence/stages.tsv"; }
step() {
  local label="$1" rc=0 start=$SECONDS
  shift
  echo "$(date -Iseconds) start $label"
  if "$@" > "$evidence/$label.log" 2>&1; then rc=0; else rc=$?; fi
  [[ "$rc" == 0 ]] || overall=1
  record "$label" "$rc" "$((SECONDS-start))"
  echo "$(date -Iseconds) end $label exit=$rc seconds=$((SECONDS-start))"
  return "$rc"
}
remove_incidents() { docker rm -f -v "$prefix-g18-api" "$prefix-g18-web" >/dev/null 2>&1 || true; }
remove_pg() { remove_incidents; docker rm -f -v "$pg" >/dev/null 2>&1 || true; }
compose() { docker compose -p "$prefix" -f "$repo/compose.baseline.verify.yaml" "$@"; }
stack_started=0
remove_stack() {
  [[ "$stack_started" == 1 ]] || return 0
  compose down --volumes --remove-orphans >> "$evidence/compose-down.log" 2>&1 || true
  stack_started=0
}
cleanup() { local rc=$?; trap - EXIT; remove_pg; remove_stack; rm -rf "$private"; drop_lock; echo "runner exit $rc"; exit "$rc"; }
trap cleanup EXIT

start_pg() {
  remove_pg
  docker build -f docker/postgres/Dockerfile -t ho-base-postgres:16.15-rootless . >/dev/null
  docker run -d --name "$pg" --label harborops.base=disposable --ulimit core=0 \
    -v /var/lib/postgresql/data --cap-drop ALL --security-opt no-new-privileges \
    -e POSTGRES_DB=harborops_integration -e POSTGRES_USER=harborops -e POSTGRES_HOST_AUTH_METHOD=trust \
    ho-base-postgres:16.15-rootless
  for _ in $(seq 1 45); do
    docker exec "$pg" pg_isready -h 127.0.0.1 -U harborops -d harborops_integration && return 0
    sleep 2
  done
  return 1
}
sdk() {
  docker run --rm --name "$prefix-sdk" --ulimit core=0 --network "container:$pg" \
    -v "$repo:/src" -v "$root:/cache" -v "$evidence:/evidence" -w /src \
    -e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages \
    -e NUGET_HTTP_CACHE_PATH=/cache/cache/nuget/http -e DOTNET_CLI_HOME=/cache/cache/dotnet-home \
    -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp \
    -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G13_EXCLUSIVE_POSTGRES=1 \
    -e HARBOROPS_TEST_DB="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops" \
    "$sdk_image" bash -c "$*"
}
dotnet_test() {
  local project="$1" trx="$2" filter="$3"
  [[ -n "$filter" ]] && filter="--filter '$filter'"
  sdk "dotnet test tests/HarborOps.${project}Tests/HarborOps.${project}Tests.csproj -c Release --no-build $filter --logger 'trx;LogFileName=$trx.trx' --results-directory /evidence/trx"
}
ensure_built() {
  docker inspect "$pg" >/dev/null 2>&1 || step database start_pg
}

stage_build() {
  take_lock build
  step preflight bash -c 'git rev-parse HEAD; git status --porcelain; node --version; npm --version; docker version; docker compose version'
  step database start_pg
  step build sdk "dotnet restore HarborOps.sln --locked-mode && dotnet build HarborOps.sln -c Release --no-restore -warnaserror"
  step nuget-advisories sdk "dotnet list HarborOps.sln package --vulnerable --include-transitive > /evidence/nuget-vulnerable.txt 2>&1 && ! grep -Eiq 'has the following vulnerable packages|NU1900|NU1301|Unable to load the service index' /evidence/nuget-vulnerable.txt"
}
stage_web() {
  take_lock web
  step web bash -c 'npm --prefix web ci --no-audit --no-fund && npm --prefix web test && npm --prefix web run build && ls -l web/dist/assets'
  step npm-advisories-web npm --prefix web audit
  step npm-advisories-browser bash -c 'npm --prefix tests/browser ci --no-audit --no-fund && npm --prefix tests/browser audit'
  step documentation bash -c 'node scripts/render-execution-graph.mjs --check && node scripts/check-planning-docs.mjs'
}
stage_tests() {
  take_lock tests
  ensure_built
  local failed=0
  if [[ -n "${HARBOROPS_BASE_FILTER:-}" ]]; then
    step tests-filtered dotnet_test Integration base-filtered "$HARBOROPS_BASE_FILTER"
    return
  fi
  step tests-Unit dotnet_test Unit base-Unit "" || failed=1
  step tests-Contract dotnet_test Contract base-Contract "" || failed=1
  local filter="FullyQualifiedName!~M13ScaleLoadTests" name
  for name in "${isolated_cases[@]}"; do filter+="&FullyQualifiedName!~$name"; done
  step tests-Integration dotnet_test Integration base-Integration "$filter" || failed=1
  return "$failed"
}
# A filter that matches nothing exits 0, so the result file must show exactly this one case.
isolated_case() {
  local trx="$evidence/trx/base-isolated-$2.trx"
  rm -f "$trx" &&
    dotnet_test Integration "base-isolated-$2" "FullyQualifiedName~$1" &&
    node scripts/check-trx-count.mjs "$trx" 1 "$1"
}
stage_isolated() {
  take_lock isolated
  local name label failed=0
  for name in "${isolated_cases[@]}"; do
    label="${name##*.}"
    step "isolated-database-$label" start_pg || return 1
    step "tests-isolated-$label" isolated_case "$name" "$label" || failed=1
  done
  return "$failed"
}

stage_browsers() {
  take_lock browsers
  export HARBOROPS_SOURCE_SHA="$sha"
  # The fixture scripts write their own witness files under the root they are given.
  mkdir -p "$private/evidence"
  export HARBOROPS_DB_PASSWORD="disposable-base-owner" HARBOROPS_API_DB_PASSWORD="disposable-base-api"
  export HARBOROPS_WORKER_DB_PASSWORD="disposable-base-worker"
  export HARBOROPS_M10_CORRECTION_PROOF_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  export HARBOROPS_M12_EXPORT_PROOF_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  HARBOROPS_TEST_USER_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
  export HARBOROPS_TEST_USER_PASSWORD
  remove_pg
  stack_started=1
  step compose-up compose up -d --build --wait --wait-timeout 300 || return 1
  step web-nonroot web_nonroot || return 1
  step accounts provision_accounts || return 1
  step organizations bootstrap_organizations || return 1
  step browser-dependencies docker run --rm -v "$repo:/repo" -w /repo/tests/browser "$browser_image" npm ci --no-audit --no-fund || return 1
  step browser-fixtures browser "cd /repo && node scripts/prepare-m3-browser-fixtures.mjs && node scripts/prepare-m4-browser-fixtures.mjs && node scripts/prepare-m5-browser-fixtures.mjs && node scripts/prepare-m6-browser-fixtures.mjs" || return 1
  restart_api
  step browser-fixtures-m10 m10_fixtures || return 1
  rm -rf "$evidence/playwright"; mkdir -p "$evidence/playwright"
  local failed=0 spec name main=() notification=()
  for spec in ${HARBOROPS_BASE_SPECS:-$(cd tests/browser/specs && ls *.spec.mjs | sed 's/\.spec\.mjs$//')}; do
    case "$spec" in localization|notifications) notification+=("$spec") ;; *) main+=("$spec") ;; esac
  done
  step browsers run_browsers "${main[@]}" || failed=1
  # The M15 live fixture books the shared M5 draft shipment, so the cases that
  # need it run after every other specification has finished in every engine.
  if (( ${#notification[@]} )); then
    restart_api
    step browser-fixtures-m15 browser "cd /repo && node scripts/prepare-m15-browser-fixtures.mjs" || return 1
    export HARBOROPS_M15_LIVE_FIXTURE=1
    step browsers-notifications run_browsers "${notification[@]}" || failed=1
    unset HARBOROPS_M15_LIVE_FIXTURE
  fi
  step browser-summary node scripts/summarize-baseline-browsers.mjs "$evidence/playwright" || failed=1
  step compose-logs compose logs --no-color --timestamps
  remove_stack
  return "$failed"
}
# The web container must run entirely as an unprivileged user on a read-only filesystem.
web_nonroot() {
  local web="$prefix-web-1" uid
  uid="$(docker exec "$web" id -u)" && [[ "$uid" != 0 ]] || return 1
  docker top "$web" -eo uid,pid,args
  docker top "$web" -eo uid,pid,args | awk 'NR>1 && $1==0 {root=1} END {exit root}' || return 1
  docker inspect --format '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}' "$web" | tee /dev/stderr |
    grep -qx 'true \[ALL\]'
}
provision_accounts() {
  local entry email display
  for entry in "operator@example.test|Synthetic Operator" "m2-operator@example.test|M2 Synthetic Administrator" \
    "m2-second-admin@example.test|Second Administrator" "m2-outage@example.test|Outage Synthetic Member" \
    "m2-browser-chromium@example.test|Synthetic Browser Chromium Member" \
    "m2-browser-firefox@example.test|Synthetic Browser Firefox Member" \
    "m2-browser-webkit@example.test|Synthetic Browser Webkit Member" \
    "m3-admin-a@example.test|M3 Synthetic North Administrator" "m3-admin-b@example.test|M3 Synthetic East Administrator" \
    "m3-manager@example.test|M3 Synthetic Manager" "m3-analyst@example.test|M3 Synthetic Analyst" \
    "m4-analyst-east@example.test|M4 Synthetic East Analyst" "m4-support@example.test|M4 Synthetic Support" \
    "m4-auditor@example.test|M4 Synthetic Auditor"; do
    IFS='|' read -r email display <<< "$entry"
    printf '%s\n' "$HARBOROPS_TEST_USER_PASSWORD" | compose run --rm -T --no-deps \
      -e HARBOROPS_ALLOW_ACCOUNT_CLI=true api --account-cli provision "$email" "$display" || return 1
  done
}
bootstrap() {
  compose run --rm -T --no-deps -e HARBOROPS_ALLOW_ORGANIZATION_CLI=true api --organization-cli bootstrap "$1" "$2" "$3"
}
bootstrap_organizations() {
  bootstrap north-terminal "North Terminal" m2-operator@example.test &&
  bootstrap east-terminal "East Terminal" m2-second-admin@example.test &&
  bootstrap m3-north "M3 North Terminal" m3-admin-a@example.test &&
  bootstrap m3-east "M3 East Terminal" m3-admin-b@example.test &&
  bootstrap m3-pagination "M3 Pagination Fixtures" m3-admin-a@example.test &&
  bootstrap m3-revocation-chromium "M3 Revocation chromium" m3-admin-a@example.test &&
  bootstrap m3-revocation-firefox "M3 Revocation firefox" m3-admin-a@example.test &&
  bootstrap m3-revocation-webkit "M3 Revocation webkit" m3-admin-a@example.test
}
# The G10 fixture runs on the host because it also drives the database container.
m10_fixtures() {
  COMPOSE_FILE="$repo/compose.baseline.verify.yaml" G16_PROJECT="$prefix" G16_API_BASE=http://127.0.0.1:8191 \
    HARBOROPS_BROWSER_BASE_URL=http://localhost:5191 HARBOROPS_VERIFICATION_ROOT="$private" \
    node scripts/prepare-m10-browser-fixtures.mjs &&
    cp "$private/evidence/g10-browser-fixture.json" "$evidence/g10-browser-fixture.json"
}
# The browser shares the web container's network namespace.
browser() {
  # Session state stays in the private folder, outside the evidence set.
  docker run --rm --ipc=host --network "container:$prefix-web-1" -v "$repo:/repo" -w /repo/tests/browser \
    -v "$private:/e/private" -e HARBOROPS_VERIFICATION_ROOT=/e/private -e HARBOROPS_SOURCE_SHA \
    -e HARBOROPS_BROWSER_BASE_URL=http://localhost -e HARBOROPS_TEST_USER_PASSWORD \
    -e HARBOROPS_M3_FIXTURES=1 -e HARBOROPS_M4_FIXTURES=1 -e HARBOROPS_M5_FIXTURES=1 \
    -e HARBOROPS_M6_FIXTURES=1 -e HARBOROPS_M10_FIXTURES=1 -e HARBOROPS_M12_FIXTURES=1 \
    -e HARBOROPS_M13_FIXTURES=1 -e HARBOROPS_M15_LIVE_FIXTURE -e HARBOROPS_G3_JSON_REPORT \
    "$browser_image" bash -c "$*"
}
# Restarting the API resets its in-memory rate limits.
restart_api() {
  compose restart api >/dev/null
  for _ in $(seq 1 60); do
    docker exec "$prefix-web-1" wget -q -O /dev/null http://127.0.0.1/api/v1/system/baseline && break
    sleep 1
  done
}
# A live KPI snapshot holds one of the two per-user slots for ten minutes, across
# sessions. Every specification signs in the same synthetic users, so disposable
# snapshots left by earlier runs are removed; the quota itself is unchanged.
reset_report_snapshots() {
  compose exec -T postgres psql -X -U harborops -d harborops -Atq -v ON_ERROR_STOP=1 \
    -c "WITH d AS (DELETE FROM operational_kpi_reports RETURNING 1) SELECT 'removed kpi snapshots: '||count(*) FROM d"
}
run_browsers() {
  local engine name failed=0
  local out="$evidence/playwright"
  for engine in ${HARBOROPS_BASE_ENGINES:-chromium firefox webkit}; do
    for name in "$@"; do
      restart_api
      reset_report_snapshots
      # Fixture sessions idle out and the logout case ends one of them.
      if [[ "${HARBOROPS_M15_LIVE_FIXTURE:-}" == 1 ]]; then
        browser "cd /repo && node scripts/prepare-m15-browser-fixtures.mjs --refresh-sessions-only" || failed=1
      fi
      rm -rf tests/browser/test-results
      export HARBOROPS_G3_JSON_REPORT="/repo/tests/browser/test-results/report.json"
      if ! browser "npx playwright test specs/$name.spec.mjs --project=$engine --workers=1"; then
        failed=1; echo "FAILED $engine/$name"
        [[ -d tests/browser/test-results/artifacts ]] && cp -r tests/browser/test-results/artifacts "$out/artifacts-$engine-$name"
      fi
      cp tests/browser/test-results/report.json "$out/$engine-$name.json" || failed=1
    done
  done
  rm -rf tests/browser/test-results
  return "$failed"
}

# M18 journeys run with the incident feature switched on, against their own
# two-organization fixture. The default product (feature off) is what the other
# browser specifications exercise. Database, API, web preview and browsers share
# one network namespace; the fixture and sessions stay in the private folder.
incident_seed() {
  docker run --rm --name "$prefix-sdk" --ulimit core=0 --network "container:$pg" \
    -v "$repo:/src" -v "$root:/cache" -v "$evidence:/evidence" -v "$private:/g18-private" -w /src \
    -e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages \
    -e DOTNET_CLI_HOME=/cache/cache/dotnet-home -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp \
    -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G18_BROWSER_FIXTURE=/g18-private/g18/fixture.json \
    -e HARBOROPS_TEST_DB="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops" \
    "$sdk_image" dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build \
    --filter FullyQualifiedName~M18BrowserSeedTests --logger "trx;LogFileName=base-incident-seed.trx" \
    --results-directory /evidence/trx
}
fixture_field() {
  node -e 'const f=JSON.parse(require("node:fs").readFileSync(process.argv[1]));process.stdout.write(f[process.argv[2]])' \
    "$private/g18/fixture.json" "$1"
}
incident_services() {
  remove_incidents
  docker run -d --name "$prefix-g18-api" --network "container:$pg" -v "$repo:/src:ro" \
    -w /src/src/HarborOps.Api/bin/Release/net10.0 \
    -e ASPNETCORE_ENVIRONMENT=Development -e ASPNETCORE_URLS=http://127.0.0.1:8080 \
    -e ConnectionStrings__HarborOps="$(fixture_field apiConnection)" -e Identity__AllowInsecureLoopbackHttp=true \
    -e Identity__KeyRingPath=/tmp/keys -e M10CorrectionProof__Key="$(fixture_field correctionKey)" \
    -e M12ExportProof__Key="$(fixture_field exportKey)" -e M18__EnableIncidents=true -e M18__RequestsPerMinute=600 \
    "$sdk_image" dotnet HarborOps.Api.dll >/dev/null
  docker run -d --name "$prefix-g18-web" --network "container:$pg" -v "$repo:/repo:ro" node:24-bookworm-slim bash -c \
    'set -e; mkdir /tmp/w; cd /repo/web; tar --exclude=node_modules --exclude=dist -cf - . | tar -xf - -C /tmp/w
     cd /tmp/w; npm ci --no-audit --no-fund; VITE_M18_ENABLED=true npx vite build
     exec npx vite preview --host 127.0.0.1 --port 15183 --strictPort' >/dev/null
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
  local engine failed=0 out="$evidence/playwright-incidents"
  rm -rf "$out"; mkdir -p "$out"
  for engine in chromium firefox webkit; do
    # The sign-in limiter is in memory, so each engine gets a fresh API process.
    docker restart "$prefix-g18-api" >/dev/null
    incident_ready || return 1
    docker run --rm --ipc=host --network "container:$pg" -v "$repo:/repo" -w /repo/tests/browser \
      -v "$private:/g18-private" -v "$out:/out" \
      -e HARBOROPS_BROWSER_BASE_URL=http://127.0.0.1:15183 -e HARBOROPS_G18_FIXTURE=/g18-private/g18/fixture.json \
      -e HARBOROPS_G18_STATE_DIR="/g18-private/g18/state-$engine" \
      -e HARBOROPS_G18_ARTIFACTS="/g18-private/g18/artifacts-$engine" \
      -e HARBOROPS_G18_JSON_REPORT="/out/$engine.json" \
      "$browser_image" node node_modules/@playwright/test/cli.js test -c playwright.g18.config.mjs --project="$engine" || failed=1
    node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1])).stats;
      console.log(process.argv[2]+": passed="+s.expected+" failed="+s.unexpected+" flaky="+s.flaky+" skipped="+s.skipped);
      process.exit(s.expected>0&&!s.unexpected&&!s.flaky&&!s.skipped?0:1)' "$out/$engine.json" "$engine" || failed=1
    # Screenshots and error context only: traces carry session state.
    if [[ -d "$private/g18/artifacts-$engine" ]]; then
      (cd "$private/g18/artifacts-$engine" && find . -type f \( -name '*.png' -o -name '*.md' \) -exec cp --parents {} "$out" \;)
    fi
  done
  docker logs "$prefix-g18-api" > "$evidence/incidents-api.log" 2>&1
  return "$failed"
}
stage_incidents() {
  take_lock incidents
  export HARBOROPS_SOURCE_SHA="$sha"
  mkdir -p "$private/g18"
  rm -f "$private/g18/fixture.json"
  step incidents-database start_pg || return 1
  step incidents-seed incident_seed || return 1
  step incidents-services incident_services || return 1
  step incidents-dependencies docker run --rm -v "$repo:/repo" -w /repo/tests/browser "$browser_image" npm ci --no-audit --no-fund || return 1
  step browsers-incidents run_incidents
}

stage_seal() {
  local archive="$root/archives"
  # Stop containers first: the cleanup trap cannot write its log once the evidence is read-only.
  remove_pg; remove_stack
  mkdir -p "$archive"
  (cd "$evidence" && find . -type f ! -name manifest.sha256 -print0 | sort -z | xargs -0 sha256sum > manifest.sha256)
  local name="base-$sha-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  tar --force-local -czf "$archive/$name" -C "$root/evidence" "$sha"
  (cd "$archive" && sha256sum "$name" > "$name.sha256" && cat "$name.sha256")
  sha256sum "$evidence/manifest.sha256"
  attrib.exe +R "$(cygpath -w "$evidence")\\*" /S /D || true
  attrib.exe +R "$(cygpath -w "$archive")\\$name*" || true
}

stages=("$@")
[[ ${#stages[@]} -gt 0 ]] || stages=(build web tests isolated browsers incidents seal)
overall=0
for name in "${stages[@]}"; do
  before=$overall
  "stage_$name" || overall=1
  [[ "$before" == "$overall" ]] || echo "STAGE FAILED: $name"
  drop_lock
  [[ "$name" == build && "$overall" != 0 ]] && break
done
exit "$overall"
