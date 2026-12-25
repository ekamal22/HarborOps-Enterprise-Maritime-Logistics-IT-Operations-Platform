using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HarborOps.Infrastructure.Persistence.Migrations;

// A report inserts up to 250,000 member rows in one statement, all for one report
// and one organization. Two row-by-row foreign keys (report and shipment) took about
// 7.2 of the 10.3 seconds of a 40,000 shipment build, enough for one organization to
// push another past the shared 25 second budget. The same rules are now enforced once
// per statement, over the whole inserted set, with the same SQLSTATE (23503) and the
// same constraint names. The exception foreign key covers few rows and is unchanged.
//
// What each dropped foreign key guaranteed, and what guarantees it now:
//   member insert or update names an existing report of the same organization
//       m13_members_checked_* (takes the same KEY SHARE lock on the report)
//   member insert or update names an existing shipment of the same organization
//       m13_members_checked_* (takes the same KEY SHARE lock on each shipment)
//   deleting a report deletes its members
//       m13_report_members_deleted
//   a report key cannot change, and reports cannot be truncated, under its members
//       m13_report_key_immutable, m13_report_truncate_checked
//   a referenced shipment cannot be deleted or re-keyed
//       shipments_validate (M5) forbids both for every shipment; should it be
//       disabled, m13_shipment_deleted and m13_shipment_rekeyed still refuse
// INSERT, COPY, MERGE and UPDATE all fire the member checks, for every role. Two limits
// remain: DISABLE TRIGGER USER by the table's administrator turns these checks off, but
// not a foreign key, and a restore loads rows before it creates triggers, so it does not
// check members again as adding a foreign key would.
[DbContext(typeof(HarborOpsDbContext))]
[Migration("20261225140000_M13MemberSetIntegrity")]
public sealed class M13MemberSetIntegrity : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            CREATE FUNCTION m13_check_member_set() RETURNS trigger LANGUAGE plpgsql
                SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $check$
            DECLARE reports_named bigint; reports_locked bigint;
                shipments_named bigint; shipments_locked bigint;
            BEGIN
                -- Lock every named parent as a foreign key check would (KEY SHARE, held
                -- until this transaction ends), once per parent instead of once per
                -- member. A parent that is missing, or whose concurrent deletion
                -- committed first, yields no row, so the two totals differ. A deletion
                -- that comes later waits, and then meets the guards below.
                SELECT count(*) INTO reports_named FROM
                    (SELECT DISTINCT report_id,organization_id FROM new_members) n;
                PERFORM 1 FROM operational_kpi_reports r
                    WHERE (r.id,r.organization_id) IN
                        (SELECT n.report_id,n.organization_id FROM new_members n)
                    FOR KEY SHARE OF r;
                GET DIAGNOSTICS reports_locked=ROW_COUNT;
                IF reports_locked<>reports_named THEN
                    RAISE EXCEPTION 'Report member set violates fk_m13_member_report'
                        USING ERRCODE='23503', CONSTRAINT='fk_m13_member_report',
                            TABLE='operational_kpi_members';
                END IF;
                SELECT count(*) INTO shipments_named FROM
                    (SELECT DISTINCT organization_id,shipment_id FROM new_members) n;
                PERFORM 1 FROM shipments s
                    WHERE (s.organization_id,s.id) IN
                        (SELECT n.organization_id,n.shipment_id FROM new_members n)
                    FOR KEY SHARE OF s;
                GET DIAGNOSTICS shipments_locked=ROW_COUNT;
                IF shipments_locked<>shipments_named THEN
                    RAISE EXCEPTION 'Report member set violates fk_m13_member_shipment'
                        USING ERRCODE='23503', CONSTRAINT='fk_m13_member_shipment',
                            TABLE='operational_kpi_members';
                END IF;
                RETURN NULL;
            END $check$;

            CREATE FUNCTION m13_delete_report_members() RETURNS trigger LANGUAGE plpgsql
                SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $cascade$
            DECLARE gone record;
            BEGIN
                -- With an older transaction snapshot, members committed after it would
                -- be invisible here and left behind. Refuse instead of orphaning them.
                IF current_setting('transaction_isolation')<>'read committed' THEN
                    RAISE EXCEPTION 'Report deletion requires READ COMMITTED'
                        USING ERRCODE='25001';
                END IF;
                FOR gone IN SELECT id,organization_id FROM old_reports LOOP
                    DELETE FROM operational_kpi_members m
                        WHERE m.report_id=gone.id
                          AND m.organization_id=gone.organization_id;
                END LOOP;
                RETURN NULL;
            END $cascade$;

            CREATE FUNCTION m13_guard_report_key() RETURNS trigger LANGUAGE plpgsql
                SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $key$
            BEGIN
                IF TG_OP='TRUNCATE' THEN
                    -- Runs after the statement, so truncating both tables together works.
                    IF NOT EXISTS (SELECT 1 FROM operational_kpi_members) THEN
                        RETURN NULL;
                    END IF;
                END IF;
                RAISE EXCEPTION 'Report key change violates fk_m13_member_report'
                    USING ERRCODE='23503', CONSTRAINT='fk_m13_member_report',
                        TABLE='operational_kpi_members';
            END $key$;

            CREATE FUNCTION m13_guard_shipment_key() RETURNS trigger LANGUAGE plpgsql
                SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $shipment$
            BEGIN
                IF current_setting('transaction_isolation')<>'read committed' THEN
                    RAISE EXCEPTION 'Shipment key changes require READ COMMITTED'
                        USING ERRCODE='25001';
                END IF;
                IF EXISTS (SELECT 1 FROM operational_kpi_members m
                    WHERE m.organization_id=OLD.organization_id
                      AND m.shipment_id=OLD.id) THEN
                    RAISE EXCEPTION 'Shipment key change violates fk_m13_member_shipment'
                        USING ERRCODE='23503', CONSTRAINT='fk_m13_member_shipment',
                            TABLE='operational_kpi_members';
                END IF;
                RETURN NULL;
            END $shipment$;

            -- Expired snapshots of all organizations, as two totals and nothing else:
            -- no identifier, organization or content leaves this function.
            CREATE FUNCTION m13_expired_backlog(OUT expired bigint, OUT oldest_seconds bigint)
                LANGUAGE plpgsql SECURITY DEFINER
                SET search_path=pg_catalog,public,pg_temp AS $backlog$
            BEGIN
                IF session_user<>'harborops_api' THEN
                    RAISE EXCEPTION 'Reporting backlog authority denied'
                        USING ERRCODE='42501';
                END IF;
                SELECT count(*),coalesce(floor(extract(epoch FROM
                        clock_timestamp()-min(r.expires_at_utc))),0)::bigint
                    INTO expired,oldest_seconds
                    FROM operational_kpi_reports r
                    WHERE r.expires_at_utc<=clock_timestamp();
            END $backlog$;

            REVOKE ALL ON FUNCTION m13_check_member_set(),m13_delete_report_members(),
                m13_guard_report_key(),m13_guard_shipment_key(),m13_expired_backlog()
                FROM PUBLIC;

            DO $schema$
            DECLARE s text:=current_schema(); f text;
            BEGIN
                FOREACH f IN ARRAY ARRAY['m13_check_member_set','m13_delete_report_members',
                    'm13_guard_report_key','m13_guard_shipment_key','m13_expired_backlog'] LOOP
                    EXECUTE format('ALTER FUNCTION %1$I.%2$I()
                        SET search_path TO pg_catalog,%1$I,public,pg_temp',s,f);
                END LOOP;
            END $schema$;

            CREATE TRIGGER m13_members_checked_insert AFTER INSERT
                ON operational_kpi_members REFERENCING NEW TABLE AS new_members
                FOR EACH STATEMENT EXECUTE FUNCTION m13_check_member_set();
            CREATE TRIGGER m13_members_checked_update AFTER UPDATE
                ON operational_kpi_members REFERENCING NEW TABLE AS new_members
                FOR EACH STATEMENT EXECUTE FUNCTION m13_check_member_set();
            CREATE TRIGGER m13_report_members_deleted AFTER DELETE
                ON operational_kpi_reports REFERENCING OLD TABLE AS old_reports
                FOR EACH STATEMENT EXECUTE FUNCTION m13_delete_report_members();
            CREATE TRIGGER m13_report_key_immutable BEFORE UPDATE
                ON operational_kpi_reports FOR EACH ROW
                WHEN ((OLD.id,OLD.organization_id) IS DISTINCT FROM (NEW.id,NEW.organization_id))
                EXECUTE FUNCTION m13_guard_report_key();
            CREATE TRIGGER m13_report_truncate_checked AFTER TRUNCATE
                ON operational_kpi_reports
                FOR EACH STATEMENT EXECUTE FUNCTION m13_guard_report_key();
            CREATE TRIGGER m13_shipment_deleted AFTER DELETE
                ON shipments FOR EACH ROW EXECUTE FUNCTION m13_guard_shipment_key();
            CREATE TRIGGER m13_shipment_rekeyed AFTER UPDATE
                ON shipments FOR EACH ROW
                WHEN ((OLD.id,OLD.organization_id) IS DISTINCT FROM (NEW.id,NEW.organization_id))
                EXECUTE FUNCTION m13_guard_shipment_key();

            ALTER TABLE operational_kpi_members
                DROP CONSTRAINT fk_m13_member_report,
                DROP CONSTRAINT fk_m13_member_shipment;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Adding the constraints validates every stored member again.
        migrationBuilder.Sql("""
            ALTER TABLE operational_kpi_members
                ADD CONSTRAINT fk_m13_member_report FOREIGN KEY (report_id,organization_id)
                    REFERENCES operational_kpi_reports(id,organization_id) ON DELETE CASCADE,
                ADD CONSTRAINT fk_m13_member_shipment FOREIGN KEY (organization_id,shipment_id)
                    REFERENCES shipments(organization_id,id) ON DELETE RESTRICT;
            DROP TRIGGER m13_shipment_rekeyed ON shipments;
            DROP TRIGGER m13_shipment_deleted ON shipments;
            DROP TRIGGER m13_report_truncate_checked ON operational_kpi_reports;
            DROP TRIGGER m13_report_key_immutable ON operational_kpi_reports;
            DROP TRIGGER m13_report_members_deleted ON operational_kpi_reports;
            DROP TRIGGER m13_members_checked_update ON operational_kpi_members;
            DROP TRIGGER m13_members_checked_insert ON operational_kpi_members;
            DROP FUNCTION m13_expired_backlog();
            DROP FUNCTION m13_guard_shipment_key();
            DROP FUNCTION m13_guard_report_key();
            DROP FUNCTION m13_delete_report_members();
            DROP FUNCTION m13_check_member_set();
            """);
    }
}
