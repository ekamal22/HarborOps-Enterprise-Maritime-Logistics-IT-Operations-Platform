-- The migration adds an index over unfinished work. A new accepted event gives it
-- another pending row.
BEGIN;
INSERT INTO tracking_inbox_receipts VALUES
 ('00000000-0000-4000-8000-0000000000af','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000092','tnt-2.2-harborops-v1','m19-event-15',
  sha256(convert_to('payload-15','UTF8')),convert_to('{"n":15}','UTF8'),'2026-12-25T13:00:00Z','m19-seed-r15');
INSERT INTO tracking_accepted_events VALUES
 ('00000000-0000-4000-8000-0000000000bf','00000000-0000-4000-8000-0000000000af','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091','Transport','DEPA','ACT','2.2.0','2026-12-25T12:30:00Z',NULL,'VOY-001',
  convert_to('{"n":15}','UTF8'),'{"n":15}');
INSERT INTO tracking_inbox_work_items (receipt_id,organization_id,source_id,created_at_utc,updated_at_utc)
VALUES ('00000000-0000-4000-8000-0000000000af','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091','2026-12-25T13:00:00Z','2026-12-25T13:00:00Z');
COMMIT;
