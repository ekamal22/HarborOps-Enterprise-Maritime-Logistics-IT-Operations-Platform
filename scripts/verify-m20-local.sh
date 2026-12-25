#!/usr/bin/env bash
# M20 security verification against disposable local resources only. Usage:
#   HARBOROPS_VERIFICATION_ROOT=E:/HarborOps-Verification/g20/<run> bash scripts/verify-m20-local.sh [stage...]
# Stages: matrix deps secrets images http seal. All run when none is named.
# HARBOROPS_M20_TRIAGED=<folder with gitleaks-history.json and gitleaks-tree.json> names the
# triaged reports that the secret stage compares with. HARBOROPS_M20_SKIP_DB_UPDATE=1 keeps the
# cached vulnerability database. A missing tool, database or target fails its stage.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
root="${HARBOROPS_VERIFICATION_ROOT:-}"
case "$root" in [Ee]:/*/g20/*) ;; *) echo "E: verification root under /g20/ required (forward slashes)" >&2; exit 2 ;; esac
repo="$(pwd -W)"
case "$repo" in [Ee]:/*) ;; *) echo "Checkout must be on E:" >&2; exit 2 ;; esac
sha="$(git rev-parse HEAD)"
[[ -z "$(git status --porcelain)" ]] || { echo "Clean checkout required" >&2; exit 2; }
evidence="$root/evidence/$sha"
private="$root/private"
prefix="${HARBOROPS_VERIFICATION_PREFIX:-ho-m20}"
mkdir -p "$evidence/trx" "$evidence/reports" "$root/cache/tmp" "$root/cache/npm" "$root/cache/nuget" \
  "$root/cache/dotnet-home" "$root/cache/trivy" "$private"
export TMPDIR="$root/cache/tmp" TMP="$root/cache/tmp" TEMP="$root/cache/tmp" npm_config_cache="$root/cache/npm"
lock=/e/HarborOps-Verification/program/locks/heavy
sdk_image=mcr.microsoft.com/dotnet/sdk:10.0
gitleaks_image=zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f
trivy_image=aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c
pg="$prefix-sec-pg"
have_lock=0
stack_started=0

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
compose() { docker compose -p "$prefix-sec" -f "$repo/compose.baseline.verify.yaml" "$@"; }
remove_resources() {
  docker rm -f -v "$prefix-sec-sdk" "$pg" >/dev/null 2>&1 || true
  if [[ "$stack_started" == 1 ]]; then
    compose down --volumes --remove-orphans >> "$evidence/compose-down.log" 2>&1 || true
    stack_started=0
  fi
}
cleanup() { local rc=$?; trap - EXIT; remove_resources; rm -rf "$private"; drop_lock; echo "runner exit $rc"; exit "$rc"; }
trap cleanup EXIT
step() {
  local label="$1" rc=0 start=$SECONDS
  shift
  echo "$(date -Iseconds) start $label"
  if "$@" > "$evidence/$label.log" 2>&1; then rc=0; else rc=$?; fi
  [[ "$rc" == 0 ]] || overall=1
  printf '%s\t%s\t%s\t%s\n' "$label" "$sha" "$rc" "$((SECONDS-start))" >> "$evidence/stages.tsv"
  echo "$(date -Iseconds) end $label exit=$rc seconds=$((SECONDS-start))"
  return "$rc"
}

start_pg() {
  docker rm -f -v "$pg" >/dev/null 2>&1 || true
  docker build -f docker/postgres/Dockerfile -t ho-base-postgres:16.15-rootless . >/dev/null
  docker run -d --name "$pg" --memory 1g --ulimit core=0 -v /var/lib/postgresql/data --cap-drop ALL \
    --security-opt no-new-privileges -e POSTGRES_DB=harborops_integration -e POSTGRES_USER=harborops \
    -e POSTGRES_HOST_AUTH_METHOD=trust ho-base-postgres:16.15-rootless
  for _ in $(seq 1 45); do
    docker exec "$pg" pg_isready -h 127.0.0.1 -U harborops -d harborops_integration && return 0
    sleep 2
  done
  return 1
}
sdk() {
  local network="$1"
  shift
  docker run --rm --name "$prefix-sec-sdk" --memory 4g --ulimit core=0 --network "$network" \
    -v "$repo:/src" -v "$root:/cache" -v "$evidence:/evidence" -w /src \
    -e DOTNET_NOLOGO=1 -e DOTNET_CLI_TELEMETRY_OPTOUT=1 -e NUGET_PACKAGES=/cache/cache/nuget/packages \
    -e NUGET_HTTP_CACHE_PATH=/cache/cache/nuget/http -e DOTNET_CLI_HOME=/cache/cache/dotnet-home \
    -e HOME=/cache/cache/dotnet-home -e TMPDIR=/cache/cache/tmp \
    -e HARBOROPS_G12_EXCLUSIVE_POSTGRES=1 -e HARBOROPS_G13_EXCLUSIVE_POSTGRES=1 \
    -e HARBOROPS_TEST_DB="Host=127.0.0.1;Port=5432;Database=harborops_integration;Username=harborops" \
    "$sdk_image" bash -c "$*"
}
matrix_filter='FullyQualifiedName~M20SecurityFindingTests|FullyQualifiedName~M20PermissionInjectionTests|FullyQualifiedName~IdentitySecurityTests|FullyQualifiedName~G13RateLimitAcceptanceTests|FullyQualifiedName~TrackingRequestLimiterTests|FullyQualifiedName~IdentityLifecycleTests|FullyQualifiedName~ShipmentSearchHttpTests|FullyQualifiedName~TrackingProjectionG10Tests|FullyQualifiedName~LargeHistoryUsesTheKeysetIndex'
stage_matrix() {
  take_lock matrix
  step matrix-database start_pg || return 1
  step matrix-build sdk "container:$pg" "dotnet restore HarborOps.sln --locked-mode && dotnet build HarborOps.sln -c Release --no-restore -warnaserror" || return 1
  local failed=0
  step matrix-contract sdk "container:$pg" "dotnet test tests/HarborOps.ContractTests -c Release --no-build --logger 'trx;LogFileName=m20-contract.trx' --results-directory /evidence/trx" || failed=1
  step matrix-integration sdk "container:$pg" "dotnet test tests/HarborOps.IntegrationTests -c Release --no-build --filter '$matrix_filter' --logger 'trx;LogFileName=m20-matrix.trx' --results-directory /evidence/trx" || failed=1
  step matrix-scripts bash -c 'node --test scripts/m20/http-assessment.test.mjs web/tests/container-security.test.mjs' || failed=1
  docker rm -f -v "$pg" >/dev/null 2>&1 || true
  return "$failed"
}
stage_deps() {
  take_lock deps
  local failed=0 name
  for name in web tests/browser; do
    step "npm-audit-${name##*/}" bash -c "npm audit --prefix '$name' --package-lock-only --json > '$evidence/reports/npm-audit-${name##*/}.json' && cat '$evidence/reports/npm-audit-${name##*/}.json'" || failed=1
  done
  step nuget-advisories sdk bridge "dotnet restore HarborOps.sln --locked-mode && dotnet list HarborOps.sln package --vulnerable --include-transitive > /evidence/reports/nuget-vulnerable.txt 2>&1 && ! grep -Eiq 'has the following vulnerable packages|NU1900|NU1301|Unable to load the service index' /evidence/reports/nuget-vulnerable.txt && dotnet list HarborOps.sln package --deprecated --include-transitive > /evidence/reports/nuget-deprecated.txt" || failed=1
  return "$failed"
}
gitleaks() {
  local mount="$1" mode="$2" report="$3"
  shift 3
  # Gitleaks exits 1 when it has hits; the comparison decides. Any other failure is a failure.
  local rc=0
  docker run --rm --name "$prefix-sec-gitleaks" --memory 2g -v "$mount:/scan:ro" -v "$evidence/reports:/out" \
    "$gitleaks_image" "$mode" /scan "$@" --redact --report-format json --report-path "/out/$report" || rc=$?
  [[ "$rc" == 0 || "$rc" == 1 ]] && [[ -s "$evidence/reports/$report" ]]
}
stage_secrets() {
  take_lock secrets
  local failed=0 work="$root/cache/tmp/secrets-$sha" triaged="${HARBOROPS_M20_TRIAGED:-none}"
  rm -rf "$work"; mkdir -p "$work/tree"
  git clone -q --mirror "$repo" "$work/history"
  git archive HEAD | tar -x -C "$work/tree"
  step secrets-history gitleaks "$work/history" git gitleaks-history.json --log-opts=--all || failed=1
  step secrets-tree gitleaks "$work/tree" dir gitleaks-tree.json || failed=1
  step secrets-history-triage node scripts/m20/compare-secrets.mjs "$evidence/reports/gitleaks-history.json" "$triaged/gitleaks-history.json" || failed=1
  step secrets-tree-triage node scripts/m20/compare-secrets.mjs "$evidence/reports/gitleaks-tree.json" "$triaged/gitleaks-tree.json" || failed=1
  rm -rf "$work"
  return "$failed"
}
trivy() {
  docker run --rm --name "$prefix-sec-trivy" --memory 3g -v "$root/cache/trivy:/root/.cache/trivy" \
    -v "$evidence/reports:/out" -v /var/run/docker.sock:/var/run/docker.sock "$@"
}
stage_images() {
  take_lock images
  local failed=0 name dockerfile skip=()
  [[ "${HARBOROPS_M20_SKIP_DB_UPDATE:-0}" == 1 ]] && skip=(--skip-db-update)
  for name in api worker web postgres; do
    case "$name" in
      api) dockerfile=src/HarborOps.Api/Dockerfile ;;
      worker) dockerfile=src/HarborOps.Worker/Dockerfile ;;
      web) dockerfile=web/Dockerfile ;;
      postgres) dockerfile=docker/postgres/Dockerfile ;;
    esac
    step "image-build-$name" docker build --pull --build-arg "SOURCE_REVISION=$sha" -f "$dockerfile" -t "$prefix-sec-$name:audit" . || { failed=1; continue; }
    step "image-scan-$name" trivy "$trivy_image" image "${skip[@]}" --scanners vuln,secret --format json --output "/out/trivy-image-$name.json" "$prefix-sec-$name:audit" || failed=1
    step "image-gate-$name" trivy "$trivy_image" image --skip-db-update --scanners vuln,secret --severity HIGH,CRITICAL --exit-code 1 "$prefix-sec-$name:audit" || failed=1
  done
  step image-web-user bash -c "uid=\$(docker run --rm --name $prefix-sec-webuid --entrypoint id $prefix-sec-web:audit -u) && echo uid=\$uid && [[ \$uid != 0 ]]" || failed=1
  step image-ids docker image ls --no-trunc --filter "reference=$prefix-sec-*" || failed=1
  local tree="$root/cache/tmp/fs-$sha"
  rm -rf "$tree"; mkdir -p "$tree"; git archive HEAD | tar -x -C "$tree"
  step filesystem-scan trivy -v "$tree:/scan:ro" "$trivy_image" fs --skip-db-update --scanners vuln,secret,misconfig --skip-dirs /scan/.github --format json --output /out/trivy-fs.json /scan || failed=1
  rm -rf "$tree"
  return "$failed"
}
provision_account() {
  printf '%s\n' "$HARBOROPS_ASSESS_PASSWORD" | compose run --rm -T --no-deps \
    -e HARBOROPS_ALLOW_ACCOUNT_CLI=true api --account-cli provision "$HARBOROPS_ASSESS_EMAIL" "M20 Assessment Account"
}
random_key() { node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))'; }
stage_http() {
  take_lock http
  export HARBOROPS_SOURCE_SHA="$sha" HARBOROPS_DB_PASSWORD="disposable-sec-owner"
  export HARBOROPS_API_DB_PASSWORD="disposable-sec-api" HARBOROPS_WORKER_DB_PASSWORD="disposable-sec-worker"
  HARBOROPS_M10_CORRECTION_PROOF_KEY="$(random_key)"; HARBOROPS_M12_EXPORT_PROOF_KEY="$(random_key)"
  HARBOROPS_ASSESS_PASSWORD="$(random_key)"
  export HARBOROPS_M10_CORRECTION_PROOF_KEY HARBOROPS_M12_EXPORT_PROOF_KEY HARBOROPS_ASSESS_PASSWORD
  export HARBOROPS_ASSESS_EMAIL="m20-assessment@example.test"
  export HARBOROPS_ASSESS_WEB=http://localhost:5191 HARBOROPS_ASSESS_API=http://127.0.0.1:8191
  local failed=0
  stack_started=1
  step http-stack compose up -d --build --wait --wait-timeout 300 || return 1
  step http-account provision_account || return 1
  step http-assessment node scripts/m20/http-assessment.mjs "$evidence/reports/http-assessment.json" || failed=1
  # NFR-003: neither the account password nor a session cookie may appear in any container log.
  step http-logs compose logs --no-color --timestamps || failed=1
  step http-log-confidentiality bash -c '! grep -F -e "$HARBOROPS_ASSESS_PASSWORD" -e "HarborOps.Session=" -e "wrong-password" "$1"' _ "$evidence/http-logs.log" || failed=1
  remove_resources
  return "$failed"
}
stage_seal() {
  local archive="$root/archives"
  remove_resources
  mkdir -p "$archive"
  (cd "$evidence" && find . -type f ! -name manifest.sha256 -print0 | sort -z | xargs -0 sha256sum > manifest.sha256)
  local name="m20-$sha-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
  tar --force-local -czf "$archive/$name" -C "$root/evidence" "$sha"
  (cd "$archive" && sha256sum "$name" > "$name.sha256" && cat "$name.sha256")
  attrib.exe +R "$(cygpath -w "$evidence")\\*" /S /D || true
  attrib.exe +R "$(cygpath -w "$archive")\\$name*" || true
}

stages=("$@")
[[ ${#stages[@]} -gt 0 ]] || stages=(matrix deps secrets images http seal)
overall=0
held=0
for name in "${stages[@]}"; do
  # Other workstreams poll for the lock every 30 seconds; leave them a turn.
  [[ "$held" == 1 && "$name" != seal ]] && sleep 90
  held=1
  before=$overall
  "stage_$name" || overall=1
  [[ "$before" == "$overall" ]] || echo "STAGE FAILED: $name"
  drop_lock
done
exit "$overall"
