#!/usr/bin/env bash
# M22 checks that need the Docker CLI but start no service: the resolved profile, its negative
# controls, secret refusal and the argument safeguards of deploy.sh. Prints one line per check.
#   HARBOROPS_VERIFICATION_ROOT=E:\... bash scripts/m22/check-static.sh
set -uo pipefail
export MSYS_NO_PATHCONV=1
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
ROOT="$(cygpath -u "${HARBOROPS_VERIFICATION_ROOT:?}")"
mkdir -p "$ROOT/tmp"
WORK="$(mktemp -d "$ROOT/tmp/static.XXXXXX")"
trap 'rm -rf -- "${WORK:?}"' EXIT
total=0 failed=0
DEPLOY="$REPO/deploy/local/deploy.sh" START="$REPO/deploy/local/start.sh"
CHECK="$(cygpath -m "$REPO/deploy/local/check-profile.mjs")"

result() { total=$((total + 1)); if (($1 == 0)); then echo "PASS $2"; else echo "FAIL $2"; failed=$((failed + 1)); fi; }
passes() { local name="$1"; shift; "$@" > "$WORK/out" 2>&1; local rc=$?; ((rc == 0)) || cat "$WORK/out"; result $rc "$name"; }
refuses() { # name expected-text command...
  local name="$1" text="$2"; shift 2
  if "$@" > "$WORK/out" 2>&1; then echo "unexpected success"; result 1 "$name"
  elif grep -qF -- "$text" "$WORK/out"; then result 0 "$name"
  else cat "$WORK/out"; result 1 "$name"; fi
}

passes "S01 init creates a deployment home" bash "$DEPLOY" init --home "$WORK/home" --project ho-m22-static --port 5192 --subnet 172.30.192
secrets="$WORK/home/secrets"
passes "S02 generated secrets are accepted" sh "$START" check "$secrets"
result "$(grep -rlF -f <(cat "$secrets"/*) "$WORK/home/profile.env" >/dev/null && echo 1 || echo 0)" "S03 no secret is written outside the secrets directory"

config() { # override yaml or empty
  local files=(-f "$(cygpath -m "$REPO/deploy/local/compose.yaml")")
  [[ -z "$1" ]] || { printf '%s\n' "$1" > "$WORK/override.yaml"; files+=(-f "$(cygpath -m "$WORK/override.yaml")"); }
  HARBOROPS_PROJECT=ho-m22-static HARBOROPS_RELEASE=r HARBOROPS_SOURCE_SHA=s HARBOROPS_SUBNET=172.30.192 \
  HARBOROPS_WEB_PORT=5192 HARBOROPS_SECRETS_DIR="$(cygpath -m "$secrets")" HARBOROPS_DB_VOLUME=v HARBOROPS_KEYS_VOLUME=k \
    docker compose "${files[@]}" --profile '*' config --format json
}
profile() { config "$1" > "$WORK/config.json" && node "$CHECK" < "$WORK/config.json"; }
passes "P01 the committed profile is accepted" profile ""
n=2
while IFS='~' read -r text name yaml; do
  refuses "$(printf 'P%02d' $n) refused: $name" "$text" profile "$(printf '%b' "$yaml")"
  n=$((n + 1))
done <<'CASES'
web: publishes port 80~web on all interfaces~services: {web: {ports: ["5199:80"]}}
postgres: publishes port 5432~database port published on loopback~services: {postgres: {ports: ["127.0.0.1:5432:5432"]}}
api: publishes port 8080~API port published~services: {api: {ports: ["127.0.0.1:8080:8080"]}}
api: no numeric non-root user~root user~services: {api: {user: "0:0"}}
web: root filesystem is writable~writable root filesystem~services: {web: {read_only: false}}
api: capabilities are added~added capability~services: {api: {cap_add: [NET_ADMIN]}}
api: privileged~privileged container~services: {api: {privileged: true}}
api: security options differ~unconfined seccomp~services: {api: {security_opt: ["seccomp:unconfined"]}}
web: no memory limit~no memory limit~services: {web: {mem_limit: !reset null}}
api: images could be pulled~image pulled at start~services: {api: {pull_policy: always}}
web: image is not built by this deployment~foreign image~services: {web: {image: "nginx:latest"}}
api: unexpected mount at /var/run/docker.sock~Docker socket mount~services: {api: {volumes: ["/var/run/docker.sock:/var/run/docker.sock"]}}
api: AuditRoles__ApiPassword carries a secret~secret in the environment~services: {api: {environment: {AuditRoles__ApiPassword: x}}}
api: HARBOROPS_DB_CONNECTION carries a secret~password in the connection string~services: {api: {environment: {HARBOROPS_DB_CONNECTION: "Host=postgres;Password=x"}}}
api: HARBOROPS_PUBLIC_HOST configures an external~public host name~services: {api: {environment: {HARBOROPS_PUBLIC_HOST: example.test}}}
api: M15__EnableDelivery is enabled~optional background work enabled~services: {api: {environment: {M15__EnableDelivery: "true"}}}
api: is on networks backend,edge~API on the outbound network~services: {api: {networks: {edge: {}}}}
backend network has an outbound route~backend network not internal~networks: {backend: {internal: false}}
volume db could be deleted~database volume managed by Compose~volumes: {db: {external: false}}
worker: starts by default~worker without its profile~services: {worker: {profiles: !reset []}}
CASES

bad() { # check name, secret, value, expected text
  cat "$secrets/$2" > "$WORK/good"; chmod u+w "$secrets/$2"; printf '%s' "$3" > "$secrets/$2"
  refuses "$1" "$4" sh "$START" check "$secrets"
  cat "$WORK/good" > "$secrets/$2"
}
bad "E01 refused: example database password" db_password "$(sed -n 's/^HARBOROPS_DB_PASSWORD=//p' "$REPO/.env.example")" "secret db_password still has its example value"
bad "E02 refused: example API password" api_db_password "$(sed -n 's/^HARBOROPS_API_DB_PASSWORD=//p' "$REPO/.env.example")" "secret api_db_password still has its example value"
bad "E03 refused: example worker password" worker_db_password "$(sed -n 's/^HARBOROPS_WORKER_DB_PASSWORD=//p' "$REPO/.env.example")" "secret worker_db_password still has its example value"
bad "E04 refused: example M10 key" m10_proof_key "$(sed -n 's/^HARBOROPS_M10_CORRECTION_PROOF_KEY=//p' "$REPO/.env.example")" "secret m10_proof_key still has its example value"
bad "E05 refused: example M12 key" m12_proof_key "$(sed -n 's/^HARBOROPS_M12_EXPORT_PROOF_KEY=//p' "$REPO/.env.example")" "secret m12_proof_key still has its example value"
bad "E06 refused: empty password" db_password "" "shorter than 24"
bad "E07 refused: connection string injection" api_db_password "aaaaaaaaaaaaaaaaaaaaaaaa;Username=harborops" "may contain only"
bad "E08 refused: short key" m10_proof_key "$(printf short | base64)" "not base64 of 32 bytes"
bad "E09 refused: password reused for two roles" worker_db_password "$(cat "$secrets/api_db_password")" "repeats another secret"
mv "$secrets/m12_proof_key" "$WORK/moved"
refuses "E10 refused: missing secret file" "is missing or unreadable" sh "$START" check "$secrets"
mv "$WORK/moved" "$secrets/m12_proof_key"
passes "E11 the restored secrets are accepted again" sh "$START" check "$secrets"

refuses "D01 refused: name of the retained stack" "must start with ho-" bash "$DEPLOY" init --home "$WORK/h2" --project harborops
refuses "D02 refused: home inside a git checkout" "outside any git checkout" bash "$DEPLOY" init --home "$REPO/deploy/local/tmp-home" --project ho-m22-x
refuses "D03 refused: home on the system drive" "must be on E:" bash "$DEPLOY" init --home 'C:\ho-m22' --project ho-m22-x
refuses "D04 refused: remote Docker engine" "not on this machine" env DOCKER_HOST=tcp://198.51.100.1:2376 bash "$DEPLOY" status --home "$WORK/home"
refuses "D05 refused: rollback with nothing deployed" "nothing is deployed" bash "$DEPLOY" rollback --home "$WORK/home"
refuses "D06 refused: port injection" "--port must be" bash "$DEPLOY" init --home "$WORK/h3" --project ho-m22-x --port 0.0.0.0:80
refuses "D07 refused: naming a volume of another owner" "does not belong to" bash "$DEPLOY" teardown --home "$WORK/home" --volume ho-m22-not-mine
passes "D08 the public demonstration policy is off" node "$(cygpath -m "$REPO/deploy/check-demo-policy.mjs")"

echo "checks=$total failed=$failed"
((failed == 0))
