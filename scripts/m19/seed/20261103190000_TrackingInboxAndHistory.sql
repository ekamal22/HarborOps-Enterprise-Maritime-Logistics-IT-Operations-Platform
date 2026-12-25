BEGIN;
INSERT INTO tracking_inbox_receipts
SELECT ('00000000-0000-4000-8000-0000000000a' || n)::uuid,'00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091','00000000-0000-4000-8000-000000000092','tnt-2.2-harborops-v1','m19-event-' || n,
       sha256(convert_to('payload-' || n,'UTF8')), convert_to('{"n":' || n || '}','UTF8'),
       timestamptz '2026-11-01T06:00:00Z' + n * interval '1 minute','m19-seed-r' || n
  FROM generate_series(1,9) n;
INSERT INTO tracking_accepted_events
SELECT ('00000000-0000-4000-8000-0000000000b' || n)::uuid,('00000000-0000-4000-8000-0000000000a' || n)::uuid,'00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091',
       CASE WHEN n IN (5,6,7,8) THEN 'Transport' ELSE 'Equipment' END,
       CASE WHEN n IN (5,6,7,8) THEN 'ARRI' WHEN n = 2 THEN 'GTOT' ELSE 'GTIN' END,
       'ACT','2.2.0', timestamptz '2026-11-01T05:00:00Z' + n * interval '1 minute',
       CASE WHEN n IN (5,6,7,8) THEN NULL ELSE 'SYN-BOX-AAAA1' END,
       CASE WHEN n IN (5,6,7,8) THEN 'VOY-001' END,
       convert_to('{"n":' || n || '}','UTF8'), jsonb_build_object('n', n)
  FROM generate_series(1,9) n;
INSERT INTO tracking_inbox_work_items (receipt_id,organization_id,source_id,created_at_utc,updated_at_utc)
SELECT ('00000000-0000-4000-8000-0000000000a' || n)::uuid,'00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091',
       timestamptz '2026-11-01T06:00:00Z' + n * interval '1 minute',
       timestamptz '2026-11-01T06:00:00Z' + n * interval '1 minute'
  FROM generate_series(1,9) n;
INSERT INTO tracking_receipt_conflicts VALUES
 ('00000000-0000-4000-8000-0000000000c1','00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091',sha256(convert_to('different','UTF8')),'2026-11-01T07:00:00Z','m19-seed-conflict');
COMMIT;
