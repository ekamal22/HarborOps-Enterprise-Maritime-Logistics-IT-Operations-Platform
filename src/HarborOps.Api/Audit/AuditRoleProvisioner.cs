using System.Data;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace HarborOps.Api.Audit;

// Executed only by the migration entry point using its privileged connection.
// Runtime connections cannot create roles or grant themselves privileges.
public static class AuditRoleProvisioner
{
    public static async Task ProvisionAsync(HarborOpsDbContext database,
        IConfiguration configuration, CancellationToken ct)
    {
        var apiSecret = configuration["AuditRoles:ApiPassword"];
        var workerSecret = configuration["AuditRoles:WorkerPassword"];
        // The values shipped in .env.example are public and must never become credentials.
        if (new[] { apiSecret, workerSecret, new NpgsqlConnectionStringBuilder(
                database.Database.GetDbConnection().ConnectionString).Password }
            .Any(secret => secret?.StartsWith("replace-with-", StringComparison.OrdinalIgnoreCase) == true))
            throw new InvalidOperationException("Replace the example database passwords before migrating");
        if (string.IsNullOrEmpty(apiSecret) && string.IsNullOrEmpty(workerSecret))
            return; // Existing offline migration/test environments can provision roles separately.
        if (string.IsNullOrWhiteSpace(apiSecret) || string.IsNullOrWhiteSpace(workerSecret) ||
            string.Equals(apiSecret, workerSecret, StringComparison.Ordinal))
            throw new InvalidOperationException("Separate API and worker database credentials are required");

        var connection = (NpgsqlConnection)database.Database.GetDbConnection();
        var migratorSecret = new NpgsqlConnectionStringBuilder(connection.ConnectionString).Password;
        if (string.Equals(apiSecret, migratorSecret, StringComparison.Ordinal) ||
            string.Equals(workerSecret, migratorSecret, StringComparison.Ordinal))
            throw new InvalidOperationException("Database runtime credentials must differ from migration credentials");
        var close = connection.State != ConnectionState.Open;
        if (close) await connection.OpenAsync(ct);
        try
        {
            await EnsureRoleAsync(connection, "harborops_api", apiSecret, ct);
            await EnsureRoleAsync(connection, "harborops_worker", workerSecret, ct);
            await ExecuteAsync(connection, """
                REVOKE CREATE ON SCHEMA public FROM PUBLIC;
                DO $connect$
                BEGIN
                    -- The database name is not fixed: the migration target may be a renamed
                    -- or disposable verification database.
                    EXECUTE format('GRANT CONNECT ON DATABASE %I TO harborops_api, harborops_worker',
                        current_database());
                END $connect$;
                GRANT USAGE ON SCHEMA public TO harborops_api, harborops_worker;

                -- The HTTP runtime can read app data and modify only currently
                -- implemented mutable resources. No general DELETE, DDL or role grants.
                REVOKE ALL ON ALL TABLES IN SCHEMA public FROM harborops_api;
                GRANT SELECT ON ALL TABLES IN SCHEMA public TO harborops_api;
                GRANT INSERT ON users, user_credentials, auth_sessions, auth_events,
                    organizations, organization_memberships, ports, vessels, voyages,
                    containers, shipments, shipment_status_changes,
                    shipment_container_assignments, shipment_voyage_assignments,
                    integration_sources, integration_credentials,
                    tracking_inbox_receipts, tracking_accepted_events,
                    tracking_inbox_work_items, tracking_receipt_conflicts
                    TO harborops_api;
                GRANT UPDATE ON users, user_credentials, auth_sessions,
                    organizations, organization_memberships, ports, vessels, voyages,
                    containers, shipments, shipment_container_assignments,
                    shipment_voyage_assignments, integration_sources,
                    integration_credentials, tracking_inbox_work_items TO harborops_api;
                GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO harborops_api;
                REVOKE ALL ON TABLE audit_entries FROM harborops_api;
                GRANT SELECT ON TABLE audit_entries TO harborops_api;
                -- M18 incident access is separately tenant-scoped by the migration's
                -- row-level policies and by current session and organization checks.
                -- The API may append history, but cannot edit or delete it.
                DO $m18_role_grants$
                BEGIN
                    IF to_regclass('public.it_incidents') IS NOT NULL THEN
                        GRANT EXECUTE ON FUNCTION m18_scoped_session(uuid) TO harborops_api;
                        REVOKE ALL ON it_incidents, it_incident_events,
                            it_incident_notes, it_incident_actions,
                            it_incident_action_events, it_incident_evidence,
                            it_incident_operation_ids, it_incident_read_grants
                            FROM harborops_api;
                        GRANT SELECT ON it_incidents, it_incident_events,
                            it_incident_notes, it_incident_actions,
                            it_incident_action_events, it_incident_evidence,
                            it_incident_operation_ids, it_incident_read_grants
                            TO harborops_api;
                        GRANT INSERT ON it_incidents, it_incident_events,
                            it_incident_notes, it_incident_actions,
                            it_incident_action_events, it_incident_evidence,
                            it_incident_operation_ids, it_incident_read_grants
                            TO harborops_api;
                        -- Column-level update rights: identity, tenant, creator and
                        -- operation-digest columns can never be rewritten by the runtime role.
                        GRANT UPDATE (severity, state, impact_code, updated_at_utc,
                            assigned_to, root_cause_code, resolved_by, closed_by,
                            resolved_at_utc, closed_at_utc, version, recovery_verified,
                            integrity_verified, actions_dispositioned, recovery_verified_at_utc)
                            ON it_incidents TO harborops_api;
                        GRANT UPDATE (state, version, updated_at_utc)
                            ON it_incident_actions TO harborops_api;
                        GRANT UPDATE (incident_id, result_version)
                            ON it_incident_operation_ids TO harborops_api;
                        GRANT UPDATE (granted_by, status, expires_at_utc, version, revoked_at_utc)
                            ON it_incident_read_grants TO harborops_api;
                    END IF;
                END $m18_role_grants$;
                -- M10 is strictly additive to the already accepted M9/M16 role matrix.
                -- The API may write only corrections, replay acknowledgments and
                -- derived projections. Immutable source/index/correction generation
                -- tables remain accessible only through migration-owned triggers.
                DO $m10_roles$
                BEGIN
                    IF to_regclass('public.shipment_tracking_projections') IS NOT NULL
                       AND to_regclass('public.shipment_tracking_corrections') IS NOT NULL
                       AND to_regclass('public.shipment_tracking_operation_replays') IS NOT NULL
                       AND to_regclass('public.shipment_projection_applications') IS NOT NULL THEN
                        GRANT INSERT ON shipment_tracking_operation_replays,
                            shipment_tracking_projections,
                            shipment_projection_applications TO harborops_api;
                        GRANT UPDATE ON shipment_tracking_projections TO harborops_api;
                    END IF;
                END $m10_roles$;
                -- The previous M10 grant is removed on upgraded databases too.
                DO $m10_authority$
                BEGIN
                    IF to_regclass('public.shipment_tracking_corrections') IS NOT NULL THEN
                        REVOKE INSERT ON shipment_tracking_corrections FROM harborops_api;
                    END IF;
                    IF to_regclass('public.m10_correction_proof_keys') IS NOT NULL THEN
                        REVOKE ALL ON m10_correction_proof_keys,
                            m10_correction_proof_nonces FROM harborops_api;
                        GRANT EXECUTE ON FUNCTION m10_apply_signed_correction(
                            uuid,uuid,uuid,uuid,bigint,uuid,uuid,varchar,varchar,
                            varchar,uuid,uuid,bigint,varchar) TO harborops_api;
                    END IF;
                END $m10_authority$;

                -- M11 tables are read-only to the HTTP login. All exception
                -- state changes and central audit writes pass through signed
                -- migration-owned functions. Nonces are never exposed.
                DO $m11_roles$
                BEGIN
                    IF to_regclass('public.shipment_exceptions') IS NOT NULL
                       AND to_regclass('public.shipment_exception_proof_nonces') IS NOT NULL THEN
                        REVOKE ALL ON shipment_exception_proof_nonces,
                            shipment_exception_replays FROM harborops_api;
                        GRANT EXECUTE ON FUNCTION m11_read_allowed(uuid),
                            m11_due_allowed() TO harborops_api;
                        GRANT EXECUTE ON FUNCTION m11_apply_signed_evaluation(
                            uuid,uuid,varchar,varchar,varchar,varchar,varchar,varchar,
                            timestamptz,timestamptz,timestamptz,bigint,bigint,bigint,
                            uuid,bigint,varchar) TO harborops_api;
                        GRANT EXECUTE ON FUNCTION m11_apply_signed_action(
                            uuid,uuid,uuid,uuid,varchar,bigint,varchar,uuid,uuid,bigint,varchar)
                            TO harborops_api;
                    END IF;
                END $m11_roles$;

                GRANT EXECUTE ON FUNCTION
                    m16_record_audit_access(uuid,varchar,uuid,uuid,uuid,varchar) TO harborops_api;
                DO $m12_export$
                BEGIN
                    IF to_regclass('public.m12_export_proof_keys') IS NOT NULL THEN
                        REVOKE ALL ON TABLE public.m12_export_proof_keys
                            FROM harborops_api, harborops_worker;
                        GRANT EXECUTE ON FUNCTION m12_record_shipment_export(
                            uuid,uuid,uuid,integer,bigint,varchar,varchar,bigint,varchar)
                            TO harborops_api;
                        REVOKE ALL ON FUNCTION m12_record_shipment_export(
                            uuid,uuid,uuid,integer,bigint,varchar,varchar,bigint,varchar)
                            FROM harborops_worker;
                    END IF;
                END $m12_export$;


                -- M13 reporting storage is scoped by signed session RLS. Grants
                -- mutate only through the Administrator-authorized definer.
                DO $m13_roles$
                BEGIN
                    IF to_regclass('public.operational_kpi_reports') IS NOT NULL THEN
                        GRANT SELECT, INSERT, DELETE ON operational_kpi_reports,
                            operational_kpi_members TO harborops_api;
                        GRANT SELECT ON operational_kpi_auditor_grants TO harborops_api;
                        GRANT EXECUTE ON FUNCTION m13_scoped_role(uuid),
                            m13_scope_matches(uuid,uuid,uuid),m13_can_view(uuid),
                            m13_can_manage(uuid),m13_member_access(uuid,uuid),
                            m13_set_auditor_grant(uuid,uuid,uuid,uuid,boolean),
                            m13_prune_expired(uuid,integer),
                            m13_lock_auditor_grant(uuid,uuid,uuid),
                            m13_lock_report(uuid,uuid,uuid,uuid,varchar)
                            TO harborops_api;
                        -- A database stopped between the base M13 migration and
                        -- the later capacity migration must provision the base
                        -- functions without attempting grants on absent functions.
                        -- Capacity functions are granted only when each exists.
                        IF to_regprocedure('public.m13_prune_expired_idle(integer)')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_prune_expired_idle(integer)
                                TO harborops_api;
                        END IF;
                        IF to_regprocedure('public.m13_expired_backlog()')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_expired_backlog()
                                TO harborops_api;
                        END IF;
                        IF to_regprocedure('public.m13_tenant_quota(uuid)')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_tenant_quota(uuid)
                                TO harborops_api;
                        END IF;
                        IF to_regprocedure('public.m13_user_quota(uuid)')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_user_quota(uuid)
                                TO harborops_api;
                        END IF;
                        IF to_regprocedure('public.m13_tenant_live_reports(uuid,uuid)')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_tenant_live_reports(uuid,uuid)
                                TO harborops_api;
                        END IF;
                        IF to_regprocedure('public.m13_scoped_evaluations(uuid)')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_scoped_evaluations(uuid)
                                TO harborops_api;
                        END IF;
                        IF to_regprocedure('public.m13_scoped_exceptions(uuid)')
                            IS NOT NULL THEN
                            GRANT EXECUTE ON FUNCTION m13_scoped_exceptions(uuid)
                                TO harborops_api;
                        END IF;
                    END IF;
                END $m13_roles$;

                -- M15 is SQL-only and independently ordered from M13.
                -- The broad runtime SELECT grant above must not expose the
                -- recipient table or the unscoped outbox/replay tables.
                DO $m15_roles$
                BEGIN
                    IF to_regclass('public.m15_notification_outbox') IS NOT NULL THEN
                        REVOKE ALL ON m15_notification_outbox,
                            m15_user_notifications,m15_notification_replays
                            FROM harborops_api,harborops_worker;
                        GRANT SELECT ON m15_user_notifications TO harborops_api;
                        GRANT EXECUTE ON FUNCTION m15_can_read(
                            uuid,uuid,uuid,bigint,uuid) TO harborops_api;
                        GRANT EXECUTE ON FUNCTION m15_deliver_pending(integer),
                            m15_delivery_status() TO harborops_api;
                        GRANT EXECUTE ON FUNCTION m15_apply_personal_action(
                            uuid,uuid,uuid,uuid,varchar,bigint,uuid,varchar)
                            TO harborops_api;
                    END IF;
                END $m15_roles$;

                -- Worker starts read-only against the accepted M8 schema.
                -- M9-specific column grants are activated only if M9 is present.
                REVOKE ALL ON ALL TABLES IN SCHEMA public FROM harborops_worker;
                -- Exactly the accepted M9 worker read set: no source or credential tables.
                GRANT SELECT ON tracking_inbox_receipts, tracking_accepted_events,
                    tracking_inbox_work_items,
                    organizations, containers, shipments,
                    shipment_container_assignments TO harborops_worker;
                REVOKE ALL ON TABLE audit_entries FROM harborops_worker;
                REVOKE ALL ON FUNCTION
                    m16_record_audit_access(uuid,varchar,uuid,uuid,uuid,varchar)
                    FROM harborops_worker;
                DO $worker_grants$
                BEGIN
                    IF to_regclass('public.tracking_work_attempt_events') IS NOT NULL
                       AND to_regclass('public.tracking_processing_effects') IS NOT NULL THEN
                        GRANT SELECT ON tracking_work_attempt_events,
                            tracking_processing_effects TO harborops_worker;
                        -- M9 Manager redrive writes one immutable, attributed attempt
                        -- row in the same transaction as the work-item transition.
                        -- The worker remains unable to insert attempt records.
                        GRANT INSERT ON tracking_work_attempt_events TO harborops_api;
                        -- M9 attempt history is written exclusively by its
                        -- security-definer transition trigger.
                        GRANT INSERT ON tracking_processing_effects TO harborops_worker;
                        GRANT UPDATE (state,attempt_count,lease_token,lease_epoch,
                            lease_expires_at_utc,available_at_utc,redrive_generation,
                            last_error_code,completed_at_utc,resolution_kind,
                            updated_at_utc) ON tracking_inbox_work_items TO harborops_worker;
                        GRANT EXECUTE ON FUNCTION m9_lock_active_organization(uuid)
                            TO harborops_worker;

                        -- The API identity holds table-level UPDATE on work items and INSERT on
                        -- attempt history only so the Manager redrive can run in one transaction.
                        -- These guards confine that identity to exactly that transition and to
                        -- the attributed Redriven record, plus the operator closure of parked work
                        -- and its attributed ReconciliationClosed record, so a compromised HTTP
                        -- runtime cannot claim leases, finish work or forge worker attempt history.
                        -- Other roles (migrator, worker) are unaffected.
                        -- These functions also run nested inside the SECURITY DEFINER M9 transition
                        -- trigger (search_path=pg_catalog), so every relation is schema-qualified
                        -- through TG_TABLE_SCHEMA and no unqualified name is parsed.
                        CREATE OR REPLACE FUNCTION m16_api_scope_work_item() RETURNS trigger
                            LANGUAGE plpgsql SET search_path = pg_catalog AS $scope$
                        BEGIN
                            IF session_user = 'harborops_api' AND NOT COALESCE(
                                OLD.state IN ('NeedsReconciliation','DeadLetter')
                                AND NEW.state = 'Pending'
                                AND NEW.redrive_generation = OLD.redrive_generation + 1
                                OR OLD.state = 'NeedsReconciliation'
                                AND NEW.state = 'DeadLetter'
                                AND NEW.last_error_code = 'reconciliation_closed', false) THEN
                                RAISE EXCEPTION 'API role is limited to manual redrive and reconciliation closure'
                                    USING ERRCODE='23514';
                            END IF;
                            RETURN NEW;
                        END $scope$;
                        CREATE OR REPLACE FUNCTION m16_api_scope_attempt() RETURNS trigger
                            LANGUAGE plpgsql SET search_path = pg_catalog AS $scope$
                        DECLARE valid boolean := true;
                        BEGIN
                            IF session_user = 'harborops_api' THEN
                                -- A new intake is Pending at generation zero. It has never
                                -- been redriven, so allowing a matching Redriven record here
                                -- would let this runtime role forge immutable attempt history.
                                -- The M9 redrive path increments generation and resets the
                                -- attempt counter before inserting its attributed record.
                                -- A closure record must match work that this role has just moved
                                -- to the reserved closed code; its unique index admits one record
                                -- per generation, so an existing closure cannot be restated.
                                valid := COALESCE(
                                    NEW.actor_user_id IS NOT NULL
                                    AND (NEW.event_kind = 'Redriven'
                                         AND NEW.generation BETWEEN 1 AND 3
                                         AND NEW.attempt_count = 0
                                         AND NEW.reason_code = 'manual_redrive'
                                      OR NEW.event_kind = 'ReconciliationClosed'
                                         AND NEW.reason_code = 'reconciliation_closed'), false);
                                IF valid THEN
                                    EXECUTE format(
                                        'SELECT EXISTS (
                                            SELECT 1 FROM %1$I.tracking_inbox_work_items w
                                             WHERE w.receipt_id = $1 AND w.organization_id = $2
                                               AND w.source_id = $3
                                               AND w.redrive_generation = $4 AND w.lease_epoch = $5
                                               AND ($7 = ''Redriven'' AND w.state = ''Pending''
                                                 OR $7 = ''ReconciliationClosed'' AND w.state = ''DeadLetter''
                                                    AND w.last_error_code = ''reconciliation_closed''
                                                    AND w.attempt_count = $8))
                                          AND EXISTS (
                                            SELECT 1 FROM %1$I.organization_memberships m
                                             WHERE m.organization_id = $2 AND m.user_id = $6
                                               AND m.status = ''Active'' AND m.role = ''Manager'')',
                                        TG_TABLE_SCHEMA)
                                    INTO valid
                                    USING NEW.receipt_id, NEW.organization_id, NEW.source_id,
                                          NEW.generation, NEW.lease_epoch, NEW.actor_user_id,
                                          NEW.event_kind, NEW.attempt_count;
                                END IF;
                                IF NOT valid THEN
                                    RAISE EXCEPTION 'API role may only record an attributed manual redrive or closure'
                                        USING ERRCODE='23514';
                                END IF;
                            END IF;
                            RETURN NEW;
                        END $scope$;
                        REVOKE ALL ON FUNCTION m16_api_scope_work_item() FROM PUBLIC;
                        REVOKE ALL ON FUNCTION m16_api_scope_attempt() FROM PUBLIC;
                        DROP TRIGGER IF EXISTS m16_api_scope_work_item ON tracking_inbox_work_items;
                        CREATE TRIGGER m16_api_scope_work_item BEFORE UPDATE
                            ON tracking_inbox_work_items FOR EACH ROW
                            EXECUTE FUNCTION m16_api_scope_work_item();
                        DROP TRIGGER IF EXISTS m16_api_scope_attempt ON tracking_work_attempt_events;
                        CREATE TRIGGER m16_api_scope_attempt BEFORE INSERT
                            ON tracking_work_attempt_events FOR EACH ROW
                            EXECUTE FUNCTION m16_api_scope_attempt();
                    ELSE
                        -- M9 was rolled back: drop any scope guard that referenced its columns.
                        DROP TRIGGER IF EXISTS m16_api_scope_work_item ON tracking_inbox_work_items;
                        DROP FUNCTION IF EXISTS m16_api_scope_work_item();
                        DROP FUNCTION IF EXISTS m16_api_scope_attempt();
                    END IF;
                END $worker_grants$;
                """, ct);
        }
        finally
        {
            if (close) await connection.CloseAsync();
        }
        await ProvisionCorrectionKeyAsync(database,
            configuration["M10CorrectionProof:Key"], ct);
        await ProvisionExportKeyAsync(database,
            configuration["M12ExportProof:Key"], ct);
    }

    // The migration identity alone provisions the verifier key. Production API
    // requests fail closed when the key has not been provisioned.
    public static async Task ProvisionCorrectionKeyAsync(HarborOpsDbContext database,
        string? encodedKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(encodedKey)) return;
        byte[] secret;
        try { secret = Convert.FromBase64String(encodedKey); }
        catch (FormatException error)
        {
            throw new InvalidOperationException("Invalid correction proof key encoding", error);
        }
        if (secret.Length != 32)
        {
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(secret);
            throw new InvalidOperationException("Correction proof key must contain 32 bytes");
        }
        var connection = (NpgsqlConnection)database.Database.GetDbConnection();
        var close = connection.State != ConnectionState.Open;
        if (close) await connection.OpenAsync(ct);
        try
        {
            await using var check = new NpgsqlCommand(
                "SELECT to_regclass('public.m10_correction_proof_keys') IS NOT NULL", connection);
            if (await check.ExecuteScalarAsync(ct) is not true) return;
            await using var put = new NpgsqlCommand("""
                INSERT INTO public.m10_correction_proof_keys (key_id, secret)
                VALUES (1,@key)
                ON CONFLICT (key_id) DO UPDATE SET secret=EXCLUDED.secret
                """, connection);
            put.Parameters.AddWithValue("key", secret);
            await put.ExecuteNonQueryAsync(ct);
        }
        finally
        {
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(secret);
            if (close) await connection.CloseAsync();
        }
    }

    // Only the privileged migration identity provisions or rotates this key.
    // It must never be granted directly to the API/worker runtime identities.
    public static async Task ProvisionExportKeyAsync(HarborOpsDbContext database,
        string? encodedKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(encodedKey)) return;
        byte[] secret;
        try { secret = Convert.FromBase64String(encodedKey); }
        catch (FormatException error)
        {
            throw new InvalidOperationException("Invalid export proof key encoding", error);
        }
        if (secret.Length != 32)
        {
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(secret);
            throw new InvalidOperationException("Export proof key must contain 32 bytes");
        }
        var connection = (NpgsqlConnection)database.Database.GetDbConnection();
        var close = connection.State != ConnectionState.Open;
        try
        {
            if (close) await connection.OpenAsync(ct);
            await using var check = new NpgsqlCommand(
                "SELECT to_regclass('public.m12_export_proof_keys') IS NOT NULL", connection);
            if (await check.ExecuteScalarAsync(ct) is not true) return;
            await using var put = new NpgsqlCommand("""
                INSERT INTO public.m12_export_proof_keys (key_id, secret)
                VALUES (1,@key)
                ON CONFLICT (key_id) DO UPDATE SET secret=EXCLUDED.secret
                """, connection);
            put.Parameters.AddWithValue("key", secret);
            await put.ExecuteNonQueryAsync(ct);
        }
        finally
        {
            System.Security.Cryptography.CryptographicOperations.ZeroMemory(secret);
            if (close && connection.State == System.Data.ConnectionState.Open)
                await connection.CloseAsync();
        }
    }

    private static async Task EnsureRoleAsync(NpgsqlConnection connection,
        string role, string secret, CancellationToken ct)
    {
        await using var exists = new NpgsqlCommand(
            "SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = @name)", connection);
        exists.Parameters.AddWithValue("name", role);
        var found = (bool)(await exists.ExecuteScalarAsync(ct) ?? false);

        // PostgreSQL utility statements cannot accept a password parameter.
        // Quote it server-side using quote_literal, never string escaping in code.
        await using var quote = new NpgsqlCommand("SELECT quote_literal(@secret)", connection);
        quote.Parameters.AddWithValue("secret", secret);
        var passwordLiteral = (string)(await quote.ExecuteScalarAsync(ct)
            ?? throw new InvalidOperationException("Database credential quoting failed"));
        var command = found
            ? $"ALTER ROLE {role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD {passwordLiteral}"
            : $"CREATE ROLE {role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD {passwordLiteral}";
        await ExecuteAsync(connection, command, ct);

        // An inherited role or an owned object would let a runtime login step around the append-only
        // guards (an owner may disable its own triggers). Refuse instead of repairing it silently.
        await using var elevated = new NpgsqlCommand("""
            SELECT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = r.oid)
                OR EXISTS (SELECT 1 FROM pg_shdepend WHERE refclassid = 'pg_authid'::regclass
                           AND refobjid = r.oid AND deptype = 'o')
            FROM pg_roles r WHERE r.rolname = @name
            """, connection);
        elevated.Parameters.AddWithValue("name", role);
        if (await elevated.ExecuteScalarAsync(ct) is not false)
            throw new InvalidOperationException(
                $"Runtime database role {role} must not own objects or belong to another role");
    }

    private static async Task ExecuteAsync(NpgsqlConnection connection,
        string sql, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(ct);
    }
}
