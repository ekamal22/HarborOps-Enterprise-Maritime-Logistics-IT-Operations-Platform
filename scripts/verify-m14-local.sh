#!/usr/bin/env bash
# Disposable local M14/G14 technical verification. Usage:
#   HARBOROPS_VERIFICATION_ROOT=E:/.../g14 bash scripts/verify-m14-local.sh [stage...]
# Stages: build web tests mutations browsers seal. All run when none is named.
# HARBOROPS_M14_REHEARSAL=1 permits a dirty checkout; such a run is never gate evidence.
# The database container is exclusive to this run, so the G12/G13 role-mutating cases are enabled.
# G15 fanout/scale, plan probe and crash probe cases stay skipped; they need their own runners.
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
evidence="$root/evidence/$sha"
[[ "$rehearsal" == 1 ]] && evidence="$root/dev"
mkdir -p "$evidence/trx" "$root/cache/tmp" "$root/cache/npm" "$root/cache/nuget" "$root/cache/dotnet-home" "$root/private/evidence"
export TMPDIR="$root/cache/tmp" TMP="$root/cache/tmp" TEMP="$root/cache/tmp" npm_config_cache="$root/cache/npm"
lock=/e/HarborOps-Verification/program/locks/heavy
pg=ho-m14-pg
sdk_image=mcr.microsoft.com/dotnet/sdk:10.0
browser_image=mcr.microsoft.com/playwright:v1.64.1-noble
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
remove_pg() { docker rm -f -v "$pg" >/dev/null 2>&1 || true; }
compose() { docker compose -p ho-m14 -f "$repo/compose.m14.verify.yaml" "$@"; }
remove_stack() { compose down --volumes --remove-orphans >> "$evidence/compose-down.log" 2>&1 || true; }
cleanup() { local rc=$?; trap - EXIT; remove_pg; remove_stack; drop_lock; echo "runner exit $rc"; exit "$rc"; }
trap cleanup EXIT

start_pg() {
  remove_pg
  docker build -f docker/postgres/Dockerfile -t ho-m14-postgres:16.15-rootless . >/dev/null
  docker run -d --name "$pg" --label harborops.m14=disposable --ulimit core=0 \
    -v /var/lib/postgresql/data --cap-drop ALL --security-opt no-new-privileges \
    -e POSTGRES_DB=harborops_integration -e POSTGRES_USER=harborops -e POSTGRES_HOST_AUTH_METHOD=trust \
    ho-m14-postgres:16.15-rootless
  for _ in $(seq 1 45); do
    docker exec "$pg" pg_isready -U harborops -d harborops_integration && return 0
    sleep 2
  done
  return 1
}
# sdk <source directory> <command>: runs inside the .NET SDK container beside the database.
sdk() {
  local source="$1"; shift
  docker run --rm --ulimit core=0 --network "container:$pg" \
    -v "$source:/src" -v "$root:/cache" -v "$evidence:/evidence" -w /src \
    -e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages \
    -e NUGET_HTTP_CACHE_PATH=/cache/cache/nuget/http -e DOTNET_CLI_HOME=/cache/cache/dotnet-home \
    -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp \
    -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G13_EXCLUSIVE_POSTGRES=1 \
    -e HARBOROPS_TEST_DB="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops" \
    "$sdk_image" bash -c "$*"
}

stage_build() {
  take_lock build
  step preflight bash -c 'git rev-parse HEAD; git status --porcelain; node --version; npm --version; docker version; docker compose version'
  step database start_pg
  step build sdk "$repo" "dotnet restore HarborOps.sln && dotnet build HarborOps.sln -c Release --no-restore -warnaserror"
  step nuget-advisories sdk "$repo" "dotnet list HarborOps.sln package --vulnerable --include-transitive > /evidence/nuget-vulnerable.txt 2>&1 && ! grep -Eiq 'has the following vulnerable packages|NU1900|NU1301|Unable to load the service index' /evidence/nuget-vulnerable.txt"
}
stage_web() {
  take_lock web
  step web bash -c 'npm --prefix web ci --no-audit --no-fund && npm --prefix web test && npm --prefix web run build && ls -l web/dist/assets'
  step npm-advisories-web npm --prefix web audit --audit-level=high
  step npm-advisories-browser bash -c 'npm --prefix tests/browser ci --no-audit --no-fund && npm --prefix tests/browser audit --audit-level=high'
  step documentation bash -c 'node scripts/render-execution-graph.mjs --check && node scripts/check-planning-docs.mjs'
  # The built bundle must not name a tile or font host.
  step bundle-hosts bash -c '! grep -rEhio "https?://[a-z0-9.-]*(tile|openstreetmap|mapbox|maptiler|googleapis|gstatic|cartocdn|arcgis|jsdelivr|unpkg|naturalearthdata)[a-z0-9.-]*" web/dist'
}
stage_tests() {
  take_lock tests
  docker inspect "$pg" >/dev/null 2>&1 || step database start_pg
  local failed=0
  if [[ "$rehearsal" == 1 && -n "${HARBOROPS_M14_FILTER:-}" ]]; then
    step tests-filtered sdk "$repo" "dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build --filter '$HARBOROPS_M14_FILTER' --logger 'trx;LogFileName=m14-filtered.trx' --results-directory /evidence/trx"
    return
  fi
  for kind in Unit Contract Integration; do
    # The G13 realistic-volume capacity budget is a dedicated-runner measurement and is excluded here.
    local filter=""
    [[ "$kind" == Integration ]] && filter="--filter 'FullyQualifiedName!~M13ScaleLoadTests'"
    step "tests-$kind" sdk "$repo" "dotnet test tests/HarborOps.${kind}Tests/HarborOps.${kind}Tests.csproj -c Release --no-build $filter --logger 'trx;LogFileName=m14-$kind.trx' --results-directory /evidence/trx" || failed=1
  done
  step tests-routemap-repeat sdk "$repo" "dotnet test tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj -c Release --no-build --filter FullyQualifiedName~RouteMapHttpTests --logger 'trx;LogFileName=m14-routemap-repeat.trx' --results-directory /evidence/trx" || failed=1
  return "$failed"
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
  step mutation-baseline sdk "$tree" "dotnet restore HarborOps.sln && dotnet build HarborOps.sln -c Release --no-restore"
  step mutations node scripts/run-m14-mutations.mjs "$tree" "$evidence" "$pg" "$root"
  rm -rf "$tree"
}

stage_browsers() {
  take_lock browsers
  export HARBOROPS_SOURCE_SHA="$sha"
  export HARBOROPS_DB_PASSWORD="disposable-m14-owner" HARBOROPS_API_DB_PASSWORD="disposable-m14-api"
  export HARBOROPS_WORKER_DB_PASSWORD="disposable-m14-worker"
  export HARBOROPS_M10_CORRECTION_PROOF_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  export HARBOROPS_M12_EXPORT_PROOF_KEY="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
  HARBOROPS_TEST_USER_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
  export HARBOROPS_TEST_USER_PASSWORD
  remove_pg
  step compose-up compose up -d --build --wait --wait-timeout 300
  step accounts provision_accounts
  step organizations bootstrap_organizations
  step browser-dependencies docker run --rm -v "$repo:/repo" -w /repo/tests/browser "$browser_image" npm ci --no-audit --no-fund
  step offline-proof offline_proof
  step browser-fixtures browser "cd /repo && node scripts/prepare-m3-browser-fixtures.mjs && node scripts/prepare-m4-browser-fixtures.mjs && node scripts/prepare-m5-browser-fixtures.mjs && node scripts/prepare-m6-browser-fixtures.mjs" || return 1
  restart_api
  step browser-fixtures-m14 browser "cd /repo && node scripts/prepare-m14-browser-fixtures.mjs" || return 1
  step browsers run_browsers
  step compose-logs compose logs --no-color --timestamps
  remove_stack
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
# The browser shares the web container's network namespace, which is on an internal network.
browser() {
  # Fixture session state stays in the private folder, outside the evidence set.
  docker run --rm --ipc=host --network "container:ho-m14-web-1" -v "$repo:/repo" -w /repo/tests/browser \
    -v "$root/private:/e/private" -e HARBOROPS_VERIFICATION_ROOT=/e/private -e HARBOROPS_SOURCE_SHA \
    -e HARBOROPS_BROWSER_BASE_URL=http://localhost -e HARBOROPS_TEST_USER_PASSWORD \
    -e HARBOROPS_M3_FIXTURES=1 -e HARBOROPS_M4_FIXTURES=1 -e HARBOROPS_M5_FIXTURES=1 \
    -e HARBOROPS_M6_FIXTURES=1 -e HARBOROPS_M12_FIXTURES=1 -e HARBOROPS_M13_FIXTURES=1 \
    -e HARBOROPS_M14_FIXTURES=1 -e HARBOROPS_G3_JSON_REPORT \
    "$browser_image" bash -c "$*"
}
offline_proof() {
  docker network inspect ho-m14_internal --format 'internal={{.Internal}}' | tee /dev/stderr | grep -q 'internal=true'
  browser 'node -e "fetch(\"https://registry.npmjs.org/\",{signal:AbortSignal.timeout(8000)}).then(()=>{console.log(\"EXTERNAL REACHABLE\");process.exit(1)},e=>console.log(\"external unreachable: \"+(e.cause?.code||e.name)))"'
}
# Restarting the API between groups resets its in-memory login rate limit.
restart_api() {
  compose restart api >/dev/null
  for _ in $(seq 1 60); do
    docker exec ho-m14-web-1 wget -q -O /dev/null http://127.0.0.1/api/v1/system/baseline && break
    sleep 1
  done
}
run_browsers() {
  local engine spec name failed=0
  local out="$evidence/playwright"
  rm -rf "$out"; mkdir -p "$out"
  for engine in ${HARBOROPS_M14_ENGINES:-chromium firefox webkit}; do
    for spec in ${HARBOROPS_M14_SPECS:-tests/browser/specs/*.spec.mjs}; do
      name="$(basename "$spec" .spec.mjs)"
      restart_api
      rm -rf tests/browser/test-results
      export HARBOROPS_G3_JSON_REPORT="/repo/tests/browser/test-results/report.json"
      if ! browser "npx playwright test specs/$name.spec.mjs --project=$engine --workers=1"; then
        failed=1; echo "FAILED $engine/$name"
        [[ -d tests/browser/test-results/artifacts ]] && cp -r tests/browser/test-results/artifacts "$out/artifacts-$engine-$name"
      fi
      cp tests/browser/test-results/report.json "$out/$engine-$name.json" || failed=1
    done
  done
  node scripts/summarize-m14-browsers.mjs "$out" || failed=1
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
[[ ${#stages[@]} -gt 0 ]] || stages=(build web tests mutations browsers seal)
overall=0
for name in "${stages[@]}"; do
  before=$overall
  "stage_$name" || overall=1
  [[ "$before" == "$overall" ]] || echo "STAGE FAILED: $name"
  drop_lock
  [[ "$name" == build && "$overall" != 0 ]] && break
done
exit "$overall"
