-- Effective privileges of each runtime role, in the format of role-matrix.tsv.
-- A role that does not exist is reported as "na".
WITH r(ord, rolname) AS (
    VALUES (1,'harborops_api'), (2,'harborops_worker'), (3,'harborops_projector')
), present AS (
    SELECT r.ord, r.rolname, p.oid FROM r LEFT JOIN pg_roles p ON p.rolname = r.rolname
), ns AS (
    SELECT oid, nspname FROM pg_namespace
     WHERE nspname NOT LIKE 'pg\_%' AND nspname <> 'information_schema'
), rel AS (
    SELECT c.oid, CASE WHEN ns.nspname = 'public' THEN c.relname ELSE ns.nspname || '.' || c.relname END AS name,
           CASE WHEN c.relforcerowsecurity THEN 'forced' WHEN c.relrowsecurity THEN 'on' ELSE 'off' END AS rls
      FROM pg_class c JOIN ns ON ns.oid = c.relnamespace
     WHERE c.relkind IN ('r','p','v','m','f')
), rel_priv AS (
    SELECT rel.name, rel.rls, p.ord,
      CASE WHEN p.oid IS NULL THEN 'na' ELSE coalesce(nullif(
        (SELECT string_agg(
            CASE WHEN has_table_privilege(p.oid, rel.oid, x.priv) THEN x.letter
                 ELSE (SELECT x.letter || '(' || string_agg(a.attname::text, ',' ORDER BY a.attname::text COLLATE "C") || ')'
                         FROM pg_attribute a
                        WHERE x.bycolumn AND a.attrelid = rel.oid AND a.attnum > 0 AND NOT a.attisdropped
                          AND has_column_privilege(p.oid, rel.oid, a.attnum,
                                CASE WHEN x.bycolumn THEN x.priv ELSE 'SELECT' END)
                       HAVING count(*) > 0)
            END, '' ORDER BY x.ord)
           FROM (VALUES (1,'S','SELECT',true), (2,'I','INSERT',true), (3,'U','UPDATE',true),
                        (4,'D','DELETE',false), (5,'T','TRUNCATE',false),
                        (6,'R','REFERENCES',true), (7,'G','TRIGGER',false)) x(ord, letter, priv, bycolumn)),
        ''), '-') END AS privs
      FROM rel CROSS JOIN present p
), fn AS (
    SELECT f.oid, CASE WHEN ns.nspname = 'public' THEN f.proname ELSE ns.nspname || '.' || f.proname END AS name,
           f.prosecdef
      FROM pg_proc f JOIN ns ON ns.oid = f.pronamespace
     WHERE NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = f.oid AND d.deptype = 'e')
)
SELECT 'table|' || name || '|rls=' || rls || '|' || string_agg(privs, '|' ORDER BY ord)
  FROM rel_priv GROUP BY name, rls
UNION ALL
SELECT 'function|' || fn.name || '|definer=' || CASE WHEN fn.prosecdef THEN 't' ELSE 'f' END || '|' ||
       string_agg(CASE WHEN p.oid IS NULL THEN 'na'
                       WHEN has_function_privilege(p.oid, fn.oid, 'EXECUTE') THEN 'X' ELSE '-' END,
                  '|' ORDER BY p.ord)
  FROM fn CROSS JOIN present p GROUP BY fn.oid, fn.name, fn.prosecdef
UNION ALL
SELECT 'schema|' || ns.nspname || '|-|' ||
       string_agg(CASE WHEN p.oid IS NULL THEN 'na' ELSE coalesce(nullif(
           CASE WHEN has_schema_privilege(p.oid, ns.oid, 'USAGE') THEN 'U' ELSE '' END ||
           CASE WHEN has_schema_privilege(p.oid, ns.oid, 'CREATE') THEN 'C' ELSE '' END, ''), '-') END,
                  '|' ORDER BY p.ord)
  FROM ns CROSS JOIN present p GROUP BY ns.nspname
UNION ALL
SELECT 'database|(current)|-|' ||
       string_agg(CASE WHEN p.oid IS NULL THEN 'na' ELSE coalesce(nullif(
           CASE WHEN has_database_privilege(p.oid, current_database(), 'CONNECT') THEN 'C' ELSE '' END ||
           CASE WHEN has_database_privilege(p.oid, current_database(), 'CREATE') THEN 'R' ELSE '' END ||
           CASE WHEN has_database_privilege(p.oid, current_database(), 'TEMPORARY') THEN 'T' ELSE '' END,
           ''), '-') END, '|' ORDER BY p.ord)
  FROM present p;
