using System.Text;
using HarborOps.Domain.Tracking;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Integrations;
using HarborOps.Infrastructure.Organizations;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

public sealed class M21TrackingClaimOrderTests
{
    private const string Index = "ix_m21_work_claim_order";

    // Claimable work of one organization, as TrackingWorkStore states it.
    private const string Due = """
        ((w.state IN ('Pending','RetryWaiting') AND w.available_at_utc <= clock_timestamp()) OR
         (w.state='Leased' AND w.lease_expires_at_utc <= clock_timestamp()))
        """;

    [Fact]
    public async Task ClaimsAndCandidatesStayCorrectAndReadTheClaimOrderIndex()
    {
        var connection = TestDatabase.ConnectionString();
        var schema = "g21_claim_" + Guid.NewGuid().ToString("N");
        var scoped = new NpgsqlConnectionStringBuilder(connection) { SearchPath = schema + ",public" }.ConnectionString;
        await using var administration = new NpgsqlConnection(connection);
        await administration.OpenAsync();
        await Exec(administration, $"CREATE SCHEMA \"{schema}\"");
        try
        {
            await using var db = new HarborOpsDbContext(new DbContextOptionsBuilder<HarborOpsDbContext>().UseNpgsql(scoped).Options);
            await db.Database.MigrateAsync();
            await using var sql = new NpgsqlConnection(scoped);
            await sql.OpenAsync();

            var a = await Tenant(db, "a", 6);
            var b = await Tenant(db, "b", 2);
            var idle = await Tenant(db, "idle", 0);
            var worker = new TrackingWorkStore(db, new TrackingWorkerSettings());

            var both = new[] { a.Organization, b.Organization }.OrderBy(x => x.ToString("N"), StringComparer.Ordinal).ToArray();
            var candidates = await worker.CandidateOrganizationsAsync(null, CancellationToken.None);
            Assert.Equal(both, candidates);
            Assert.DoesNotContain(idle.Organization, candidates);
            Assert.Equal([both[1]], await worker.CandidateOrganizationsAsync(both[0], CancellationToken.None));

            // A delayed retry at the head waits and does not block younger work.
            await Exec(sql, $"""
                SET session_replication_role=replica;
                UPDATE tracking_inbox_work_items SET state='RetryWaiting',attempt_count=1,available_at_utc=clock_timestamp()+interval '1 hour'
                    WHERE receipt_id='{a.Receipts[0]}';
                SET session_replication_role=origin;
                """);
            foreach (var expected in a.Receipts[1..4])
                Assert.Equal(expected, (await worker.ClaimOneAsync(a.Organization, CancellationToken.None))!.ReceiptId);

            // An expired lease is older than the remaining pending work, so it is claimed next.
            await Exec(sql, $"""
                SET session_replication_role=replica;
                UPDATE tracking_inbox_work_items SET lease_expires_at_utc=clock_timestamp()-interval '1 second'
                    WHERE receipt_id='{a.Receipts[2]}';
                SET session_replication_role=origin;
                """);
            foreach (var expected in new[] { a.Receipts[2], a.Receipts[4], a.Receipts[5] })
                Assert.Equal(expected, (await worker.ClaimOneAsync(a.Organization, CancellationToken.None))!.ReceiptId);
            Assert.Null(await worker.ClaimOneAsync(a.Organization, CancellationToken.None));
            Assert.Equal([b.Organization], await worker.CandidateOrganizationsAsync(null, CancellationToken.None));

            // The test table is tiny, so scans and sorts are discouraged. What must hold is that the
            // planner accepts the partial index for these predicates and needs no sort.
            await Exec(sql, "SET enable_seqscan=off; SET enable_bitmapscan=off; SET enable_sort=off");
            var claim = await Plan(sql, $"""
                SELECT receipt_id FROM tracking_inbox_work_items w WHERE organization_id='{a.Organization}' AND {Due}
                ORDER BY created_at_utc,receipt_id LIMIT 1 FOR UPDATE SKIP LOCKED
                """);
            Assert.Contains("Index Scan using " + Index, claim);
            Assert.DoesNotContain("Sort", claim);
            Assert.Contains(Index, await Plan(sql, $"""
                SELECT o.id FROM organizations o WHERE EXISTS
                    (SELECT 1 FROM tracking_inbox_work_items w WHERE w.organization_id=o.id AND {Due})
                """));

            Assert.True(await HasIndex(sql, schema));
            await db.Database.MigrateAsync("20261118190000_M18IncidentLifecycle");
            Assert.False(await HasIndex(sql, schema));
            await db.Database.MigrateAsync();
            Assert.True(await HasIndex(sql, schema));
        }
        finally { await Exec(administration, $"DROP SCHEMA \"{schema}\" CASCADE"); }
    }

    private static async Task<(Guid Organization, List<Guid> Receipts)> Tenant(HarborOpsDbContext db, string name, int events)
    {
        var nonce = Guid.NewGuid().ToString("N")[..10];
        var email = $"g21-{name}-{nonce}@example.test";
        await new IdentityStore(db, new PasswordHasher(), TimeProvider.System)
            .ProvisionAsync(email, "Synthetic Operator", "Synthetic-g21-claim-password-123", CancellationToken.None);
        var organization = await new OrganizationStore(db, TimeProvider.System)
            .BootstrapAsync($"g21-{name}-{nonce}", "G21 Tenant", email, CancellationToken.None);
        var source = await new IntegrationSourceStore(db, TimeProvider.System)
            .CreateAsync(organization.Id, "g21_claim", "Claim Source", CancellationToken.None);
        var inbox = new TrackingInboxStore(db, TimeProvider.System, new ConfigurationBuilder().Build(), new NoopTrackingReceiptCommitHook());
        var receipts = new List<Guid>();
        for (var i = 0; i < events; i++)
        {
            var raw = Encoding.UTF8.GetBytes($$"""
                {"sourceEventId":"g21-{{i}}","eventFamily":"Equipment","eventCode":"GTIN","classifier":"ACT",
                 "occurredAtUtc":"2026-11-03T10:00:00Z","equipmentReference":"SYN-BOX-ABCD","externalSchemaVersion":"2.2.0"}
                """);
            var value = TrackingEventPolicy.Parse(raw, TimeProvider.System.GetUtcNow()).Value!;
            var received = await inbox.ReceiveAsync(value.Bind(source.Id, organization.Id), source.Bearer, raw, "g21-claim", CancellationToken.None);
            Assert.Equal(TrackingReceiptOutcome.Received, received.Outcome);
            receipts.Add(received.ReceiptId);
            await Task.Delay(2); // distinct created_at values
        }
        return (organization.Id, receipts);
    }

    private static async Task Exec(NpgsqlConnection connection, string text)
    {
        await using var command = new NpgsqlCommand(text, connection);
        await command.ExecuteNonQueryAsync();
    }

    private static async Task<string> Plan(NpgsqlConnection connection, string text)
    {
        await using var command = new NpgsqlCommand("EXPLAIN " + text, connection);
        await using var reader = await command.ExecuteReaderAsync();
        var plan = new StringBuilder();
        while (await reader.ReadAsync()) plan.AppendLine(reader.GetString(0));
        return plan.ToString();
    }

    private static async Task<bool> HasIndex(NpgsqlConnection connection, string schema)
    {
        await using var command = new NpgsqlCommand($"SELECT to_regclass('\"{schema}\".{Index}') IS NOT NULL", connection);
        return (bool)(await command.ExecuteScalarAsync())!;
    }
}
