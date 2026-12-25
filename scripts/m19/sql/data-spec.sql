SELECT format('%I.%I', n.nspname, c.relname) || '|' ||
       string_agg(format('%I', a.attname), ',' ORDER BY a.attnum)
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
 WHERE c.relkind IN ('r','p')
   AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
   AND c.relname NOT LIKE '%\_proof\_keys'
 GROUP BY n.nspname, c.relname
 ORDER BY 1;
