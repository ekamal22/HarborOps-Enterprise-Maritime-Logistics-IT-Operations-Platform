#!/usr/bin/env bash
# Disposable local M14/G14 technical verification, derived from scripts/verify-baseline-local.sh. Usage:
#   HARBOROPS_VERIFICATION_ROOT=E:/.../g14 bash scripts/verify-m14-local.sh [stage...]
# Stages: build web tests isolated mutations browsers offline incidents seal. All run when none is named.
# HARBOROPS_M14_REHEARSAL=1 permits a dirty checkout and the narrowing variables
# HARBOROPS_M14_FILTER, HARBOROPS_M14_ENGINES, HARBOROPS_M14_SPECS, HARBOROPS_M14_MUTATIONS;
# such a run is never evidence.
# HARBOROPS_M14_MEMORY (for example 4g) caps each .NET SDK container on a shared machine.
# G15 fanout/scale, plan probe, crash probe and the G13 realistic-volume budget
# (M13ScaleLoadTests) need dedicated runners and are not run here.
# "browsers" runs every specification of the product; "offline" repeats the map journeys on a
# stack whose network has no route outside; "incidents" runs the M18 journeys.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
root="${HARBOROPS_VERIFICATION_ROOT:-}"
case "$root" in [Ee]:/*/g14|[Ee]:/*/g14/*) ;; *) echo "E: verification root under /g14 required (forward slashes)" >&2; exit 2 ;; esac
repo="$(pwd -W)"
case "$repo" in [Ee]:/*) ;; *) echo "Checkout must be on E:" >&2; exit 2 ;; esac
sha="$(git rev-parse HEAD)"
rehearsal="${HARBOROPS_M14_REHEARSAL:-0}"
if [[ "$rehearsal" != 1 && -n "$(git status --porcelain)" ]]; then echo "Clean checkout required" >&2; exit 2; fi
if [[ "$rehearsal" != 1 && -n "${HARBOROPS_M14_FILTER:-}${HARBOROPS_M14_ENGINES:-}${HARBOROPS_M14_SPECS:-}${HARBOROPS_M14_MUTATIONS:-}" ]]; then
  echo "Narrowing variables are rehearsal only" >&2; exit 2
fi
evidence="$root/evidence/$sha"
[[ "$rehearsal" == 1 ]] && evidence="$root/dev"
private="$root/private"
mkdir -p "$evidence/trx" "$root/cache/tmp" "$root/cache/npm" "$root/cache/nuget" "$root/cache/dotnet-home" "$private"
export TMPDIR="$root/cache/tmp" TMP="$root/cache/tmp" TEMP="$root/cache/tmp" npm_config_cache="$root/cache/npm"
lock=/e/HarborOps-Verification/program/locks/heavy
pg=ho-m14-pg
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
  echo "ho-m14 $(date -Iseconds) $1" > "$lock/holder"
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
remove_incidents() { docker rm -f -v ho-m14-g18-api ho-m14-g18-web >/dev/null 2>&1 || true; }
remove_pg() { remove_incidents; docker rm -f -v "$pg" >/dev/null 2>&1 || true; }
compose_offline=0
compose() {
  local files=(-f "$repo/compose.m14.verify.yaml")
  [[ "$compose_offline" == 1 ]] && files+=(-f "$repo/compose.m14.offline.yaml")
  docker compose -p ho-m14 "${files[@]}" "$@"
}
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
  docker build -f docker/postgres/Dockerfile -t ho-m14-postgres:16.15-rootless . >/dev/null
  docker run -d --name "$pg" --label harborops.m14=disposable --ulimit core=0 \
    -v /var/lib/postgresql/data --cap-drop ALL --security-opt no-new-privileges \
    -e POSTGRES_DB=harborops_integration -e POSTGRES_USER=harborops -e POSTGRES_HOST_AUTH_METHOD=trust \
    ho-m14-postgres:16.15-rootless
  for _ in $(seq 1 45); do
    docker exec "$pg" pg_isready -h 127.0.0.1 -U harborops -d harborops_integration && return 0
    sleep 2
  done
  return 1
}
sdk() {
  docker run --rm --name ho-m14-sdk ${HARBOROPS_M14_MEMORY:+--memory=$HARBOROPS_M14_MEMORY} --ulimit core=0 --network "container:$pg" \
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
  step build sdk "dotnet restore HarborOps.sln && dotnet build HarborOps.sln -c Release --no-restore -warnaserror"
  step nuget-advisories sdk "dotnet list HarborOps.sln package --vulnerable --include-transitive > /evidence/nuget-vulnerable.txt 2>&1 && ! grep -Eiq 'has the following vulnerable packages|NU1900|NU1301|Unable to load the service index' /evidence/nuget-vulnerable.txt"
}
stage_web() {
  take_lock web
  step web bash -c 'npm --prefix web ci --no-audit --no-fund && npm --prefix web test && npm --prefix web run build && ls -l web/dist/assets'
  step runner-tests node --test scripts/m14-mutation-core.test.mjs
  step npm-advisories-web npm --prefix web audit
  step npm-advisories-browser bash -c 'npm --prefix tests/browser ci --no-audit --no-fund && npm --prefix tests/browser audit'
  step documentation bash -c 'node scripts/render-execution-graph.mjs --check && node scripts/check-planning-docs.mjs'
  # The built bundle must not name a tile or font host.
  step bundle-hosts bash -c '! grep -rEhio "https?://[a-z0-9.-]*(tile|openstreetmap|mapbox|maptiler|googleapis|gstatic|cartocdn|arcgis|jsdelivr|unpkg|naturalearthdata)[a-z0-9.-]*" web/dist'
}
stage_tests() {
  take_lock tests
  ensure_built
  local failed=0
  if [[ -n "${HARBOROPS_M14_FILTER:-}" ]]; then
    step tests-filtered dotnet_test Integration m14-filtered "$HARBOROPS_M14_FILTER"
    return
  fi
  step tests-Unit dotnet_test Unit m14-Unit "" || failed=1
  step tests-Contract dotnet_test Contract m14-Contract "" || failed=1
  local filter="FullyQualifiedName!~M13ScaleLoadTests" name
  for name in "${isolated_cases[@]}"; do filter+="&FullyQualifiedName!~$name"; done
  step tests-Integration dotnet_test Integration m14-Integration "$filter" || failed=1
  step tests-routemap-repeat dotnet_test Integration m14-routemap-repeat "FullyQualifiedName~RouteMapHttpTests" || failed=1
  return "$failed"
}
stage_isolated() {
  take_lock isolated
  local name label failed=0
  for name in "${isolated_cases[@]}"; do
    label="${name##*.}"
    step "isolated-database-$label" start_pg || return 1
    step "tests-isolated-$label" dotnet_test Integration "m14-isolated-$label" "FullyQualifiedName~$name" || failed=1
  done
  return "$failed"
}

stack_secrets() {
  export HARBOROPS_SOURCE_SHA="$sha"
  mkdir -p "$private/evidence"
  export HARBOROPS_DB_PASSWORD="disposable-m14-owner" HARBOROPS_API_DB_PASSWORD="disposable-m14-api"
  export HARBOROPS_WORKER_DB_PASSWORD="disposable-m14-worker"
  export HARBOROPS_M10_CORRECTION_PROOF_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  export HARBOROPS_M12_EXPORT_PROOF_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  HARBOROPS_TEST_USER_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
  export HARBOROPS_TEST_USER_PASSWORD
}
stage_browsers() {
  take_lock browsers
  export HARBOROPS_SOURCE_SHA="$sha"
  # The fixture scripts write their own witness files under the root they are given.
  mkdir -p "$private/evidence"
  stack_secrets
  remove_pg
  stack_started=1
  step compose-up compose up -d --build --wait --wait-timeout 300 || return 1
  step accounts provision_accounts || return 1
  step organizations bootstrap_organizations || return 1
  step browser-dependencies docker run --rm -v "$repo:/repo" -w /repo/tests/browser "$browser_image" npm ci --no-audit --no-fund || return 1
  step browser-fixtures browser "cd /repo && node scripts/prepare-m3-browser-fixtures.mjs && node scripts/prepare-m4-browser-fixtures.mjs && node scripts/prepare-m5-browser-fixtures.mjs && node scripts/prepare-m6-browser-fixtures.mjs" || return 1
  restart_api
  step browser-fixtures-m10 m10_fixtures || return 1
  restart_api
  step browser-fixtures-m14 browser "cd /repo && node scripts/prepare-m14-browser-fixtures.mjs" || return 1
  rm -rf "$evidence/playwright"; mkdir -p "$evidence/playwright"
  local failed=0 spec name main=() notification=()
  for spec in ${HARBOROPS_M14_SPECS:-$(cd tests/browser/specs && ls *.spec.mjs | sed 's/\.spec\.mjs$//')}; do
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
  bootstrap m3-revocation-webkit "M3 Revocation webkit" m3-admin-a@example.test &&
  bootstrap m14-map "M14 Map Terminal" m3-admin-a@example.test &&
  bootstrap m14-empty "M14 Empty Terminal" m3-admin-a@example.test
}
# The G10 fixture runs on the host because it also drives the database container.
m10_fixtures() {
  COMPOSE_FILE="$repo/compose.m14.verify.yaml" G16_PROJECT=ho-m14 G16_API_BASE=http://127.0.0.1:8194 \
    HARBOROPS_BROWSER_BASE_URL=http://localhost:5194 HARBOROPS_VERIFICATION_ROOT="$private" \
    node scripts/prepare-m10-browser-fixtures.mjs &&
    cp "$private/evidence/g10-browser-fixture.json" "$evidence/g10-browser-fixture.json"
}
# The browser shares the web container's network namespace.
browser() {
  # Session state stays in the private folder, outside the evidence set.
  docker run --rm --ipc=host --network "container:ho-m14-web-1" -v "$repo:/repo" -w /repo/tests/browser \
    -v "$private:/e/private" -e HARBOROPS_VERIFICATION_ROOT=/e/private -e HARBOROPS_SOURCE_SHA \
    -e HARBOROPS_BROWSER_BASE_URL=http://localhost -e HARBOROPS_TEST_USER_PASSWORD \
    -e HARBOROPS_M3_FIXTURES=1 -e HARBOROPS_M4_FIXTURES=1 -e HARBOROPS_M5_FIXTURES=1 \
    -e HARBOROPS_M6_FIXTURES=1 -e HARBOROPS_M10_FIXTURES=1 -e HARBOROPS_M12_FIXTURES=1 \
    -e HARBOROPS_M13_FIXTURES=1 -e HARBOROPS_M14_FIXTURES=1 -e HARBOROPS_M15_LIVE_FIXTURE -e HARBOROPS_G3_JSON_REPORT \
    "$browser_image" bash -c "$*"
}
# Restarting the API resets its in-memory rate limits.
restart_api() {
  compose restart api >/dev/null
  for _ in $(seq 1 60); do
    docker exec ho-m14-web-1 wget -q -O /dev/null http://127.0.0.1/api/v1/system/baseline && break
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
  for engine in ${HARBOROPS_M14_ENGINES:-chromium firefox webkit}; do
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
  docker run --rm --name ho-m14-sdk ${HARBOROPS_M14_MEMORY:+--memory=$HARBOROPS_M14_MEMORY} --ulimit core=0 --network "container:$pg" \
    -v "$repo:/src" -v "$root:/cache" -v "$evidence:/evidence" -v "$private:/g18-private" -w /src \
    -e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages \
    -e DOTNET_CLI_HOME=/cache/cache/dotnet-home -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp \
    -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G18_BROWSER_FIXTURE=/g18-private/g18/fixture.json \
    -e HARBOROPS_TEST_DB="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops" \
    "$sdk_image" dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build \
    --filter FullyQualifiedName~M18BrowserSeedTests --logger "trx;LogFileName=m14-incident-seed.trx" \
    --results-directory /evidence/trx
}
fixture_field() {
  node -e 'const f=JSON.parse(require("node:fs").readFileSync(process.argv[1]));process.stdout.write(f[process.argv[2]])' \
    "$private/g18/fixture.json" "$1"
}
incident_services() {
  remove_incidents
  docker run -d --name ho-m14-g18-api --network "container:$pg" -v "$repo:/src:ro" \
    -w /src/src/HarborOps.Api/bin/Release/net10.0 \
    -e ASPNETCORE_ENVIRONMENT=Development -e ASPNETCORE_URLS=http://127.0.0.1:8080 \
    -e ConnectionStrings__HarborOps="$(fixture_field apiConnection)" -e Identity__AllowInsecureLoopbackHttp=true \
    -e Identity__KeyRingPath=/tmp/keys -e M10CorrectionProof__Key="$(fixture_field correctionKey)" \
    -e M12ExportProof__Key="$(fixture_field exportKey)" -e M18__EnableIncidents=true -e M18__RequestsPerMinute=600 \
    "$sdk_image" dotnet HarborOps.Api.dll >/dev/null
  docker run -d --name ho-m14-g18-web --network "container:$pg" -v "$repo:/repo:ro" node:24-bookworm-slim bash -c \
    'set -e; mkdir /tmp/w; cd /repo/web; tar --exclude=node_modules --exclude=dist -cf - . | tar -xf - -C /tmp/w
     cd /tmp/w; npm ci --no-audit --no-fund; VITE_M18_ENABLED=true npx vite build
     exec npx vite preview --host 127.0.0.1 --port 15183 --strictPort' >/dev/null
  incident_ready
}
incident_ready() {
  for _ in $(seq 1 120); do
    docker exec ho-m14-g18-web node -e 'fetch("http://127.0.0.1:15183/health/ready").then(()=>fetch("http://127.0.0.1:8080/health/ready")).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' && return 0
    sleep 2
  done
  docker logs ho-m14-g18-web; docker logs ho-m14-g18-api
  return 1
}
run_incidents() {
  local engine failed=0 out="$evidence/playwright-incidents"
  rm -rf "$out"; mkdir -p "$out"
  for engine in chromium firefox webkit; do
    # The sign-in limiter is in memory, so each engine gets a fresh API process.
    docker restart ho-m14-g18-api >/dev/null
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
  docker logs ho-m14-g18-api > "$evidence/incidents-api.log" 2>&1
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

# sdk_tree <source directory> <command>: the SDK container on a throwaway source copy.
sdk_tree() {
  local source="$1"; shift
  docker run --rm --name ho-m14-sdk ${HARBOROPS_M14_MEMORY:+--memory=$HARBOROPS_M14_MEMORY} --ulimit core=0 --network "container:$pg" \
    -v "$source:/src" -v "$root:/cache" -v "$evidence:/evidence" -w /src \
    -e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages \
    -e NUGET_HTTP_CACHE_PATH=/cache/cache/nuget/http -e DOTNET_CLI_HOME=/cache/cache/dotnet-home \
    -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp \
    -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G13_EXCLUSIVE_POSTGRES=1 \
    -e HARBOROPS_TEST_DB="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops" \
    "$sdk_image" bash -c "$*"
}
stage_mutations() {
  take_lock mutations
  docker inspect "$pg" >/dev/null 2>&1 || step database start_pg
  local tree="$root/cache/tmp/mutation-$sha"
  rm -rf "$tree"; mkdir -p "$tree"
  if [[ "$rehearsal" == 1 ]]; then
    git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$tree"
  else
    git archive "$sha" | tar -xf - -C "$tree"
  fi
  mkdir -p "$tree/web/node_modules"
  cp -r web/node_modules/. "$tree/web/node_modules/"
  step mutation-baseline sdk_tree "$tree" "dotnet restore HarborOps.sln && dotnet build HarborOps.sln -c Release --no-restore"
  step mutations node scripts/run-m14-mutations.mjs "$tree" "$evidence" "$pg" "$root"
  rm -rf "$tree"
}
# The map journeys again on a stack whose only network is internal, so nothing outside it is reachable.
offline_proof() {
  docker network inspect ho-m14_internal --format 'internal={{.Internal}}' | tee /dev/stderr | grep -q 'internal=true' || return 1
  browser 'node -e "fetch(\"https://registry.npmjs.org/\",{signal:AbortSignal.timeout(8000)}).then(()=>{console.log(\"EXTERNAL REACHABLE\");process.exit(1)},e=>console.log(\"external unreachable: \"+(e.cause?.code||e.name)))"'
}
run_offline() {
  local engine failed=0 out="$evidence/playwright-offline"
  rm -rf "$out"; mkdir -p "$out"
  for engine in ${HARBOROPS_M14_ENGINES:-chromium firefox webkit}; do
    restart_api
    rm -rf tests/browser/test-results
    export HARBOROPS_G3_JSON_REPORT="/repo/tests/browser/test-results/report.json"
    browser "npx playwright test specs/route-map.spec.mjs --project=$engine --workers=1" || failed=1
    cp tests/browser/test-results/report.json "$out/$engine-route-map.json" || failed=1
    node -e 'const s=JSON.parse(require("node:fs").readFileSync(process.argv[1])).stats;
      console.log(process.argv[2]+": passed="+s.expected+" failed="+s.unexpected+" flaky="+s.flaky+" skipped="+s.skipped);
      process.exit(s.expected>0&&!s.unexpected&&!s.flaky&&!s.skipped?0:1)' "$out/$engine-route-map.json" "$engine" || failed=1
  done
  rm -rf tests/browser/test-results
  return "$failed"
}
stage_offline() {
  take_lock offline
  stack_secrets
  remove_pg; remove_stack
  compose_offline=1
  stack_started=1
  step offline-compose-up compose up -d --build --wait --wait-timeout 300 || return 1
  step offline-accounts provision_accounts || return 1
  step offline-organizations bootstrap_organizations || return 1
  step offline-proof offline_proof || return 1
  step offline-fixtures browser "cd /repo && node scripts/prepare-m3-browser-fixtures.mjs && node scripts/prepare-m4-browser-fixtures.mjs && node scripts/prepare-m5-browser-fixtures.mjs && node scripts/prepare-m6-browser-fixtures.mjs" || return 1
  restart_api
  step offline-fixtures-m14 browser "cd /repo && node scripts/prepare-m14-browser-fixtures.mjs" || return 1
  local failed=0
  step offline-journeys run_offline || failed=1
  step offline-compose-logs compose logs --no-color --timestamps
  remove_stack
  compose_offline=0
  return "$failed"
}

stage_seal() {
  local archive="$root/archives"
  # Stop containers first: the cleanup trap cannot write its log once the evidence is read-only.
  remove_pg; remove_stack
  mkdir -p "$archive"
  (cd "$evidence" && find . -type f ! -name manifest.sha256 -print0 | sort -z | xargs -0 sha256sum > manifest.sha256)
  local name="m14-$sha-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  tar --force-local -czf "$archive/$name" -C "$root/evidence" "$sha"
  (cd "$archive" && sha256sum "$name" > "$name.sha256" && cat "$name.sha256")
  sha256sum "$evidence/manifest.sha256"
  attrib.exe +R "$(cygpath -w "$evidence")\\*" /S /D || true
  attrib.exe +R "$(cygpath -w "$archive")\\$name*" || true
}

stages=("$@")
[[ ${#stages[@]} -gt 0 ]] || stages=(build web tests isolated mutations browsers offline incidents seal)
overall=0
for name in "${stages[@]}"; do
  before=$overall
  "stage_$name" || overall=1
  [[ "$before" == "$overall" ]] || echo "STAGE FAILED: $name"
  drop_lock
  [[ "$name" == build && "$overall" != 0 ]] && break
done
exit "$overall"
