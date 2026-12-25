using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HarborOps.Infrastructure.Persistence.Migrations;

// The worker claims the oldest due item of one organization while it holds that organization's lock.
// No earlier index matches that order across the three claimable states, so every claim read and sorted
// the whole backlog, up to 10,000 rows. This partial index returns the oldest claimable item first.
[DbContext(typeof(HarborOpsDbContext))]
[Migration("20261225130000_M21TrackingClaimOrder")]
public sealed class M21TrackingClaimOrder : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        CREATE INDEX ix_m21_work_claim_order ON tracking_inbox_work_items
            (organization_id,created_at_utc,receipt_id)
            WHERE state IN ('Pending','RetryWaiting','Leased');
        """);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("DROP INDEX ix_m21_work_claim_order;");
}
