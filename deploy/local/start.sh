#!/bin/sh
# Container entry point of the hardened local profile. Reads secrets from mounted files, refuses
# example or malformed values, and starts the service. Values are never printed.
#
#   start.sh postgres|migrator|api|worker [arguments]   inside a container
#   start.sh check DIRECTORY                            on the host, before a deployment
set -eu
directory=/run/secrets

refuse() { echo "start refused: $1" >&2; exit 78; }

read_secret() { # name; sets value
  [ -r "$directory/$1" ] || refuse "secret $1 is missing or unreadable"
  value=$(cat "$directory/$1")
  case $value in
    [Rr][Ee][Pp][Ll][Aa][Cc][Ee]-*) refuse "secret $1 still has its example value" ;;
  esac
}
password() {
  read_secret "$1"
  case $value in
    *[!A-Za-z0-9_-]*) refuse "secret $1 may contain only letters, digits, _ and -" ;;
  esac
  [ "${#value}" -ge 24 ] || refuse "secret $1 is shorter than 24 characters"
}
proof_key() {
  read_secret "$1"
  case $value in
    *[!A-Za-z0-9+/=]*) refuse "secret $1 is not base64" ;;
  esac
  [ "$(printf %s "$value" | base64 -d 2>/dev/null | wc -c)" -eq 32 ] ||
    refuse "secret $1 is not base64 of 32 bytes"
}

service=$1; shift
case $service in
  check)
    directory=$1
    seen=
    for name in db_password api_db_password worker_db_password m10_proof_key m12_proof_key; do
      case $name in *_key) proof_key "$name" ;; *) password "$name" ;; esac
      case " $seen " in *" $value "*) refuse "secret $name repeats another secret" ;; esac
      seen="$seen $value"
    done
    ;;
  postgres)
    password db_password
    exec docker-entrypoint.sh postgres "$@"
    ;;
  migrator)
    password api_db_password; export AuditRoles__ApiPassword="$value"
    password worker_db_password; export AuditRoles__WorkerPassword="$value"
    proof_key m10_proof_key; export M10CorrectionProof__Key="$value"
    proof_key m12_proof_key; export M12ExportProof__Key="$value"
    password db_password
    export ConnectionStrings__HarborOps="$HARBOROPS_DB_CONNECTION;Password=$value"
    exec dotnet HarborOps.Api.dll --migrate
    ;;
  api)
    proof_key m10_proof_key; export M10CorrectionProof__Key="$value"
    proof_key m12_proof_key; export M12ExportProof__Key="$value"
    password api_db_password
    export ConnectionStrings__HarborOps="$HARBOROPS_DB_CONNECTION;Password=$value"
    exec dotnet HarborOps.Api.dll "$@"
    ;;
  worker)
    password worker_db_password
    export ConnectionStrings__HarborOps="$HARBOROPS_DB_CONNECTION;Password=$value"
    exec dotnet HarborOps.Worker.dll "$@"
    ;;
  *) refuse "unknown service $service" ;;
esac
