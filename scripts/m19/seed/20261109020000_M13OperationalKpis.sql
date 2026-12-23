INSERT INTO operational_kpi_auditor_grants (organization_id,user_id,active,membership_version,changed_by_user_id)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000012',true,1,'00000000-0000-4000-8000-000000000011');
INSERT INTO operational_kpi_reports (id,organization_id,actor_user_id,actor_session_id,policy_version,filters_sha256,from_utc,before_utc,evaluated_at_utc,created_at_utc,expires_at_utc)
VALUES ('00000000-0000-4000-8000-0000000000f4','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021','m13-kpi-v1',repeat('f',64),'2026-11-01T00:00:00Z','2026-11-09T00:00:00Z','2026-11-09T00:00:00Z','2026-11-09T00:00:00Z','2026-11-09T00:10:00Z');
INSERT INTO operational_kpi_members (organization_id,report_id,metric_code,member_key,shipment_id)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-0000000000f4','K01','00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000071');
