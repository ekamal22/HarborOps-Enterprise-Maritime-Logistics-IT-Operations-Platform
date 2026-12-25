using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HarborOps.Infrastructure.Persistence.Migrations;

// Adds one operator transition: parked NeedsReconciliation work may be closed to the existing
// DeadLetter state with attributed, immutable evidence. Receipts, accepted events, attempt history and
// the admission predicate are unchanged. The three M9 functions are replaced as a whole because
// PostgreSQL has no partial replacement; without the closure fragments they equal the M9 originals.
[DbContext(typeof(HarborOpsDbContext))]
[Migration("20261225120000_M9ReconciliationClosure")]
public sealed class M9ReconciliationClosure : Migration
{
    // NULL-safe comparisons: a NULL result must never count as an allowed transition.
    private const string GuardReservation = """
                    -- Only the attributed operator closure may carry this code, and the
                    -- processing worker can never perform that closure.
                    IF NEW.last_error_code IS NOT DISTINCT FROM 'reconciliation_closed' AND
                       (session_user = 'harborops_worker' OR
                        OLD.state <> 'NeedsReconciliation' OR NEW.state <> 'DeadLetter') THEN
                        RAISE EXCEPTION 'Reconciliation closure is reserved for operators'
                            USING ERRCODE='23514';
                    END IF;

                """;
    private const string GuardTransition = """
                    ELSIF OLD.state = 'NeedsReconciliation' AND NEW.state = 'DeadLetter' THEN
                        allowed := NEW.last_error_code IS NOT DISTINCT FROM 'reconciliation_closed' AND
                            NEW.attempt_count = OLD.attempt_count AND
                            NEW.lease_epoch = OLD.lease_epoch AND
                            NEW.redrive_generation = OLD.redrive_generation AND
                            NEW.available_at_utc = OLD.available_at_utc AND
                            NEW.lease_token IS NULL AND NEW.lease_expires_at_utc IS NULL AND
                            NEW.completed_at_utc IS NOT NULL AND NEW.resolution_kind IS NULL;

                """;
    private const string LogException = """
                    ELSIF OLD.state='NeedsReconciliation' AND NEW.state='DeadLetter' THEN
                        -- Operator closures are attributed separately by the authenticated API.
                        RETURN NULL;

                """;
    private const string EvidenceRequirement = """
                    IF OLD.state = 'NeedsReconciliation' AND NEW.state = 'DeadLetter' AND NOT EXISTS (
                        SELECT 1 FROM tracking_work_attempt_events a
                        WHERE a.receipt_id = NEW.receipt_id
                          AND a.organization_id = NEW.organization_id
                          AND a.source_id = NEW.source_id
                          AND a.generation = NEW.redrive_generation
                          AND a.event_kind = 'ReconciliationClosed' AND a.actor_user_id IS NOT NULL
                    ) THEN
                        RAISE EXCEPTION 'Reconciliation closure requires immutable attributed evidence'
                            USING ERRCODE='23514';
                    END IF;

                """;

    private static string Functions(bool closure) => $"""
            CREATE OR REPLACE FUNCTION m9_guard_work_item() RETURNS trigger LANGUAGE plpgsql AS $fn$
            DECLARE
                at_utc timestamptz := clock_timestamp();
                allowed boolean := false;
            BEGIN
                IF TG_OP = 'DELETE' THEN
                    RAISE EXCEPTION 'Tracking work cannot be deleted' USING ERRCODE='23514';
                END IF;
                IF TG_OP = 'INSERT' THEN
                    IF NEW.state <> 'Pending' OR NEW.attempt_count <> 0 OR NEW.lease_epoch <> 0 OR
                       NEW.redrive_generation <> 0 OR NEW.lease_token IS NOT NULL OR
                       NEW.completed_at_utc IS NOT NULL OR NEW.last_error_code IS NOT NULL OR
                       NEW.updated_at_utc <> NEW.created_at_utc THEN
                        RAISE EXCEPTION 'Invalid initial tracking work' USING ERRCODE='23514';
                    END IF;
                    RETURN NEW;
                END IF;
                IF NEW.receipt_id IS DISTINCT FROM OLD.receipt_id OR
                   NEW.organization_id IS DISTINCT FROM OLD.organization_id OR
                   NEW.source_id IS DISTINCT FROM OLD.source_id OR
                   NEW.created_at_utc IS DISTINCT FROM OLD.created_at_utc OR
                   NEW.updated_at_utc < OLD.updated_at_utc THEN
                    RAISE EXCEPTION 'Immutable tracking work identity' USING ERRCODE='23514';
                END IF;
                IF OLD.state = 'Processed' THEN
                    RAISE EXCEPTION 'Processed work is terminal' USING ERRCODE='23514';
                END IF;
                -- The scoped service role cannot bypass the Manager-only redrive path.
                IF session_user = 'harborops_worker' AND
                   OLD.state IN ('DeadLetter','NeedsReconciliation') AND
                   NEW.state = 'Pending' THEN
                    RAISE EXCEPTION 'Worker role cannot perform manual redrive'
                        USING ERRCODE='23514';
                END IF;

            {(closure ? GuardReservation : "")}    IF OLD.state IN ('Pending','RetryWaiting') AND NEW.state = 'Leased' THEN
                    allowed := OLD.available_at_utc <= at_utc AND
                        NEW.attempt_count = OLD.attempt_count + 1 AND NEW.attempt_count <= 5 AND
                        NEW.redrive_generation = OLD.redrive_generation AND
                        NEW.lease_epoch = OLD.lease_epoch + 1 AND NEW.lease_token IS NOT NULL AND
                        NEW.lease_expires_at_utc > at_utc AND
                        NEW.lease_expires_at_utc <= at_utc + interval '10 minutes' AND
                        NEW.completed_at_utc IS NULL;
                ELSIF OLD.state = 'Leased' AND NEW.state = 'Leased' THEN
                    allowed := NEW.redrive_generation = OLD.redrive_generation AND
                        ((OLD.lease_expires_at_utc > at_utc AND
                          NEW.lease_token = OLD.lease_token AND NEW.lease_epoch = OLD.lease_epoch AND
                          NEW.attempt_count = OLD.attempt_count AND
                          NEW.lease_expires_at_utc > OLD.lease_expires_at_utc AND
                          NEW.lease_expires_at_utc <= at_utc + interval '10 minutes')
                         OR (OLD.lease_expires_at_utc <= at_utc AND
                          NEW.lease_token IS DISTINCT FROM OLD.lease_token AND
                          NEW.lease_epoch = OLD.lease_epoch + 1 AND
                          NEW.attempt_count = OLD.attempt_count + 1 AND
                          NEW.attempt_count <= 5 AND NEW.lease_expires_at_utc > at_utc AND
                          NEW.lease_expires_at_utc <= at_utc + interval '10 minutes'));
                ELSIF OLD.state = 'Leased' AND NEW.state = 'DeadLetter' AND
                    OLD.lease_expires_at_utc <= at_utc AND OLD.attempt_count >= 5 THEN
                    allowed := NEW.attempt_count = OLD.attempt_count AND
                        NEW.lease_epoch = OLD.lease_epoch AND
                        NEW.redrive_generation = OLD.redrive_generation AND
                        NEW.lease_token IS NULL AND NEW.lease_expires_at_utc IS NULL;
                ELSIF OLD.state = 'Leased' AND
                    NEW.state IN ('Processed','RetryWaiting','NeedsReconciliation','DeadLetter') THEN
                    allowed := OLD.lease_expires_at_utc > at_utc AND
                        NEW.attempt_count = OLD.attempt_count AND
                        NEW.lease_epoch = OLD.lease_epoch AND
                        NEW.redrive_generation = OLD.redrive_generation AND
                        NEW.lease_token IS NULL AND NEW.lease_expires_at_utc IS NULL;
                ELSIF OLD.state IN ('NeedsReconciliation','DeadLetter') AND
                    NEW.state = 'Pending' THEN
                    allowed := NEW.redrive_generation = OLD.redrive_generation + 1 AND
                        NEW.redrive_generation <= 3 AND NEW.attempt_count = 0 AND
                        NEW.lease_epoch = OLD.lease_epoch + 1 AND
                        NEW.completed_at_utc IS NULL AND NEW.resolution_kind IS NULL AND
                        NEW.last_error_code IS NULL;
            {(closure ? GuardTransition : "")}    END IF;
                IF OLD.state = 'Leased' AND NEW.state = 'Leased' AND
                   (NEW.available_at_utc IS DISTINCT FROM OLD.available_at_utc OR
                    NEW.last_error_code IS DISTINCT FROM OLD.last_error_code OR
                    NEW.completed_at_utc IS DISTINCT FROM OLD.completed_at_utc OR
                    NEW.resolution_kind IS DISTINCT FROM OLD.resolution_kind) THEN
                    RAISE EXCEPTION 'Lease renewal cannot mutate processing outcome'
                        USING ERRCODE='23514';
                END IF;
                IF NOT allowed THEN
                    RAISE EXCEPTION 'Invalid tracking work transition' USING ERRCODE='23514';
                END IF;
                RETURN NEW;
            END $fn$;

            CREATE OR REPLACE FUNCTION m9_log_work_transition() RETURNS trigger
                LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
            DECLARE kind text;
            BEGIN
                IF NEW.state='Pending' THEN
                    -- Manual redrives are attributed separately by the authenticated API.
                    RETURN NULL;
            {(closure ? LogException : "")}    ELSIF NEW.state='Leased' THEN
                    IF OLD.state='Leased' AND NEW.lease_epoch=OLD.lease_epoch THEN
                        RETURN NULL;
                    END IF;
                    kind := CASE WHEN OLD.state='Leased' THEN 'LeaseRecovered' ELSE 'Claimed' END;
                ELSIF NEW.state='Processed' THEN
                    kind := 'Processed';
                ELSIF NEW.state='NeedsReconciliation' THEN
                    kind := 'ReconciliationRequired';
                ELSIF NEW.state='RetryWaiting' THEN
                    kind := 'Retried';
                ELSIF NEW.state='DeadLetter' THEN
                    kind := CASE WHEN OLD.state='Leased' AND
                        OLD.lease_expires_at_utc<=clock_timestamp() AND OLD.attempt_count>=5
                        THEN 'LeaseBudgetExhausted' ELSE 'DeadLettered' END;
                ELSE
                    RETURN NULL;
                END IF;
                EXECUTE format(
                    'INSERT INTO %I.tracking_work_attempt_events
                       (id,receipt_id,organization_id,source_id,generation,attempt_count,
                        lease_epoch,event_kind,reason_code,occurred_at_utc)
                     VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())',
                    TG_TABLE_SCHEMA)
                USING NEW.receipt_id,NEW.organization_id,NEW.source_id,
                      NEW.redrive_generation,NEW.attempt_count,NEW.lease_epoch,
                      kind,NEW.last_error_code;
                RETURN NULL;
            END $fn$;

            CREATE OR REPLACE FUNCTION m9_assert_processing_effect() RETURNS trigger LANGUAGE plpgsql AS $fn$
            BEGIN
                IF NEW.redrive_generation > OLD.redrive_generation AND NOT EXISTS (
                    SELECT 1 FROM tracking_work_attempt_events a
                    WHERE a.receipt_id = NEW.receipt_id
                      AND a.organization_id = NEW.organization_id
                      AND a.source_id = NEW.source_id
                      AND a.generation = NEW.redrive_generation
                      AND a.event_kind = 'Redriven' AND a.actor_user_id IS NOT NULL
                ) THEN
                    RAISE EXCEPTION 'Manual redrive requires immutable attributed evidence'
                        USING ERRCODE='23514';
                END IF;
            {(closure ? EvidenceRequirement : "")}    IF NEW.state = 'Processed' AND NOT EXISTS (
                    SELECT 1 FROM tracking_processing_effects e
                    WHERE e.receipt_id = NEW.receipt_id
                      AND e.organization_id = NEW.organization_id
                      AND e.source_id = NEW.source_id
                ) THEN
                    RAISE EXCEPTION 'Processed work requires immutable resolution effect'
                        USING ERRCODE='23514';
                END IF;
                RETURN NULL;
            END $fn$;
            """;

    private static string EvidenceConstraints(string kinds, string attributed) => $"""
            ALTER TABLE tracking_work_attempt_events DROP CONSTRAINT "CK_m9_attempt_kind";
            ALTER TABLE tracking_work_attempt_events ADD CONSTRAINT "CK_m9_attempt_kind"
                CHECK (event_kind IN ('Claimed','LeaseRecovered','Retried','ReconciliationRequired',
                     'DeadLettered','Processed','Redriven','LeaseBudgetExhausted'{kinds}));
            ALTER TABLE tracking_work_attempt_events DROP CONSTRAINT "CK_m9_attempt_reason";
            ALTER TABLE tracking_work_attempt_events ADD CONSTRAINT "CK_m9_attempt_reason" CHECK
                ((reason_code IS NULL OR length(reason_code) BETWEEN 1 AND 40)
                 AND ((event_kind IN ({attributed}) AND actor_user_id IS NOT NULL
                       AND redrive_reason IS NOT NULL
                       AND length(btrim(redrive_reason)) BETWEEN 8 AND 240)
                   OR (event_kind NOT IN ({attributed}) AND actor_user_id IS NULL
                       AND redrive_reason IS NULL)));
            """;

    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql(EvidenceConstraints(",'ReconciliationClosed'", "'Redriven','ReconciliationClosed'"));
        migrationBuilder.Sql("""
            CREATE UNIQUE INDEX "UQ_m9_closure_generation"
                ON tracking_work_attempt_events(receipt_id,generation)
                WHERE event_kind='ReconciliationClosed';
            """);
        migrationBuilder.Sql(Functions(closure: true));
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $guard$
            BEGIN
                IF EXISTS (SELECT 1 FROM tracking_work_attempt_events
                           WHERE event_kind='ReconciliationClosed') THEN
                    RAISE EXCEPTION 'Reconciliation closure evidence prevents downgrade'
                        USING ERRCODE='23514';
                END IF;
            END $guard$;
            """);
        migrationBuilder.Sql(Functions(closure: false));
        migrationBuilder.Sql("DROP INDEX \"UQ_m9_closure_generation\";");
        migrationBuilder.Sql(EvidenceConstraints("", "'Redriven'"));
    }
}
