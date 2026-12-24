#!/usr/bin/env bash
# G18 local verification stage dispatcher. It runs inside the disposable runner container
# (scripts/g18-runner.Dockerfile) on a clean checkout of one frozen revision, with the Docker socket,
# host networking and E: backed evidence. No hosted workflow is dispatched or configured.
# Usage: scripts/run-g18-local.sh <attempt-id> <stage>
# Required environment:
#   HARBOROPS_G18_ROOT       evidence root as seen by the runner (E: backed mount)
#   HARBOROPS_G18_PRIVATE    volume mounted directory for disposable secrets, never archived
#   HARBOROPS_G18_HOST_ROOT  the same evidence root as a Windows E: path, for sibling containers
# Stages: preflight source-checks build unit contract web m18-integration regress-a audit-order regress-b
#         crash-probe m12-plan m15-fanout m15-scale regression-accounting browsers journey mutations
#         inventory-after q3 reconcile manifest cleanup
set -uo pipefail
root="${HARBOROPS_G18_ROOT:?set HARBOROPS_G18_ROOT}"
private="${HARBOROPS_G18_PRIVATE:?set HARBOROPS_G18_PRIVATE}"
host_root="${HARBOROPS_G18_HOST_ROOT:?set HARBOROPS_G18_HOST_ROOT}"
case "$host_root" in [Ee]:/*) ;; *) echo "E:-backed evidence root required" >&2; exit 2 ;; esac
attempt="${1:?attempt id}"; stage="${2:?stage}"
repo="$(git rev-parse --show-toplevel)"
cd "$repo"
sha="$(git rev-parse HEAD)"
tree="$(git rev-parse 'HEAD^{tree}')"
ev="$root/evidence/$sha/$attempt"
priv="$private/$attempt"
mkdir -p "$ev/trx" "$priv"
pg_image="${G18_PG_IMAGE:-ho-m18-postgres:16.15-rootless}"
api_dll_dir="$repo/src/HarborOps.Api/bin/Release/net10.0"
it=tests/HarborOps.IntegrationTests/HarborOps.IntegrationTests.csproj
heavy='FullyQualifiedName~M13ScaleLoadTests|FullyQualifiedName~M13ConcurrentAcceptanceTests|FullyQualifiedName~M13TenantCapacityAcceptanceTests'
light='FullyQualifiedName!~M13ScaleLoadTests&FullyQualifiedName!~M13ConcurrentAcceptanceTests&FullyQualifiedName!~M13TenantCapacityAcceptanceTests'
log() { printf '%s\n' "$*" | tee -a "$ev/runner.log"; }
record() { # name exit
  printf '{"name":"%s","status":"%s","exit_code":%s,"ended_at_utc":"%s"}\n' "$1" "$([ "$2" -eq 0 ] && echo PASS || echo FAIL)" "$2" "$(date -u +%FT%TZ)" >> "$ev/stages.jsonl"
}
run() { # name command...
  local name="$1"; shift
  log "STAGE $name START $(date -u +%FT%TZ)"
  "$@" > "$ev/$name.log" 2>&1
  local rc=$?
  log "STAGE $name EXIT $rc"
  record "$name" "$rc"
  return $rc
}
owned=(--label harborops.g18=disposable --label "harborops.g18.attempt=$attempt" --ulimit core=0)
ready() { local i; for i in $(seq 1 90); do docker exec "$1" pg_isready -h 127.0.0.1 -U harborops -d harborops_integration >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
# The published ports lie in the host's ephemeral range, so an unrelated outbound connection can hold
# one for a short time. Only the container start is retried; nothing that runs tests is.
start() { # name, then docker run arguments
  local name="$1" i; shift
  for i in $(seq 1 24); do
    docker rm -f "$name" >/dev/null 2>&1
    docker run -d --name "$name" "$@" >/dev/null 2>"$ev/$name-start.log" && return 0
    grep -qE 'address already in use|port is already allocated' "$ev/$name-start.log" || break
    echo "port busy, retry $i: $name" >> "$ev/runner.log"; sleep 5
  done
  cat "$ev/$name-start.log" >&2; return 1
}
db() { # fast memory backed database: name port
  start "$1" "${owned[@]}" --tmpfs /var/lib/postgresql/data:uid=70,gid=70,mode=0700 \
    --cap-drop ALL --security-opt no-new-privileges -p "127.0.0.1:$2:5432" -e POSTGRES_DB=harborops_integration \
    -e POSTGRES_USER=harborops -e POSTGRES_HOST_AUTH_METHOD=trust "$pg_image" -c fsync=off -c max_connections=300 || return 1
  ready "$1"
}
diskdb() { # disk backed official image database for load and crash work: name port
  docker rm -f "$1" >/dev/null 2>&1; docker volume rm "$1-data" >/dev/null 2>&1
  docker volume create --label harborops.g18=disposable --label "harborops.g18.attempt=$attempt" "$1-data" >/dev/null || return 1
  start "$1" "${owned[@]}" -v "$1-data:/var/lib/postgresql/data" -p "127.0.0.1:$2:5432" \
    -e POSTGRES_DB=harborops_integration -e POSTGRES_USER=harborops -e POSTGRES_HOST_AUTH_METHOD=trust \
    postgres:16.15 -c max_connections=300 || return 1
  sleep 3; ready "$1"
}
conn() { echo "Host=127.0.0.1;Port=$1;Database=harborops_integration;Username=harborops"; }
drop() { docker logs "$1" > "$ev/$2-postgres.log" 2>&1; docker rm -f "$1" >/dev/null 2>&1; docker volume rm "$1-data" >/dev/null 2>&1 || true; }
itest() { # stage filter trx
  run "$1" dotnet test "$it" -c Release --no-build --filter "$2" --logger "trx;LogFileName=$3.trx" \
    --logger "console;verbosity=normal" --results-directory "$ev/trx"
}
load() { # stage port filter trx env-assignment...
  local name="$1" port="$2" filter="$3" trx="$4"; shift 4
  local c="ho-verify-g18-$attempt-$name"
  diskdb "$c" "$port" || { record "$name" 1; return 1; }
  ( export HARBOROPS_TEST_DB="$(conn "$port");Pooling=false" HARBOROPS_G13_EXCLUSIVE_POSTGRES=1 "$@"; itest "$name" "$filter" "$trx" )
  drop "$c" "$name"
}
api_start() { # port fixture log
  local port="$1" fixture="$2"
  field() { node -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1]));process.stdout.write(f[process.argv[2]])' "$fixture" "$1"; }
  ( cd "$api_dll_dir" && exec env ASPNETCORE_ENVIRONMENT=Development ASPNETCORE_URLS="http://127.0.0.1:$port" \
      ConnectionStrings__HarborOps="$(field apiConnection)" Identity__AllowInsecureLoopbackHttp=true \
      Identity__KeyRingPath="$priv/keys" M10CorrectionProof__Key="$(field correctionKey)" \
      M12ExportProof__Key="$(field exportKey)" M18__EnableIncidents=true M18__RequestsPerMinute=600 dotnet HarborOps.Api.dll >> "$3" 2>&1 ) &
  api_pid=$!
  local i; for i in $(seq 1 60); do curl -fsS "http://127.0.0.1:$port/health/ready" >/dev/null 2>&1 && return 0; kill -0 "$api_pid" 2>/dev/null || return 1; sleep 1; done
  return 1
}
api_stop() { [ -n "${api_pid:-}" ] && kill "$api_pid" 2>/dev/null; wait "${api_pid:-}" 2>/dev/null; api_pid=""; }
seed() { # db-port fixture-path name
  rm -f "$2"
  HARBOROPS_TEST_DB="$(conn "$1")" HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 HARBOROPS_G18_BROWSER_FIXTURE="$2" \
    itest "seed-$3" "FullyQualifiedName~M18BrowserSeedTests" "seed-$3"
}
case "$stage" in
  preflight)
    [[ -z "$(git status --porcelain)" ]] || { echo "dirty worktree: refusing to verify" >&2; record preflight 3; exit 3; }
    { echo "sha=$sha"; echo "tree=$tree"; echo "started_utc=$(date -u +%FT%TZ)"
      echo "dotnet=$(dotnet --version)"; echo "node=$(node -v)"; echo "npm=$(npm -v)"; echo "docker=$(docker --version)"
      sha256sum global.json web/package-lock.json tests/browser/package-lock.json
      echo "--- images"; docker image inspect -f '{{index .RepoTags 0}} {{.Id}}' mcr.microsoft.com/dotnet/sdk:10.0 postgres:16.15 "$pg_image" mcr.microsoft.com/playwright:v1.64.1-noble
      echo "--- containers before"; docker ps -a --format '{{.Names}} {{.Status}} {{.Label "com.docker.compose.project"}}'
      echo "--- volumes before"; docker volume ls --format '{{.Name}}'
      echo "--- disk"; df -h /work "$root"; } > "$ev/preflight.txt" 2>&1
    node scripts/g18-retained-inventory.mjs --out "$ev/retained-inventory-before.json" >> "$ev/preflight.txt" 2>&1
    record preflight $? ;;
  source-checks)
    run source-checks node scripts/check-m18-source.mjs --json "$ev/source-checks.json" ;;
  build)
    run build dotnet build HarborOps.sln -c Release -warnaserror ;;
  unit)
    run unit-tests dotnet test tests/HarborOps.UnitTests/HarborOps.UnitTests.csproj -c Release --no-build --logger "trx;LogFileName=unit.trx" --results-directory "$ev/trx" ;;
  contract)
    run contract-tests dotnet test tests/HarborOps.ContractTests/HarborOps.ContractTests.csproj -c Release --no-build --logger "trx;LogFileName=contract.trx" --results-directory "$ev/trx" ;;
  web)
    run web-install npm --prefix web ci --no-audit --no-fund
    run web-typecheck bash -c 'cd web && npx tsc -b'
    ( cd web && node --test --test-reporter=spec tests/*.test.mjs > "$ev/web-test.log" 2>&1; echo $? > "$ev/web-test.exit" )
    record web-tests "$(cat "$ev/web-test.exit")"
    run web-build npm --prefix web run build ;;
  m18-integration)
    c="ho-verify-g18-$attempt-m18"; db "$c" 55641 || { record m18-integration 1; exit 1; }
    ( export HARBOROPS_TEST_DB="$(conn 55641)" HARBOROPS_G12_EXCLUSIVE_POSTGRES=1
      itest m18-integration 'FullyQualifiedName~M18&FullyQualifiedName!~M18BrowserSeed' m18-integration )
    drop "$c" m18-integration ;;
  regress-a)
    # Every integration class except the three heavy M13 load classes, M18 included, on one database.
    # The database is kept for audit-order.
    c="ho-verify-g18-$attempt-regress-a"; db "$c" 55642 || { record regress-a 1; exit 1; }
    ( export HARBOROPS_TEST_DB="$(conn 55642)" HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 HARBOROPS_G13_EXCLUSIVE_POSTGRES=1
      itest regress-a "$light" regress-a ) ;;
  audit-order)
    # The allowlist test reads every audit row; run it again after M13 and M18 have written theirs.
    c="ho-verify-g18-$attempt-regress-a"
    ( export HARBOROPS_TEST_DB="$(conn 55642)"
      itest audit-order 'FullyQualifiedName~AuditHardeningTests.AuditMetadataKeysAndFieldNamesStayWithinTheFixedAllowlist' audit-order )
    docker exec "$c" psql -U harborops -d harborops_integration -Atc \
      "SELECT event_type, count(*) FROM audit_entries WHERE event_type='analytics.grant_updated' OR event_type LIKE 'incident.%' GROUP BY 1 ORDER BY 1" > "$ev/audit-order-events.txt"
    grep -q '^analytics.grant_updated|' "$ev/audit-order-events.txt" && grep -q '^incident\.' "$ev/audit-order-events.txt"
    record audit-order-coverage $?
    drop "$c" regress-a ;;
  regress-b)
    # Heavy load classes alone on disk so a long load run cannot skew the rest.
    load regress-b 55643 "$heavy" regress-b ;;
  crash-probe)
    c="ho-verify-g18-$attempt-crash"; diskdb "$c" 55644 || { record crash-probe 1; exit 1; }
    rm -rf "$repo/.verification/g13-g15-crash"
    ( export HARBOROPS_TEST_DB="$(conn 55644);Pooling=false" HARBOROPS_G13_EXCLUSIVE_POSTGRES=1 \
        HARBOROPS_G13_G15_CRASH_PROBE=1 HARBOROPS_CRASH_SCOPE=combined HARBOROPS_EXCLUSIVE_PG_CONTAINER="$c"
      run crash-probe python3 scripts/g13-g15-process-crash.py )
    mkdir -p "$ev/crash"; cp -r "$repo/.verification/g13-g15-crash/." "$ev/crash/"
    drop "$c" crash-probe ;;
  m12-plan)
    mkdir -p "$ev/m12-plan"
    load m12-plan 55645 'FullyQualifiedName~M12QueryPlanEvidenceTests' m12-plan \
      HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 HARBOROPS_PLAN_EVIDENCE_DIR="$ev/m12-plan" ;;
  m15-fanout)
    load m15-fanout 55646 'FullyQualifiedName~M15FanoutLoadTests' m15-fanout HARBOROPS_G15_EXCLUSIVE_FANOUT=1 ;;
  m15-scale)
    load m15-scale 55647 'FullyQualifiedName~M15ScaleLoadTests' m15-scale HARBOROPS_G15_EXCLUSIVE_SCALE=1 ;;
  regression-accounting)
    run regression-accounting node scripts/g18-regression-accounting.mjs --evidence "$ev" ;;
  browsers)
    c="ho-verify-g18-$attempt-browser"; db "$c" 55650 || { record browsers 1; exit 1; }
    fixture="$priv/browser-fixture.json"
    seed 55650 "$fixture" browser || { drop "$c" browser; record browsers 1; exit 1; }
    run browser-web-build env VITE_M18_ENABLED=true bash -c "cd web && npx vite build --outDir '$priv/dist' --emptyOutDir"
    run browser-deps npm --prefix tests/browser ci --no-audit --no-fund
    if curl -s -o /dev/null --max-time 2 http://127.0.0.1:8080/ || curl -s -o /dev/null --max-time 2 http://127.0.0.1:15183/; then
      echo "ports 8080 or 15183 are in use" >&2; record browsers 1; drop "$c" browser; exit 1
    fi
    ( cd web && exec node node_modules/vite/bin/vite.js preview --outDir "$priv/dist" --host 127.0.0.1 --port 15183 --strictPort ) > "$ev/browser-web-server.log" 2>&1 &
    web_pid=$!
    failed=0
    for engine in chromium firefox webkit; do
      # The login limiter is in memory, so each engine gets a fresh API process.
      api_start 8080 "$fixture" "$ev/browser-api.log" || { record "browser-$engine" 1; failed=1; break; }
      run "browser-$engine" docker run --rm --name "ho-verify-g18-$attempt-$engine" "${owned[@]}" --network host --ipc=host \
        -v ho-m18-work:/work -v ho-m18-private:/g18-private -v "$host_root:/evidence" \
        -e HARBOROPS_BROWSER_BASE_URL=http://127.0.0.1:15183 -e HARBOROPS_G18_FIXTURE="$fixture" \
        -e HARBOROPS_G18_STATE_DIR="$priv/state-$engine" -e HARBOROPS_G18_ARTIFACTS="$priv/artifacts-$engine" \
        -e HARBOROPS_G18_JSON_REPORT="/evidence/evidence/$sha/$attempt/browser-$engine.json" \
        -w "$repo/tests/browser" mcr.microsoft.com/playwright:v1.64.1-noble \
        node node_modules/@playwright/test/cli.js test -c playwright.g18.config.mjs --project="$engine" || failed=1
      api_stop
    done
    api_stop; kill "$web_pid" 2>/dev/null
    record browsers "$failed"
    drop "$c" browser ;;
  journey)
    c="ho-verify-g18-$attempt-journey"; db "$c" 55651 || { record journey 1; exit 1; }
    fixture="$priv/journey-fixture.json"
    seed 55651 "$fixture" journey || { drop "$c" journey; record journey 1; exit 1; }
    api_start 8081 "$fixture" "$ev/journey-api.log" || { record journey 1; drop "$c" journey; exit 1; }
    run journey node scripts/g18-fault-journey.mjs --base http://127.0.0.1:8081 --fixture "$fixture" --db-container "$c" --out "$ev/journey.json"
    api_stop
    drop "$c" journey ;;
  mutations)
    mkdir -p "$ev/mutations" /work/mut; rm -rf /work/mut/*; git worktree prune
    run mutations node scripts/run-g18-mutations.mjs --sha "$sha" --out "$ev/mutations" --worktrees /work/mut --port 55630
    cp "$ev/mutations/mutation-results.jsonl" "$ev/mutation-results.jsonl"
    node -e 'const r=require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(JSON.parse);const bad=r.filter(x=>!x.matches_expectation);console.log(r.length+" mutants, "+bad.length+" unexpected");process.exit(bad.length||!r.length?1:0)' "$ev/mutation-results.jsonl" >> "$ev/mutations.log" 2>&1
    record mutations-as-expected $?
    for w in /work/mut/*; do git worktree remove --force "$w" >/dev/null 2>&1; done ;;
  inventory-after)
    node scripts/g18-retained-inventory.mjs --out "$ev/retained-inventory-after.json" > "$ev/inventory-after.log" 2>&1; record inventory-after $? ;;
  q3)
    run q3 node scripts/g18-q3-disposition.mjs --inventory "$ev/retained-inventory-before.json" --out "$ev/q3-disposition.json" ;;
  reconcile)
    node scripts/reconcile-g18-assertions.mjs --evidence "$ev" --sha "$sha" --out "$ev/g18-assertion-ledger.json" > "$ev/reconcile.log" 2>&1
    echo "reconcile exit $?" | tee -a "$ev/runner.log" ;;
  manifest)
    printf '%s  %s\n' "$sha" "$tree" > "$ev/source-identity.txt"
    ( cd "$ev" && find . -type f ! -name sha256-manifest.txt -print0 | sort -z | xargs -0 sha256sum > sha256-manifest.txt )
    ( cd "$ev/.." && tar -czf "g18-$attempt-evidence.tar.gz" "$attempt" && sha256sum "g18-$attempt-evidence.tar.gz" "$attempt/sha256-manifest.txt" "$attempt/g18-assertion-ledger.json" > "g18-$attempt-hashes.txt" )
    cat "$ev/../g18-$attempt-hashes.txt" ;;
  cleanup)
    for name in $(docker ps -a --filter "label=harborops.g18.attempt=$attempt" --filter label=harborops.g18=disposable --format '{{.Names}}'); do
      echo "removing owned container $name" >> "$priv/cleanup.log"; docker rm -f "$name" >> "$priv/cleanup.log" 2>&1
    done
    for name in $(docker volume ls --filter "label=harborops.g18.attempt=$attempt" --filter label=harborops.g18=disposable --format '{{.Name}}'); do
      echo "removing owned volume $name" >> "$priv/cleanup.log"; docker volume rm "$name" >> "$priv/cleanup.log" 2>&1
    done
    cat "$priv/cleanup.log" 2>/dev/null ;;
  *) echo "unknown stage $stage" >&2; exit 2 ;;
esac
