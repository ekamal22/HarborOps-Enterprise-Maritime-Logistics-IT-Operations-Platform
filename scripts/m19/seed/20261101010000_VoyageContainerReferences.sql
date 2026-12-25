INSERT INTO voyages (id,organization_id,reference_code,vessel_id,origin_port_id,destination_port_id,source_kind,version,created_at_utc,updated_at_utc)
VALUES ('00000000-0000-4000-8000-000000000061','00000000-0000-4000-8000-000000000041','VOY-001','00000000-0000-4000-8000-000000000055','00000000-0000-4000-8000-000000000051','00000000-0000-4000-8000-000000000052','Synthetic',1,'2026-11-01T00:00:00Z','2026-11-01T00:00:00Z');
INSERT INTO containers (id,organization_id,reference_code,identifier_kind,container_identifier,equipment_type,source_kind,version,created_at_utc,updated_at_utc) VALUES
 ('00000000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000041','BOX-1','Synthetic','SYN-BOX-AAAA1','Dry20','Synthetic',1,'2026-11-01T00:00:00Z','2026-11-01T00:00:00Z'),
 ('00000000-0000-4000-8000-000000000063','00000000-0000-4000-8000-000000000041','BOX-2','Synthetic','SYN-BOX-AAAA2','Dry40','Synthetic',1,'2026-11-01T00:00:00Z','2026-11-01T00:00:00Z');
