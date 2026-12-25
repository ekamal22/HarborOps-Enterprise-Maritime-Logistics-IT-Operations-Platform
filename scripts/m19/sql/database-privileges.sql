-- Owner, privileges and settings of the current database. A dump of one database
-- carries none of them, so restore has to re-establish and compare them.
SELECT line FROM (
  SELECT 'owner|' || pg_get_userbyid(d.datdba) AS line FROM pg_database d WHERE d.datname = current_database()
  UNION ALL
  SELECT 'acl|' || coalesce(r.rolname, 'PUBLIC') || '|' || x.privilege_type ||
         CASE WHEN x.is_grantable THEN '*' ELSE '' END
    FROM pg_database d
    CROSS JOIN LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) x
    LEFT JOIN pg_roles r ON r.oid = x.grantee
   WHERE d.datname = current_database()
  UNION ALL
  SELECT 'setting|' || coalesce(r.rolname, '*') || '|' || c
    FROM pg_db_role_setting s
    JOIN pg_database d ON d.oid = s.setdatabase AND d.datname = current_database()
    LEFT JOIN pg_roles r ON r.oid = s.setrole
    CROSS JOIN LATERAL unnest(s.setconfig) c
) s ORDER BY line COLLATE "C";
