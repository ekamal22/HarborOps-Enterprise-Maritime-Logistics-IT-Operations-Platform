#!/usr/bin/env bash
# Restores a full dump of a disposable database that holds report snapshots, and shows
# that members arrive complete and that their integrity checks work in the copy.
# Usage: check-m13-restore.sh <container> <database>   (superuser harborops)
set -euo pipefail
container=${1:?container}; source_db=${2:?database}; copy=ho_m13_restore_$$
q() { docker exec -i "$container" psql -X -q -A -t -v ON_ERROR_STOP=1 -U harborops -d "$1" -c "$2"; }
trap 'docker exec "$container" dropdb --if-exists --force -U harborops "$copy" >/dev/null 2>&1 || true' EXIT
digest="SELECT count(*)||':'||coalesce(sum(hashtextextended(m::text,0)),0) FROM operational_kpi_members m"
orphans="SELECT count(*) FROM operational_kpi_members m WHERE NOT EXISTS (SELECT 1 FROM operational_kpi_reports r WHERE (r.id,r.organization_id)=(m.report_id,m.organization_id)) OR NOT EXISTS (SELECT 1 FROM shipments s WHERE (s.id,s.organization_id)=(m.shipment_id,m.organization_id))"
fail() { echo "FAIL $1"; exit 1; }
before=$(q "$source_db" "$digest"); [[ $before != 0:* ]] || fail "the source holds no report members"
docker exec "$container" createdb -U harborops "$copy"
docker exec "$container" sh -c "pg_dump -U harborops -Fc -d '$source_db' | pg_restore -U harborops --exit-on-error --single-transaction -d '$copy'"
[[ $(q "$copy" "$digest") == "$before" ]] || fail "members differ after the restore"
[[ $(q "$copy" "$orphans") == 0 ]] || fail "orphaned members after the restore"
checks="SELECT count(*) FROM pg_trigger WHERE tgenabled='O' AND tgname IN ('m13_members_checked_insert','m13_members_checked_update','m13_report_members_deleted','m13_report_key_immutable','m13_report_truncate_checked','m13_shipment_deleted','m13_shipment_rekeyed')"
[[ $(q "$copy" "$checks") == 7 ]] || fail "a member check is missing after the restore"
if out=$(q "$copy" "INSERT INTO operational_kpi_members (organization_id,report_id,metric_code,member_key,shipment_id) SELECT organization_id,report_id,'D01',g,g FROM (SELECT organization_id,report_id,gen_random_uuid() g FROM operational_kpi_members LIMIT 1) x" 2>&1); then fail "the copy accepted an unknown shipment"; fi
[[ $out == *fk_m13_member_shipment* ]] || fail "unexpected refusal: $out"
q "$copy" "DELETE FROM operational_kpi_reports"
[[ $(q "$copy" "SELECT count(*) FROM operational_kpi_members") == 0 ]] || fail "members outlived their reports in the copy"
echo "PASS restore: $before"
