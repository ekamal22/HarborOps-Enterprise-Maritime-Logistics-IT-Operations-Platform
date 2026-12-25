-- Re-checks stored rows against declared constraints instead of trusting that
-- the catalog entry proves the data.
DO $check$
DECLARE
    k record; bad bigint; problems text := ''; fk_count int := 0; ck_count int := 0;
BEGIN
    FOR k IN
        SELECT c.conname, c.conrelid::regclass AS child, c.confrelid::regclass AS parent,
               (SELECT string_agg(format('c.%I IS NOT NULL', a.attname), ' AND ')
                  FROM unnest(c.conkey) x JOIN pg_attribute a
                    ON a.attrelid=c.conrelid AND a.attnum=x) AS present,
               (SELECT string_agg(format('p.%I = c.%I', pa.attname, ca.attname), ' AND ')
                  FROM unnest(c.conkey, c.confkey) AS u(ck, pk)
                  JOIN pg_attribute ca ON ca.attrelid=c.conrelid AND ca.attnum=u.ck
                  JOIN pg_attribute pa ON pa.attrelid=c.confrelid AND pa.attnum=u.pk) AS joined
          FROM pg_constraint c WHERE c.contype='f'
    LOOP
        fk_count := fk_count + 1;
        EXECUTE format('SELECT count(*) FROM %s c WHERE %s AND NOT EXISTS (SELECT 1 FROM %s p WHERE %s)',
            k.child, k.present, k.parent, k.joined) INTO bad;
        IF bad > 0 THEN problems := problems || format('foreign key %s: %s orphan rows; ', k.conname, bad); END IF;
    END LOOP;
    FOR k IN
        SELECT c.conname, c.conrelid::regclass AS rel, pg_get_expr(c.conbin, c.conrelid) AS expr
          FROM pg_constraint c WHERE c.contype='c' AND c.conrelid <> 0
    LOOP
        ck_count := ck_count + 1;
        EXECUTE format('SELECT count(*) FROM %s WHERE NOT (%s)', k.rel, k.expr) INTO bad;
        IF bad > 0 THEN problems := problems || format('check %s: %s rows; ', k.conname, bad); END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE NOT convalidated) THEN
        problems := problems || 'unvalidated constraint present; ';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_index WHERE NOT indisvalid) THEN
        problems := problems || 'invalid index present; ';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'D') THEN
        problems := problems || 'disabled trigger present; ';
    END IF;

    -- Inbox and projection invariants, applied only once the tables exist.
    IF to_regclass('public.tracking_inbox_work_items') IS NOT NULL THEN
        SELECT count(*) INTO bad FROM public.tracking_inbox_receipts r
         WHERE (SELECT count(*) FROM public.tracking_accepted_events e WHERE e.receipt_id=r.id) <> 1
            OR (SELECT count(*) FROM public.tracking_inbox_work_items w WHERE w.receipt_id=r.id) <> 1;
        IF bad > 0 THEN problems := problems || format('%s receipts without exactly one event and work item; ', bad); END IF;
    END IF;
    IF to_regclass('public.tracking_processing_effects') IS NOT NULL THEN
        SELECT count(*) INTO bad FROM public.tracking_inbox_work_items w
         WHERE (w.state='Processed') <> EXISTS (SELECT 1 FROM public.tracking_processing_effects x
                                               WHERE x.receipt_id=w.receipt_id);
        IF bad > 0 THEN problems := problems || format('%s work items disagree with effects; ', bad); END IF;
    END IF;
    IF to_regclass('public.shipment_tracking_input_versions') IS NOT NULL THEN
        SELECT count(*) INTO bad FROM public.tracking_processing_effects x
         WHERE NOT EXISTS (SELECT 1 FROM public.shipment_tracking_timeline_entries t
                            WHERE t.receipt_id=x.receipt_id);
        IF bad > 0 THEN problems := problems || format('%s effects missing from the timeline; ', bad); END IF;
        SELECT count(*) INTO bad FROM public.shipment_tracking_input_versions v
         WHERE v.event_count <> (SELECT count(*) FROM public.tracking_processing_effects x
               WHERE x.organization_id=v.organization_id AND x.shipment_id=v.shipment_id);
        IF bad > 0 THEN problems := problems || format('%s input versions disagree with effects; ', bad); END IF;
    END IF;
    -- Report members have no foreign key to their report or shipment; triggers
    -- enforce both on write, so the stored rows are checked here directly.
    IF to_regclass('public.operational_kpi_members') IS NOT NULL THEN
        SELECT count(*) INTO bad FROM public.operational_kpi_members m
         WHERE NOT EXISTS (SELECT 1 FROM public.operational_kpi_reports r
                            WHERE r.id=m.report_id AND r.organization_id=m.organization_id);
        IF bad > 0 THEN problems := problems || format('%s report members without their report; ', bad); END IF;
        SELECT count(*) INTO bad FROM public.operational_kpi_members m
         WHERE NOT EXISTS (SELECT 1 FROM public.shipments s
                            WHERE s.organization_id=m.organization_id AND s.id=m.shipment_id);
        IF bad > 0 THEN problems := problems || format('%s report members without their shipment; ', bad); END IF;
    END IF;
    IF problems <> '' THEN RAISE EXCEPTION 'integrity failed: %', problems; END IF;
    RAISE NOTICE 'integrity ok: % foreign keys, % check constraints', fk_count, ck_count;
END $check$;
