using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HarborOps.Infrastructure.Persistence.Migrations;

// Additive: existing ports keep unknown (NULL) coordinates. Nothing is backfilled or derived.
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
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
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
    }
}
