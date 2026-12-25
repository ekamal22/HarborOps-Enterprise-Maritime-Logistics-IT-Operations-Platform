#!/usr/bin/env bash
# Verifies runtime role attributes and privilege boundaries in three parts:
#   1. The effective privileges on every table, function and schema must equal
#      role-matrix.tsv. Anything new or changed fails until it is declared there.
#   2. Each runtime identity logs in over TCP with its own password and runs a
#      probe for every table operation, updatable column and denied function in
#      the declaration. Probes are rolled back; a denial counts only as
#      SQLSTATE 42501.
#   3. Tables with row level security show no rows without a signed scope.
#
#   db-verify-roles.sh --target CONTAINER [--database harborops] [--user harborops]
#                      [--secrets-dir DIR]
#
# Passwords come from api_db_password, worker_db_password and, when the projector
# role exists, projector_db_password in --secrets-dir, or else from
# HARBOROPS_API_DB_PASSWORD, HARBOROPS_WORKER_DB_PASSWORD and
# HARBOROPS_PROJECTOR_DB_PASSWORD. They reach psql on standard input.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
target="" database=harborops user=harborops secrets=""
while (($#)); do
  case "$1" in
    --target) target="$2"; shift 2 ;;
    --database) database="$2"; shift 2 ;;
    --user) user="$2"; shift 2 ;;
    --secrets-dir) secrets="$2"; shift 2 ;;
    *) die "unknown argument $1" ;;
  esac
done
[[ -n "$target" ]] || die "--target is required"
failed=0

query() { psql_in "$target" "$user" "$database" "$@"; }

bad="$(query <<'SQL'
SELECT 'missing role ' || n FROM unnest(ARRAY['harborops_api','harborops_worker']) n
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=n)
UNION ALL
SELECT 'privileged attribute on ' || rolname FROM pg_roles
 WHERE rolname LIKE 'harborops\_%' AND NOT rolsuper
   AND (rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
UNION ALL
SELECT 'superuser runtime role ' || rolname FROM pg_roles
 WHERE rolname IN ('harborops_api','harborops_worker','harborops_projector') AND rolsuper
UNION ALL
SELECT 'undeclared runtime role ' || rolname FROM pg_roles
 WHERE rolname LIKE 'harborops\_%' AND NOT rolsuper
   AND rolname NOT IN ('harborops_api','harborops_worker','harborops_projector')
UNION ALL
SELECT 'role membership ' || m.rolname || ' in ' || g.rolname FROM pg_auth_members a
  JOIN pg_roles m ON m.oid=a.member JOIN pg_roles g ON g.oid=a.roleid
 WHERE m.rolname LIKE 'harborops\_%'
UNION ALL
SELECT 'owned object ' || c.relname FROM pg_class c JOIN pg_roles r ON r.oid=c.relowner
 WHERE r.rolname IN ('harborops_api','harborops_worker','harborops_projector');
SQL
)"
[[ -z "$bad" ]] || { echo "roles: FAIL $bad" >&2; exit 1; }

# 1. Declaration against the catalog.
roles=(harborops_api harborops_worker)
projector="$(query -c "SELECT count(*) FROM pg_roles WHERE rolname='harborops_projector'")"
[[ "$projector" == 0 ]] || roles+=(harborops_projector)
without_absent() { if [[ "$projector" == 0 ]]; then sed 's/|[^|]*$//'; else cat; fi; }
declared="$(grep -v '^#' "$M19_DIR/role-matrix.tsv" | without_absent | LC_ALL=C sort)"
actual="$(query < "$M19_DIR/sql/privilege-matrix.sql" | without_absent | LC_ALL=C sort)"
if [[ "$declared" != "$actual" ]]; then
  echo "roles: FAIL privilege matrix differs from role-matrix.tsv (< declared, > actual)" >&2
  diff <(printf '%s\n' "$declared") <(printf '%s\n' "$actual") | grep '^[<>]' | head -n 40 >&2 || true
  failed=1
fi

# 2. Probes generated from the declaration.
declare -A columns arguments
while IFS='|' read -r name list; do columns["$name"]="$list"; done < <(query <<'SQL'
SELECT c.relname || '|' || string_agg(a.attname, ' ' ORDER BY a.attnum)
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 WHERE n.nspname='public' AND c.relkind IN ('r','p') GROUP BY c.relname;
SQL
)
# Trigger functions cannot be called, so their entries are checked by part 1 only.
while IFS='|' read -r name list; do arguments["$name"]="$list"; done < <(query <<'SQL'
SELECT p.proname || '|' || coalesce((SELECT string_agg('NULL::' || format_type(t, NULL), ',' ORDER BY o)
         FROM unnest(p.proargtypes::oid[]) WITH ORDINALITY u(t, o)), '')
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prorettype <> 'trigger'::regtype
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e');
SQL
)

declare -A password=(
  [harborops_api]="$(secret_value "$secrets" HARBOROPS_API_DB_PASSWORD api_db_password)"
  [harborops_worker]="$(secret_value "$secrets" HARBOROPS_WORKER_DB_PASSWORD worker_db_password)"
  [harborops_projector]="$(secret_value "$secrets" HARBOROPS_PROJECTOR_DB_PASSWORD projector_db_password)")
for role in "${roles[@]}"; do
  [[ -n "${password[$role]}" ]] || die "a password for $role is required"
done

as_role() { # role password; SQL on stdin
  { printf '%s\n' "$2"; cat; } | docker exec -i "$target" sh -c 'IFS= read -r PGPASSWORD; export PGPASSWORD
    exec psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -h "$1" -U "$2" -d "$3"' sh "$target" "$1" "$database" 2>&1
}
# The login itself must reject a wrong password.
if as_role harborops_api "not-the-password" <<<'SELECT 1' >/dev/null; then
  echo "roles: FAIL wrong password accepted" >&2; failed=1
fi

probes=0 rls_tables=0
for index in "${!roles[@]}"; do
  role="${roles[$index]}"
  values=() hidden=()
  probe() { values+=("($1,\$q\$$2\$q\$)"); }
  while IFS='|' read -r kind name attribute api worker project; do
    grants=("$api" "$worker" "$project")
    have="${grants[$index]}"
    if [[ "$kind" == function ]]; then
      [[ "$have" == - && -n "${arguments[$name]+set}" ]] &&
        probe false "SELECT public.\"$name\"(${arguments[$name]})"
      continue
    fi
    [[ "$kind" == table && -n "${columns[$name]+set}" ]] || continue
    update_list=""
    [[ "$have" =~ U\(([^\)]*)\) ]] && update_list=",${BASH_REMATCH[1]},"
    letters="${have//\([^)]*\)/}"
    has() { [[ "$letters" == *"$1"* ]] && echo true || echo false; }
    probe "$(has S)" "SELECT 1 FROM public.\"$name\" LIMIT 0"
    probe "$(has I)" "INSERT INTO public.\"$name\" SELECT (NULL::public.\"$name\").* WHERE false"
    probe "$(has D)" "DELETE FROM public.\"$name\" WHERE false"
    probe "$(has T)" "TRUNCATE public.\"$name\""
    for column in ${columns[$name]}; do
      allowed="$(has U)"
      [[ -z "$update_list" || "$update_list" == *",$column,"* ]] || allowed=false
      probe "$allowed" "UPDATE public.\"$name\" SET \"$column\"=DEFAULT WHERE false"
    done
    [[ "$attribute" == rls=off || "$letters" != *S* ]] || hidden+=("\$q\$$name\$q\$")
  done <<<"$declared"
  probe false "CREATE TABLE public.m19_probe (id int)"
  probe false "CREATE ROLE m19_probe_role"
  probe false "SET ROLE \"$user\""
  probe false "DROP TABLE public.shipments"
  probe false "ALTER TABLE public.audit_entries DISABLE TRIGGER ALL"
  probe false "ALTER TABLE public.shipments DISABLE ROW LEVEL SECURITY"

  # Joined here with printf, not with IFS inside the command substitution below:
  # Git Bash ignores that IFS after a here-document and joins with spaces.
  printf -v value_rows '%s,' "${values[@]}"
  value_rows="${value_rows%,}"
  hidden_rows=""
  if ((${#hidden[@]})); then
    printf -v hidden_rows '%s,' "${hidden[@]}"
    hidden_rows="${hidden_rows%,}"
  fi

  out="$({
    cat <<'SQL'
DO $probe$
DECLARE p record; ok boolean; total int := 0; bad text := '';
BEGIN
  FOR p IN SELECT * FROM (VALUES
SQL
    printf '%s\n' "$value_rows"
    cat <<'SQL'
  ) v(expected, statement) LOOP
    total := total + 1;
    ok := NULL;
    BEGIN
      EXECUTE p.statement;
      ok := true;
      RAISE EXCEPTION USING ERRCODE = 'M1900';
    EXCEPTION
      WHEN SQLSTATE 'M1900' THEN NULL;
      WHEN insufficient_privilege THEN
        IF SQLERRM LIKE '%row-level security%' THEN
          bad := bad || E'\nreached row level security instead of a grant: ' || p.statement;
        ELSE
          ok := false;
        END IF;
      WHEN OTHERS THEN
        bad := bad || format(E'\nunexpected %s for: %s', SQLSTATE, p.statement);
    END;
    IF ok IS NOT NULL AND ok <> p.expected THEN
      bad := bad || format(E'\nshould be %s: %s',
        CASE WHEN p.expected THEN 'allowed' ELSE 'denied' END, p.statement);
    END IF;
  END LOOP;
  RAISE NOTICE 'probes=%', total;
  IF bad <> '' THEN RAISE EXCEPTION 'probe failures:%', left(bad, 4000); END IF;
END $probe$;
SQL
    if ((${#hidden[@]})); then
      cat <<'SQL'
DO $hidden$
DECLARE t text; seen bigint; bad text := '';
BEGIN
  FOREACH t IN ARRAY ARRAY[
SQL
      printf '%s\n' "$hidden_rows"
      cat <<'SQL'
  ]::text[] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO seen;
    IF seen <> 0 THEN bad := bad || format(E'\nrows visible without a signed scope: %s (%s)', t, seen); END IF;
  END LOOP;
  IF bad <> '' THEN RAISE EXCEPTION 'row security failures:%', bad; END IF;
END $hidden$;
SQL
    fi
  } | as_role "$role" "${password[$role]}")" || {
    echo "roles: FAIL probes for $role" >&2
    printf '%s\n' "$out" | grep -v '^LOCATION' | head -n 40 >&2
    failed=1
  }
  count="$(grep -m1 -oE 'probes=[0-9]+' <<<"$out" | cut -d= -f2 || true)"
  [[ -n "$count" && "$count" == "${#values[@]}" ]] ||
    { echo "roles: FAIL $role ran ${count:-no} of ${#values[@]} probes" >&2; failed=1; }
  probes=$((probes + ${#values[@]}))
  rls_tables=$((rls_tables + ${#hidden[@]}))
done

((failed == 0)) || die "role verification failed"
echo "roles: PASS roles=${#roles[@]} declared_objects=$(wc -l <<<"$declared" | tr -d ' ') probes=$probes hidden_table_checks=$rls_tables"
