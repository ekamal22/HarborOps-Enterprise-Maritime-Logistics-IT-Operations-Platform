-- The migration adds functions only. A second live report gives the capacity
-- functions more than one row to count after restore.
INSERT INTO operational_kpi_reports (id,organization_id,actor_user_id,actor_session_id,policy_version,filters_sha256,from_utc,before_utc,evaluated_at_utc,created_at_utc,expires_at_utc)
VALUES ('00000000-0000-4000-8000-0000000000f5','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021','m13-kpi-v1',repeat('1',64),'2026-11-02T00:00:00Z','2026-11-10T00:00:00Z','2026-11-10T00:00:00Z','2026-11-10T00:00:00Z','2026-11-10T00:10:00Z');
INSERT INTO operational_kpi_members (organization_id,report_id,metric_code,member_key,shipment_id)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-0000000000f5','K01','00000000-0000-4000-8000-000000000072','00000000-0000-4000-8000-000000000072');
