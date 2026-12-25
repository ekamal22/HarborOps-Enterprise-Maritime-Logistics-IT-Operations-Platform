using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HarborOps.Infrastructure.Persistence.Migrations;

// Additive: existing ports keep unknown (NULL) coordinates. Nothing is backfilled or derived.
// The audit capture function also learns to name a changed latitude or longitude (names only,
// never values). Its stored definition is edited in place so that every other rule, the security
// settings and the grants stay exactly as accepted; an unexpected definition stops the migration.
[DbContext(typeof(HarborOpsDbContext))]
[Migration("20261224120000_M14PortCoordinates")]
public sealed class M14PortCoordinates : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            ALTER TABLE ports
                ADD COLUMN latitude numeric(8,6) NULL,
                ADD COLUMN longitude numeric(9,6) NULL,
                ADD CONSTRAINT "CK_ports_coordinates" CHECK (
                    (latitude IS NULL AND longitude IS NULL) OR
                    (latitude IS NOT NULL AND longitude IS NOT NULL
                     AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180));
            """);
        migrationBuilder.Sql(ReplacePortFields(PortFields, PortFieldsWithCoordinates));
    }

    private const string PortFields = "WHEN ''ports'' THEN ARRAY[''name'',''code'',''status'']";
    private const string PortFieldsWithCoordinates =
        "WHEN ''ports'' THEN ARRAY[''name'',''code'',''status'',''latitude'',''longitude'']";

    // Both arguments are SQL string literal bodies (quotes already doubled).
    private static string ReplacePortFields(string from, string to) => $"""
        DO $m14_audit$
        DECLARE definition text := pg_get_functiondef('m16_audit_capture()'::regprocedure);
        BEGIN
            IF strpos(definition, '{from}') = 0 THEN
                RAISE EXCEPTION 'M14 found an unexpected audit capture definition';
            END IF;
            EXECUTE replace(definition, '{from}', '{to}');
        END $m14_audit$;
        """;

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // The lock is taken before the check, so that a write cannot slip in between the check and the drop.
        migrationBuilder.Sql("""
            LOCK TABLE ports IN ACCESS EXCLUSIVE MODE;
            DO $m14_guard$ BEGIN
                IF EXISTS (SELECT 1 FROM ports WHERE latitude IS NOT NULL) THEN
                    RAISE EXCEPTION 'M14 downgrade would discard recorded port coordinates';
                END IF;
            END $m14_guard$;
            ALTER TABLE ports
                DROP CONSTRAINT "CK_ports_coordinates",
                DROP COLUMN longitude,
                DROP COLUMN latitude;
            """);
        migrationBuilder.Sql(ReplacePortFields(PortFieldsWithCoordinates, PortFields));
    }
}
