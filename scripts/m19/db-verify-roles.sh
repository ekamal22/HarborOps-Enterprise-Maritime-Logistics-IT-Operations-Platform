#!/usr/bin/env bash
# Verifies runtime role attributes and privilege boundaries by logging in over TCP
# as each runtime identity with its own password. Every probe runs in a rolled
# back transaction and a denial counts only with SQLSTATE 42501.
#
#   db-verify-roles.sh --target CONTAINER [--database harborops] [--user harborops]
#
# Environment: HARBOROPS_API_DB_PASSWORD, HARBOROPS_WORKER_DB_PASSWORD and, when
# the projector role exists, HARBOROPS_PROJECTOR_DB_PASSWORD.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
target="" database=harborops user=harborops
while (($#)); do
  case "$1" in
    --target) target="$2"; shift 2 ;;
    --database) database="$2"; shift 2 ;;
    --user) user="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -n "$target" ]] || die "--target is required"
failed=0 allowed=0 denied=0

bad="$(psql_in "$target" "$user" "$database" <<'SQL'
SELECT 'missing role ' || n FROM unnest(ARRAY['harborops_api','harborops_worker']) n
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=n)
UNION ALL
SELECT 'privileged attribute on ' || rolname FROM pg_roles
 WHERE rolname LIKE 'harborops\_%' AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
UNION ALL
SELECT 'role membership ' || m.rolname || ' in ' || g.rolname FROM pg_auth_members a
  JOIN pg_roles m ON m.oid=a.member JOIN pg_roles g ON g.oid=a.roleid
 WHERE m.rolname LIKE 'harborops\_%'
UNION ALL
SELECT 'owned object ' || c.relname FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
 WHERE r.rolname LIKE 'harborops\_%';
SQL
)"
[[ -z "$bad" ]] || { echo "roles: FAIL $bad" >&2; exit 1; }

as_role() { # role password statement
  PGPASSWORD="$2" docker exec -i -e PGPASSWORD "$target" \
    psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -h "$target" -U "$1" -d "$database" \
    -c "BEGIN; $3; ROLLBACK" 2>&1
}
allow() {
  local out
  if out="$(as_role "$1" "$2" "$3")"; then allowed=$((allowed + 1))
  else echo "roles: FAIL $1 should be allowed: $3 :: $out" >&2; failed=1; fi
}
deny() {
  local out
  if out="$(as_role "$1" "$2" "$3")"; then
    echo "roles: FAIL $1 should be denied: $3" >&2; failed=1
  elif [[ "$out" == *42501* ]]; then denied=$((denied + 1))
  else echo "roles: FAIL $1 unexpected error for: $3 :: $out" >&2; failed=1; fi
}

a="${HARBOROPS_API_DB_PASSWORD:-}" w="${HARBOROPS_WORKER_DB_PASSWORD:-}"
[[ -n "$a" && -n "$w" ]] || die "runtime passwords are required"
# The login itself must reject a wrong password.
if as_role harborops_api "not-the-password" 'SELECT 1' >/dev/null; then
  echo "roles: FAIL wrong password accepted" >&2; failed=1
fi
allow harborops_api "$a" "SELECT count(*) FROM shipments"
allow harborops_api "$a" "SELECT count(*) FROM audit_entries"
allow harborops_worker "$w" "SELECT count(*) FROM tracking_inbox_work_items"
for role in harborops_api harborops_worker; do
  secret="$a"; [[ "$role" == harborops_api ]] || secret="$w"
  deny "$role" "$secret" "CREATE TABLE public.m19_probe (id int)"
  deny "$role" "$secret" "INSERT INTO audit_entries DEFAULT VALUES"
  deny "$role" "$secret" "UPDATE audit_entries SET outcome='Denied' WHERE false"
  deny "$role" "$secret" "DELETE FROM audit_entries WHERE false"
  deny "$role" "$secret" "TRUNCATE audit_entries"
  deny "$role" "$secret" "DELETE FROM shipments WHERE false"
  deny "$role" "$secret" "TRUNCATE organizations CASCADE"
  deny "$role" "$secret" "DROP TABLE shipments"
  deny "$role" "$secret" "ALTER TABLE audit_entries DISABLE TRIGGER ALL"
  deny "$role" "$secret" "SELECT secret FROM m10_correction_proof_keys"
  deny "$role" "$secret" "SELECT secret FROM m12_export_proof_keys"
  deny "$role" "$secret" "SET ROLE $user"
  deny "$role" "$secret" "CREATE ROLE m19_probe_role"
done
deny harborops_worker "$w" "SELECT count(*) FROM audit_entries"
deny harborops_worker "$w" "SELECT count(*) FROM users"
deny harborops_worker "$w" "SELECT count(*) FROM user_credentials"
deny harborops_worker "$w" "SELECT count(*) FROM integration_credentials"
deny harborops_api "$a" "SELECT count(*) FROM shipment_exception_proof_nonces"
deny harborops_api "$a" "INSERT INTO tracking_processing_effects DEFAULT VALUES"
if [[ "$(psql_in "$target" "$user" "$database" -c "SELECT count(*) FROM pg_roles WHERE rolname='harborops_projector'")" == 1 ]]; then
  p="${HARBOROPS_PROJECTOR_DB_PASSWORD:-}"
  [[ -n "$p" ]] || die "projector role exists; HARBOROPS_PROJECTOR_DB_PASSWORD is required"
  allow harborops_projector "$p" "SELECT count(*) FROM shipment_tracking_projections"
  deny harborops_projector "$p" "DELETE FROM shipment_tracking_projections WHERE false"
  deny harborops_projector "$p" "SELECT count(*) FROM users"
  deny harborops_projector "$p" "UPDATE tracking_inbox_work_items SET attempt_count=0 WHERE false"
  deny harborops_projector "$p" "CREATE TABLE public.m19_probe (id int)"
fi
((failed == 0)) || die "role verification failed"
echo "roles: PASS allowed=$allowed denied=$denied"
