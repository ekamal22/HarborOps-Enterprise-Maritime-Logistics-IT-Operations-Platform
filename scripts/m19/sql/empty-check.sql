-- Counts anything that would make a restore target non-empty.
SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
         WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname<>'information_schema')
     + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
         WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname<>'information_schema')
     + (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
         WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname<>'information_schema')
     + (SELECT count(*) FROM pg_namespace WHERE nspname NOT LIKE 'pg\_%'
         AND nspname NOT IN ('information_schema','public'))
     + (SELECT count(*) FROM pg_extension WHERE extname<>'plpgsql')
     + (SELECT count(*) FROM pg_largeobject_metadata)
     + (SELECT count(*) FROM pg_database WHERE NOT datistemplate
         AND datname NOT IN ('postgres', current_database()));
