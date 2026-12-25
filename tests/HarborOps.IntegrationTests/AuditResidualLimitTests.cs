using System.Net;
using HarborOps.Api.Audit;
using HarborOps.Api.Authentication;
using HarborOps.Api.Organizations;
using HarborOps.Infrastructure.Audit;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Organizations;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

/// <summary>
/// Source-locked witnesses for the G16 continuing limits: the behaviour of the audit cursor around late
/// commits, the runtime role boundary, and the S07, S08 and S28 checks whose original supplement files
/// carry no source revision.
/// </summary>
public sealed class AuditResidualLimitTests
{
    private const string Password = "Synthetic-audit-residual-passphrase-123";

    private static HarborOpsDbContext Context(string connection) => new(
        new DbContextOptionsBuilder<HarborOpsDbContext>().UseNpgsql(connection).Options);

    private static async Task<T> Scalar<T>(string sql, params (string, object)[] values)
    {
        await using var direct = new NpgsqlConnection(TestDatabase.ConnectionString());
        await direct.OpenAsync();
        await using var command = new NpgsqlCommand(sql, direct);
        foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value);
        return (T)(await command.ExecuteScalarAsync())!;
    }

    private static Task<long> OrganizationVersion(Guid organization) =>
        Scalar<long>("SELECT version FROM organizations WHERE id=@org", ("org", organization));

    private static Task<long> OrganizationUpdates(Guid organization) => Scalar<long>("""
        SELECT count(*) FROM audit_entries WHERE organization_id=@org AND event_type='organizations.update'
        """, ("org", organization));

    // G16-S26 limit. Rows are ordered by statement time, so a row that commits after a reader has passed
    // its position is absent from the rest of that walk. The row is stored and every new walk returns it.
    [Fact]
    public async Task RowCommittedBehindTheCursorIsMissingOnlyFromTheWalkInProgress()
    {
        var connection = TestDatabase.ConnectionString();
        await using var db = Context(connection);
        await db.Database.MigrateAsync();
        var identities = new IdentityStore(db, new PasswordHasher(), TimeProvider.System);
        var organizations = new OrganizationStore(db, TimeProvider.System);
        var nonce = Guid.NewGuid().ToString("N");
        var adminEmail = "residual-admin-" + nonce + "@example.test";
        var auditorEmail = "residual-auditor-" + nonce + "@example.test";
        await identities.ProvisionAsync(adminEmail, "Residual Administrator", Password, CancellationToken.None);
        await identities.ProvisionAsync(auditorEmail, "Residual Auditor", Password, CancellationToken.None);
        var org = (await organizations.BootstrapAsync("residual-" + nonce[..12], "Residual", adminEmail,
            CancellationToken.None)).Id;
        var administrator = (await identities.LoginAsync(adminEmail, Password, "residual", CancellationToken.None))!;
        var auditor = (await identities.LoginAsync(auditorEmail, Password, "residual", CancellationToken.None))!;
        Assert.NotNull((await organizations.SelectAsync(administrator.UserId, administrator.SessionId, org,
            CancellationToken.None)).Value);
        Assert.NotNull((await organizations.PutMemberAsync(administrator.UserId, administrator.SessionId, org,
            auditor.UserId, "Auditor", "Active", null, "residual", CancellationToken.None)).Value);
        Assert.NotNull((await organizations.SelectAsync(auditor.UserId, auditor.SessionId, org,
            CancellationToken.None)).Value);
        var reader = new AuditReader(db, TimeProvider.System);
        Task<AuditPage> Read(int limit, string? cursor) => reader.ListAsync(org, auditor.UserId,
            auditor.SessionId, 1, limit, CancellationToken.None, cursor);
        async Task Rename(int number) => await Scalar<object>("""
            UPDATE organizations SET display_name=@name, version=version+1, updated_at_utc=clock_timestamp()
            WHERE id=@org RETURNING version
            """, ("org", org), ("name", "Residual " + number));

        await Rename(1);
        await using var late = new NpgsqlConnection(connection);
        await late.OpenAsync();
        await using var open = await late.BeginTransactionAsync();
        await using (var change = new NpgsqlCommand("""
            UPDATE organization_memberships SET updated_at_utc=clock_timestamp()
            WHERE organization_id=@org AND user_id=@user
            """, late, open))
        {
            change.Parameters.AddWithValue("org", org);
            change.Parameters.AddWithValue("user", administrator.UserId);
            Assert.Equal(1, await change.ExecuteNonQueryAsync());
        }
        await Rename(2);
        await Rename(3);

        // Three rows: both later changes and one change made before the open transaction.
        var first = await Read(3, null);
        Assert.Equal(3, first.Entries.Count);
        Assert.NotNull(first.NextCursor);
        Assert.All(first.Entries, x => Assert.Equal("organizations.update", x.EventType));
        await open.CommitAsync();

        var walked = first.Entries.ToList();
        for (var cursor = first.NextCursor; cursor is not null;)
        {
            var page = await Read(3, cursor);
            walked.AddRange(page.Entries);
            cursor = page.NextCursor;
        }
        Assert.DoesNotContain(walked, x => x.EventType == "membership.updated");
        Assert.Equal(walked.Count, walked.Select(x => x.Id).Distinct().Count());

        var fresh = await Read(100, null);
        Assert.Null(fresh.NextCursor);
        var recovered = Assert.Single(fresh.Entries, x => x.EventType == "membership.updated");
        Assert.True(recovered.OccurredAtUtc > first.Entries[^1].OccurredAtUtc);
        Assert.Equal(walked.Count + 1, fresh.Entries.Count);
        Assert.Equal((long)fresh.Entries.Count, await Scalar<long>(
            "SELECT count(*) FROM audit_entries WHERE organization_id=@org", ("org", org)));
    }

    // Privileged boundary: provisioning refuses a runtime login that could act as a table owner.
    [Fact]
    public async Task ProvisioningRefusesARuntimeRoleWithInheritedOrOwnedPrivileges()
    {
        await using var db = Context(TestDatabase.ConnectionString());
        await db.Database.MigrateAsync();
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AuditRoles:ApiPassword"] = "api-" + Guid.NewGuid().ToString("N"),
            ["AuditRoles:WorkerPassword"] = "worker-" + Guid.NewGuid().ToString("N")
        }).Build();
        Task Provision() => AuditRoleProvisioner.ProvisionAsync(db, configuration, CancellationToken.None);
        Task Run(string sql) => db.Database.ExecuteSqlRawAsync(sql);
        await Provision();

        var group = "g16_residual_" + Guid.NewGuid().ToString("N")[..12];
        await Run($"CREATE ROLE {group} NOLOGIN");
        try
        {
            foreach (var role in new[] { "harborops_api", "harborops_worker" })
            {
                await Run($"GRANT {group} TO {role}");
                Assert.Contains(role, (await Assert.ThrowsAsync<InvalidOperationException>(Provision)).Message);
                await Run($"REVOKE {group} FROM {role}");
                await Run($"CREATE TABLE public.{group} (id int); ALTER TABLE public.{group} OWNER TO {role}");
                Assert.Contains(role, (await Assert.ThrowsAsync<InvalidOperationException>(Provision)).Message);
                await Run($"DROP TABLE public.{group}");
            }
            // Row level security must also hold for a role that was altered by hand.
            await Run("ALTER ROLE harborops_api BYPASSRLS");
            await Provision();
            Assert.False(await Scalar<bool>("SELECT rolbypassrls FROM pg_roles WHERE rolname='harborops_api'"));
        }
        finally
        {
            await Run($"DROP TABLE IF EXISTS public.{group}");
            await Run($"DROP ROLE {group}");
            await Provision();
        }
    }

    [Fact]
    public async Task RejectedOrganizationChangesCreateNoAuditRow()
    {
        using var factory = new ReferenceDataHttpTests.ApiFactory(TestDatabase.ConnectionString());
        var fixture = await ReferenceDataHttpTests.Setup(factory);
        using var admin = fixture.Admin;
        using var manager = fixture.Manager;
        using var analyst = fixture.Analyst;
        var route = "/api/v1/organizations/" + fixture.A;
        var version = await OrganizationVersion(fixture.A);
        var before = await Scalar<long>("SELECT count(*) FROM audit_entries");
        foreach (var (client, path, name, expectedVersion, status) in new[]
        {
            (admin, route, "Stale", version + 5, HttpStatusCode.Conflict),
            (admin, route, "", version, HttpStatusCode.BadRequest),
            (analyst, route, "Forbidden", version, HttpStatusCode.Forbidden),
            (admin, "/api/v1/organizations/not-a-guid", "Malformed", version, HttpStatusCode.BadRequest)
        })
        {
            using var response = await ReferenceDataHttpTests.Send(client, HttpMethod.Patch, path,
                new { displayName = name, expectedVersion });
            Assert.Equal(status, response.StatusCode);
        }
        Assert.Equal(before, await Scalar<long>("SELECT count(*) FROM audit_entries"));
        Assert.Equal(version, await OrganizationVersion(fixture.A));

        using var accepted = await ReferenceDataHttpTests.Send(admin, HttpMethod.Patch, route,
            new { displayName = "Accepted", expectedVersion = version });
        Assert.Equal(HttpStatusCode.OK, accepted.StatusCode);
        // An accepted change writes two rows: the organization change and its account history event.
        Assert.Equal(before + 2, await Scalar<long>("SELECT count(*) FROM audit_entries"));
        Assert.Equal(1L, await OrganizationUpdates(fixture.A));
    }

    [Fact]
    public async Task ParallelSameVersionChangesAndInterruptedCommitsKeepOneAuditRowPerCommittedVersion()
    {
        var connection = TestDatabase.ConnectionString();
        using var factory = new ReferenceDataHttpTests.ApiFactory(connection);
        var fixture = await ReferenceDataHttpTests.Setup(factory);
        using var admin = fixture.Admin;
        using var manager = fixture.Manager;
        using var analyst = fixture.Analyst;
        var actor = await Scalar<Guid>("SELECT id FROM users WHERE normalized_email=@email",
            ("email", IdentityStore.NormalizeEmail(fixture.AdminEmail)));
        var session = await Scalar<Guid>("""
            SELECT id FROM auth_sessions WHERE user_id=@user AND revoked_at_utc IS NULL
                AND selected_organization_id=@org ORDER BY issued_at_utc DESC LIMIT 1
            """, ("user", actor), ("org", fixture.A));
        async Task<bool> Update(string target, long version, string name)
        {
            await using var db = Context(target);
            return (await new OrganizationStore(db, TimeProvider.System).UpdateProfileAsync(actor, session,
                fixture.A, name, version, "residual-s08", CancellationToken.None)).Value is not null;
        }
        var versionBefore = await OrganizationVersion(fixture.A);
        var auditBefore = await OrganizationUpdates(fixture.A);

        for (var round = 0; round < 10; round++)
        {
            var version = await OrganizationVersion(fixture.A);
            var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(i =>
                Task.Run(() => Update(connection, version, $"R{round}W{i}"))));
            Assert.Equal(1, results.Count(x => x));
        }
        Assert.Equal(versionBefore + 10, await OrganizationVersion(fixture.A));
        Assert.Equal(auditBefore + 10, await OrganizationUpdates(fixture.A));

        foreach (var (cut, committed) in new[]
        {
            (TrackingCommitSocketProxy.CutPoint.BeforeCommitForward, 0),
            (TrackingCommitSocketProxy.CutPoint.AfterCommitServerReady, 1)
        })
        {
            var version = await OrganizationVersion(fixture.A);
            var audited = await OrganizationUpdates(fixture.A);
            await using var proxy = new TrackingCommitSocketProxy(connection, cut, "UPDATE organizations");
            await Assert.ThrowsAnyAsync<Exception>(() =>
                Update(proxy.ProxiedConnectionString(connection), version, "Cut " + cut));
            Assert.True(proxy.Triggered, "A real COMMIT wire exchange must have been interrupted");
            Assert.Equal(version + committed, await OrganizationVersion(fixture.A));
            Assert.Equal(audited + committed, await OrganizationUpdates(fixture.A));
        }
    }

    [Fact]
    public async Task OperatorCommandsAreAuditedAsOperatorCliWithoutAHumanIdentity()
    {
        await using (var db = Context(TestDatabase.ConnectionString())) await db.Database.MigrateAsync();
        using var factory = new ReferenceDataHttpTests.ApiFactory(TestDatabase.ConnectionString());
        var nonce = Guid.NewGuid().ToString("N");
        var email = "residual-cli-" + nonce + "@example.test";
        var slug = "residual-cli-" + nonce[..12];
        var input = Console.In;
        Environment.SetEnvironmentVariable("HARBOROPS_ALLOW_ACCOUNT_CLI", "true");
        Environment.SetEnvironmentVariable("HARBOROPS_ALLOW_ORGANIZATION_CLI", "true");
        try
        {
            Console.SetIn(new StringReader(Password + "\n"));
            await AccountCli.RunAsync(["--account-cli", "provision", email, "Residual Operator Account"], factory.Services);
            await OrganizationCli.RunAsync(["--organization-cli", "bootstrap", slug, "Residual CLI", email], factory.Services);
        }
        finally
        {
            Console.SetIn(input);
            Environment.SetEnvironmentVariable("HARBOROPS_ALLOW_ACCOUNT_CLI", null);
            Environment.SetEnvironmentVariable("HARBOROPS_ALLOW_ORGANIZATION_CLI", null);
        }
        var user = await Scalar<Guid>("SELECT id FROM users WHERE normalized_email=@email",
            ("email", IdentityStore.NormalizeEmail(email)));
        var org = await Scalar<Guid>("SELECT id FROM organizations WHERE slug=@slug", ("slug", slug));
        Assert.Equal("organization_memberships.insert,organizations.insert,user_credentials.insert,users.insert",
            await Scalar<string>("""
                SELECT string_agg(DISTINCT event_type, ',' ORDER BY event_type) FROM audit_entries
                WHERE actor_kind='OperatorCli' AND (organization_id=@org OR resource_id=@user)
                """, ("org", org), ("user", user)));
        Assert.Equal(0L, await Scalar<long>("""
            SELECT count(*) FROM audit_entries WHERE (organization_id=@org OR resource_id=@user)
                AND (actor_kind<>'OperatorCli' OR actor_user_id IS NOT NULL OR actor_session_id IS NOT NULL)
            """, ("org", org), ("user", user)));
    }
}
