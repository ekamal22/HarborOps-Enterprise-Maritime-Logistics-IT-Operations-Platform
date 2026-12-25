-- One line per object. Expression text is normalized for casts and parentheses
-- because PostgreSQL re-deparses them differently after a dump and reload.
CREATE FUNCTION pg_temp.norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT regexp_replace(regexp_replace(coalesce(t,''),
    '::(character varying|text|bpchar)(\[\])?', '', 'g'), '[()\s]+', '', 'g')
$f$;
CREATE FUNCTION pg_temp.acl(a aclitem[]) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT coalesce(string_agg(g, ',' ORDER BY g COLLATE "C"), '') FROM (
    SELECT coalesce(r.rolname,'PUBLIC') || ':' || x.privilege_type ||
           CASE WHEN x.is_grantable THEN '*' ELSE '' END AS g
      FROM pg_catalog.aclexplode(a) x
      LEFT JOIN pg_catalog.pg_roles r ON r.oid = x.grantee) s
$f$;
SELECT 'schema|' || n.nspname || '|' || pg_temp.acl(n.nspacl)
  FROM pg_namespace n
 WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema';
SELECT 'relation|' || n.nspname || '.' || c.relname || '|' || c.relkind::text || '|owner=' ||
       pg_get_userbyid(c.relowner) || '|rls=' || c.relrowsecurity || ',' || c.relforcerowsecurity ||
       '|acl=' || pg_temp.acl(c.relacl)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE c.relkind IN ('r','p','v','m','S')
   AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema';
SELECT 'column|' || n.nspname || '.' || c.relname || '.' || a.attname || '|' ||
       format_type(a.atttypid, a.atttypmod) || '|notnull=' || a.attnotnull || '|default=' ||
       pg_temp.norm(pg_get_expr(d.adbin, d.adrelid)) || '|acl=' || pg_temp.acl(a.attacl)
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
 WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r','p','v','m')
   AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema';
SELECT 'constraint|' || n.nspname || '.' || c.relname || '.' || k.conname || '|valid=' ||
       k.convalidated || ',deferrable=' || k.condeferrable || ',deferred=' || k.condeferred ||
       '|' || pg_temp.norm(pg_get_constraintdef(k.oid))
  FROM pg_constraint k
  JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema';
SELECT 'index|' || n.nspname || '.' || c.relname || '|valid=' || i.indisvalid || '|' ||
       pg_temp.norm(pg_get_indexdef(i.indexrelid))
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema';
SELECT 'trigger|' || n.nspname || '.' || c.relname || '.' || t.tgname || '|enabled=' ||
       t.tgenabled::text || '|' || pg_temp.norm(pg_get_triggerdef(t.oid))
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE NOT t.tgisinternal
   AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema';
SELECT 'function|' || n.nspname || '.' || p.proname || '(' ||
       pg_get_function_identity_arguments(p.oid) || ')|owner=' || pg_get_userbyid(p.proowner) ||
       '|definer=' || p.prosecdef || '|config=' || coalesce(array_to_string(p.proconfig,';'),'') ||
       '|body=' || md5(p.prosrc) || '|acl=' ||
       pg_temp.acl(coalesce(p.proacl, acldefault('f', p.proowner)))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e');
SELECT 'policy|' || schemaname || '.' || tablename || '.' || policyname || '|' || cmd || '|' ||
       array_to_string(roles, ',') || '|' || pg_temp.norm(qual) || '|' || pg_temp.norm(with_check)
  FROM pg_policies;
SELECT 'extension|' || extname || '|' || extversion FROM pg_extension;
SELECT 'sequence|' || schemaname || '.' || sequencename || '|' || coalesce(last_value::text,'')
  FROM pg_sequences;
