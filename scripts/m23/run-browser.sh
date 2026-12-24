#!/usr/bin/env bash
# Runs the G23 interface specs against a production build of this checkout, in one disposable
# container without network access. No API, database or hosted workflow is involved.
# Usage: scripts/m23/run-browser.sh <evidence directory> <label> [playwright arguments]
#   HARBOROPS_M23_DIST_HOST  production build to test, default web/dist of this checkout
#   HARBOROPS_M23_LOCK       directory used as a mutual exclusion lock, optional
set -uo pipefail
out="${1:?evidence directory}"; label="${2:?label}"; shift 2
repo="$(cd "$(dirname "$0")/../.." && pwd -W 2>/dev/null || pwd)"
dist="${HARBOROPS_M23_DIST_HOST:-$repo/web/dist}"
[ -f "$dist/index.html" ] || { echo "no production build at $dist" >&2; exit 2; }
[ -d "$repo/tests/browser/node_modules/@playwright/test" ] || { echo "run npm ci in tests/browser first" >&2; exit 2; }
run="$out/$label"
[ -e "$run" ] && { echo "evidence $run already exists" >&2; exit 2; }
mkdir -p "$run"
locked=""
cleanup() {
  docker rm -f "ho-m23-browser" >/dev/null 2>&1
  [ -n "$locked" ] && rm -rf "$HARBOROPS_M23_LOCK"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
if [ -n "${HARBOROPS_M23_LOCK:-}" ]; then
  until mkdir "$HARBOROPS_M23_LOCK" 2>/dev/null; do sleep 15; done
  locked=1
  echo "ho-m23 $(date -Iseconds) $label" > "$HARBOROPS_M23_LOCK/holder"
fi
echo "source $(git -C "$repo" rev-parse HEAD) dirty $(git -C "$repo" status --porcelain | wc -l) dist $dist started $(date -Iseconds) args $*" | tee "$run/run.txt"
MSYS_NO_PATHCONV=1 timeout "${HARBOROPS_M23_TIMEOUT:-840}" docker run --rm --name ho-m23-browser --label harborops.m23=disposable \
  --network none --ipc=host --memory 4g --cpus 4 --security-opt no-new-privileges \
  -v "$repo:/repo:ro" -v "$dist:/dist:ro" -v "$run:/out" -w /repo/tests/browser \
  -e HARBOROPS_M23_DIST=/dist -e HARBOROPS_M23_JSON_REPORT=/out/report.json -e HARBOROPS_M23_ARTIFACTS=/out/artifacts \
  -e HARBOROPS_M23_WORKERS="${HARBOROPS_M23_WORKERS:-3}" \
  mcr.microsoft.com/playwright:v1.64.1-noble \
  node node_modules/@playwright/test/cli.js test --config playwright.m23.config.mjs "$@" > "$run/output.log" 2>&1
code=$?
echo "exit $code finished $(date -Iseconds)" | tee -a "$run/run.txt"
exit $code
