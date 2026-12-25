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
# Prints the name of every secret found in the deployment home outside secrets/.
leaked() {
  local file value
  for file in "$secrets"/*; do
    value="$(tr -d '\r\n' < "$file")"
    ((${#value} >= 24)) || { echo "unreadable $(basename "$file")"; continue; }
    ! grep -rqF --exclude-dir=secrets -- "$value" "$WORK/home" || basename "$file"
  done
}
leaked > "$WORK/leaked"; cat "$WORK/leaked"
result "$([[ -s "$WORK/leaked" ]] && echo 1 || echo 0)" "S03 no secret is written outside the secrets directory"
n=4
for name in db_password api_db_password worker_db_password m10_proof_key m12_proof_key; do
  mkdir -p "$WORK/home/releases/planted"
  { echo "KEY=before"; printf 'OTHER=%s\n' "$(tr -d '\r\n' < "$secrets/$name")"; } > "$WORK/home/releases/planted/copy.env"
  result "$([[ "$(leaked)" == "$name" ]] && echo 0 || echo 1)" "$(printf 'S%02d' $n) a planted $name is found"
  rm -r "$WORK/home/releases/planted"; n=$((n + 1))
done

# Access to the directories that hold secrets and backups, read back independently of deploy.sh.
sids() { ACCESS_PATH="$(cygpath -w "$1")" powershell.exe -NoProfile -NonInteractive -Command \
  '(Get-Acl -LiteralPath $env:ACCESS_PATH).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique' | tr -d '\r'; }
sddl() { ACCESS_PATH="$(cygpath -w "$1")" powershell.exe -NoProfile -NonInteractive -Command '(Get-Acl -LiteralPath $env:ACCESS_PATH).Sddl' | tr -d '\r'; }
only_me() { # directory or file: the current user and SYSTEM only
  local me; me="$(powershell.exe -NoProfile -NonInteractive -Command '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value' | tr -d '\r')"
  sids "$1"; [[ "$(sids "$1")" == "$(printf '%s\n' S-1-5-18 "$me" | LC_ALL=C sort)" ]]
}
passes "A01 secrets directory is limited to this account and SYSTEM" only_me "$secrets"
passes "A02 a secret file inherits that limit" only_me "$secrets/db_password"
passes "A03 backups directory is limited to this account and SYSTEM" only_me "$WORK/home/backups"
n=4
for name in secrets backups; do
  MSYS_NO_PATHCONV=1 icacls.exe "$(cygpath -w "$WORK/home/$name")" /grant '*S-1-5-32-545:(OI)(CI)R' >/dev/null
  refuses "$(printf 'A%02d' $n) refused: $name readable by other accounts" "is not private" bash "$DEPLOY" stop --home "$WORK/home"
  icacls.exe "$(cygpath -w "$WORK/home/$name")" /remove '*S-1-5-32-545' >/dev/null
  n=$((n + 1))
done
mkdir -p "$WORK/given"; before="$(sddl "$WORK/given")"
bash "$DEPLOY" init --home "$WORK/given" --project ho-m22-given > "$WORK/out" 2>&1
result "$([[ -f "$WORK/given/profile.env" && "$(sddl "$WORK/given")" == "$before" ]] && echo 0 || echo 1)" "A06 permissions of the surrounding directory are not changed"
mkdir -p "$WORK/existing/secrets"
refuses "A07 refused: a secrets directory that init did not create" "already exists" bash "$DEPLOY" init --home "$WORK/existing" --project ho-m22-x
mkdir -p "$WORK/stub"; printf '#!/bin/sh\nexit 0\n' > "$WORK/stub/icacls.exe"; chmod +x "$WORK/stub/icacls.exe"
refuses "A09 refused: a permission change that reports success without effect" "no secret was written" \
  env PATH="$WORK/stub:$PATH" bash "$DEPLOY" init --home "$WORK/open" --project ho-m22-x
result "$([[ ! -e "$WORK/open/secrets" && ! -e "$WORK/open/profile.env" ]] && echo 0 || echo 1)" "A10 that refusal leaves no secret behind"
posix() { # the POSIX branch, in a container without Docker access; a stub answers for the engine
  docker run --rm --network none -v "$(cygpath -m "$REPO/deploy/local"):/repo/deploy/local:ro" \
    -v "$(cygpath -m "$WORK/posix.sh"):/posix.sh:ro" --entrypoint bash "${M22_POSIX_IMAGE:-mcr.microsoft.com/dotnet/sdk:10.0}" /posix.sh
}
cat > "$WORK/posix.sh" <<'POSIX'
set -eu
printf '#!/bin/sh\ncase "$1" in context) echo unix:///var/run/docker.sock ;; esac\n' > /usr/local/bin/docker; chmod +x /usr/local/bin/docker
umask 022
bash /repo/deploy/local/deploy.sh init --home /home/ho --project ho-posix
[ "$(stat -c %a /home/ho/secrets /home/ho/backups /home/ho/secrets/db_password | tr '\n' ' ')" = "700 700 444 " ]
for name in secrets backups; do
  chmod 750 /home/ho/$name
  if bash /repo/deploy/local/deploy.sh stop --home /home/ho > /tmp/out 2>&1; then exit 1; fi
  cat /tmp/out; grep -q "is not private" /tmp/out; chmod 700 /home/ho/$name
done
POSIX
passes "A08 POSIX modes are 0700, and a wider mode is refused" posix

config() { # override yaml or empty
  local files=(-f "$(cygpath -m "$REPO/deploy/local/compose.yaml")")
  [[ -z "$1" ]] || { printf '%s\n' "$1" > "$WORK/override.yaml"; files+=(-f "$(cygpath -m "$WORK/override.yaml")"); }
  HARBOROPS_PROJECT=ho-m22-static HARBOROPS_RELEASE=r HARBOROPS_SOURCE_SHA=s HARBOROPS_SUBNET=172.30.192 \
  HARBOROPS_HOME_ID=id HARBOROPS_WEB_PORT=5192 HARBOROPS_SECRETS_DIR="$(cygpath -m "$secrets")" HARBOROPS_DB_VOLUME=v HARBOROPS_KEYS_VOLUME=k \
    docker compose "${files[@]}" --profile '*' config --format json
}
profile() { config "$1" > "$WORK/config.json" && node "$CHECK" "$(cygpath -m "$REPO/deploy/local")" "$(cygpath -m "$secrets")" < "$WORK/config.json"; }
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
web: secrets are db_password~secret mounted into another service~services: {web: {secrets: [db_password]}}
api: secrets are~additional secret for the API~services: {api: {secrets: [db_password]}}
web: entry point differs~entry point override~services: {web: {entrypoint: ["/bin/sh", "-c", "id"]}}
api: entry point differs~entry point override of the API~services: {api: {entrypoint: ["dotnet", "HarborOps.Api.dll"]}}
api: command differs~extra command~services: {api: {command: ["--account-cli"]}}
api: unexpected mount at /run/harborops/start.sh~Docker socket mounted as the entry point~services: {api: {volumes: ["/var/run/docker.sock:/run/harborops/start.sh:ro"]}}
api: setting post_start is not allowed~privileged lifecycle hook~services: {api: {post_start: [{command: ["id"], user: root, privileged: true}]}}
api: setting group_add is not allowed~additional group~services: {api: {group_add: ["0"]}}
api: core dumps are not disabled~core dumps enabled~services: {api: {ulimits: {core: 1024}}}
api: core dumps are not disabled~core limit missing~services: {api: {ulimits: !reset null}}
api: logs are not capped~log file count raised~services: {api: {logging: {options: {max-file: "100"}}}}
api: writable path~extra writable path~services: {api: {tmpfs: ["/app"]}}
api: DOTNET_STARTUP_HOOKS is not a known setting~unknown environment setting~services: {api: {environment: {DOTNET_STARTUP_HOOKS: /tmp/x.dll}}}
secret db_password does not come from~secret read from another place~secrets: {db_password: {file: /etc/passwd}}
api: setting devices is not allowed~device mapping~services: {api: {devices: ["/dev/null:/dev/x"]}}
network edge has setting driver~network with another driver~networks: {edge: {driver: macvlan}}
api: removal of expired report snapshots is switched off~idle cleanup disabled~services: {api: {environment: {M13__EnableIdleCleanup: "false"}}}
api: removal of expired report snapshots is switched off~idle cleanup setting missing~services: {api: {environment: {M13__EnableIdleCleanup: !reset null}}}
CASES

bad() { # check name, secret, value, expected text
  cat "$secrets/$2" > "$WORK/good"; chmod u+w "$secrets/$2"; printf '%s' "$3" > "$secrets/$2"
  refuses "$1" "$4" sh "$START" check "$secrets"
  cat "$WORK/good" > "$secrets/$2"
}
# Values published in .env.example in earlier revisions. Kept here, because the file may change.
n=1
while read -r name value; do
  bad "$(printf 'E%02d' $n) refused: published example value of $name" "$name" "$value" "secret $name still has its example value"
  bad "$(printf 'E%02d' $((n + 1))) refused: empty $name" "$name" "" "$([[ $name == *_key ]] && echo "not base64 of 32 bytes" || echo "shorter than 24")"
  n=$((n + 2))
done <<'EXAMPLES'
db_password replace-with-a-unique-local-password
api_db_password replace-with-a-distinct-api-password
worker_db_password replace-with-a-distinct-worker-password
m10_proof_key replace-with-a-generated-base64-32-byte-key
m12_proof_key replace-with-a-distinct-generated-base64-32-byte-key
EXAMPLES
bad "E11 refused: connection string injection" api_db_password "aaaaaaaaaaaaaaaaaaaaaaaa;Username=harborops" "may contain only"
bad "E12 refused: short key" m10_proof_key "$(printf short | base64)" "not base64 of 32 bytes"
bad "E13 refused: password reused for two roles" worker_db_password "$(cat "$secrets/api_db_password")" "repeats another secret"
mv "$secrets/m12_proof_key" "$WORK/moved"
refuses "E14 refused: missing secret file" "is missing or unreadable" sh "$START" check "$secrets"
mv "$WORK/moved" "$secrets/m12_proof_key"
passes "E15 the restored secrets are accepted again" sh "$START" check "$secrets"

refuses "D01 refused: name of the retained stack" "must start with ho-" bash "$DEPLOY" init --home "$WORK/h2" --project harborops
refuses "D02 refused: home inside a git checkout" "outside any git checkout" bash "$DEPLOY" init --home "$REPO/deploy/local/tmp-home" --project ho-m22-x
refuses "D03 refused: home on the system drive" "must be on E:" bash "$DEPLOY" init --home 'C:\ho-m22' --project ho-m22-x
refuses "D04 refused: remote Docker engine" "not on this machine" env DOCKER_HOST=tcp://198.51.100.1:2376 bash "$DEPLOY" status --home "$WORK/home"
refuses "D05 refused: rollback with nothing deployed" "nothing is deployed" bash "$DEPLOY" rollback --home "$WORK/home"
refuses "D06 refused: port injection" "--port must be" bash "$DEPLOY" init --home "$WORK/h3" --project ho-m22-x --port 0.0.0.0:80
refuses "D07 refused: naming a volume of another owner" "does not belong to" bash "$DEPLOY" teardown --home "$WORK/home" --volume ho-m22-not-mine
# Names in use by something this deployment home did not create.
docker network create --label com.docker.compose.project=ho-m22-taken ho-m22-taken_default >/dev/null
refuses "D09 refused: project name of another Compose stack" "in use" bash "$DEPLOY" init --home "$WORK/h4" --project ho-m22-taken
docker network rm ho-m22-taken_default >/dev/null
docker volume create ho-m22-taken-db >/dev/null
refuses "D10 refused: project name that prefixes an unlabelled volume" "in use" bash "$DEPLOY" init --home "$WORK/h4" --project ho-m22-taken
docker volume rm ho-m22-taken-db >/dev/null
passes "D11 a free project name is accepted" bash "$DEPLOY" init --home "$WORK/h5" --project ho-m22-taken
passes "D12 a second home may reserve the same free name" bash "$DEPLOY" init --home "$WORK/h6" --project ho-m22-taken
docker network create --label com.docker.compose.project=ho-m22-taken ho-m22-taken_backend >/dev/null
n=13
for name in build stop teardown; do
  refuses "D$n refused: $name when another stack took the name after init" "in use" bash "$DEPLOY" $name --home "$WORK/h5"
  n=$((n + 1))
done
docker network rm ho-m22-taken_backend >/dev/null
passes "D08 the public demonstration policy is off" node "$(cygpath -m "$REPO/deploy/check-demo-policy.mjs")"

echo "checks=$total failed=$failed"
((failed == 0))
