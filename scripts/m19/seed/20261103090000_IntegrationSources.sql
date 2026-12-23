INSERT INTO integration_sources (id,organization_id,source_code,display_name,created_at_utc,updated_at_utc)
VALUES ('00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000041','synthetic-source','Synthetic Source','2026-11-01T00:00:00Z','2026-11-01T00:00:00Z');
INSERT INTO integration_credentials (id,organization_id,source_id,secret_digest,key_version,not_before_utc,expires_at_utc,created_at_utc)
VALUES ('00000000-0000-4000-8000-000000000092','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091',decode(repeat('ab',32),'hex'),'v1','2026-11-01T00:00:00Z','2026-12-31T00:00:00Z','2026-11-01T00:00:00Z');
