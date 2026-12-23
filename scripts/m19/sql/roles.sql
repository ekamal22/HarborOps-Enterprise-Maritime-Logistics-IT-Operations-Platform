-- Emits idempotent DDL for the application runtime roles. Passwords are never
-- read or written; the migration entry point sets them again after restore.
SELECT format($f$DO $r$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=%L) THEN CREATE ROLE %I; END IF;
END $r$;
ALTER ROLE %I WITH %s %s NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;$f$,
  rolname, rolname, rolname,
  CASE WHEN rolcanlogin THEN 'LOGIN' ELSE 'NOLOGIN' END,
  CASE WHEN rolinherit THEN 'INHERIT' ELSE 'NOINHERIT' END)
  FROM pg_roles WHERE rolname LIKE 'harborops\_%' AND NOT rolsuper ORDER BY rolname;
