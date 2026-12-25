INSERT INTO audit_entries
SELECT (jsonb_populate_record(a, jsonb_build_object('id',gen_random_uuid(),
        'event_type','shipment.export_prepared','correlation_id','m19-seed-export'))).*
  FROM audit_entries a ORDER BY a.id LIMIT 1;
