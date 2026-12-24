using System.Net;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Organizations;
using HarborOps.Infrastructure.Persistence;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;
using Refs = HarborOps.IntegrationTests.ReferenceDataHttpTests;

namespace HarborOps.IntegrationTests;

// Regression tests for the M20 security review findings F01, F02 and F05.
public sealed class M20SecurityFindingTests
{
    private static HttpClient Client(WebApplicationFactory<Program> factory) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });

    [Fact]
    public async Task DisableSelfPasswordGuessesAreLimitedAndRecorded()
    {
        using var factory = new Refs.ApiFactory(TestDatabase.ConnectionString());
        var f = await Refs.Setup(factory);
        using var admin = f.Admin;
        using var manager = f.Manager;
        using var analyst = f.Analyst;
        const string route = "/api/v1/auth/account/disable-self";

        for (var guess = 0; guess < 5; guess++)
        {
            using var wrong = await Refs.Send(analyst, HttpMethod.Post, route,
                new { password = "incorrect-password-" + guess });
            Assert.Equal(HttpStatusCode.Forbidden, wrong.StatusCode);
        }
        // Past the limit even the right password is refused, so a further guess learns nothing.
        using var limited = await Refs.Send(analyst, HttpMethod.Post, route,
            new { password = Refs.Password });
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<HarborOpsDbContext>();
        var user = await db.AuthUsers.AsNoTracking().SingleAsync(x => x.Email == f.AnalystEmail);
        Assert.Equal("Active", user.Status);
        var failures = await db.AuthEvents.AsNoTracking()
            .Where(x => x.UserId == user.Id && x.EventType == "disable_self_failed").ToListAsync();
        Assert.Equal(5, failures.Count);
        Assert.All(failures, x => Assert.NotNull(x.SessionId));

        await using var connection = new NpgsqlConnection(TestDatabase.ConnectionString());
        await connection.OpenAsync();
        await using var audit = new NpgsqlCommand("""
            SELECT count(*) FROM audit_entries
            WHERE event_type='auth.disable_self_failed' AND outcome='Failed' AND actor_user_id=@user
            """, connection);
        audit.Parameters.AddWithValue("user", user.Id);
        Assert.Equal(5L, await audit.ExecuteScalarAsync());

        // The limit is per user and leaves session revocation available.
        using var other = await Refs.Send(manager, HttpMethod.Post, route,
            new { password = "incorrect-password" });
        Assert.Equal(HttpStatusCode.Forbidden, other.StatusCode);
        using var logout = await Refs.Send(analyst, HttpMethod.Post, "/api/v1/auth/logout-all", new { });
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
    }

    [Theory]
    [InlineData("logout")]
    [InlineData("logout-all")]
    public async Task EverySignedInRouteSharesOnePerUserLimitThatStillAllowsSignOut(string signOut)
    {
        using var setup = new Refs.ApiFactory(TestDatabase.ConnectionString());
        var f = await Refs.Setup(setup);
        using var admin = f.Admin;
        using var manager = f.Manager;
        using var analyst = f.Analyst;
        var seed = await AssignmentHttpTests.Seed(f);
        using var runtime = new Refs.ApiFactory(TestDatabase.ConnectionString(),
            settings: new Dictionary<string, string> { ["M18:EnableIncidents"] = "true" });
        using var client = Client(runtime);
        await Refs.Login(client, f.AnalystEmail);
        await Refs.Select(client, f.A); // the first counted request

        for (var request = 2; request <= 300; request++)
        {
            using var response = await client.GetAsync("/api/v1/me/organizations");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }
        var org = "/api/v1/organizations/" + f.A;
        var shipment = seed.Root + "/" + seed.Shipment;
        foreach (var path in new[]
        {
            "/api/v1/me/organizations", "/api/v1/auth/session", org, org + "/memberships",
            org + "/ports", org + "/voyages", seed.Root, shipment,
            shipment + "/status-changes", seed.Root + "/search", shipment + "/events",
            shipment + "/tracking-projection", org + "/incidents"
        })
        {
            using var response = await client.GetAsync(path);
            Assert.True(response.StatusCode == HttpStatusCode.TooManyRequests,
                path + " answered " + (int)response.StatusCode);
        }
        using (var write = await Refs.Send(client, HttpMethod.Post, seed.Root, new { }))
            Assert.Equal(HttpStatusCode.TooManyRequests, write.StatusCode);
        // Another user and the anonymous liveness probe are unaffected.
        using (var other = await manager.GetAsync("/api/v1/me/organizations"))
            Assert.Equal(HttpStatusCode.OK, other.StatusCode);
        using (var live = await client.GetAsync("/health/live"))
            Assert.Equal(HttpStatusCode.OK, live.StatusCode);
        using var revoked = await Refs.Send(client, HttpMethod.Post, "/api/v1/auth/" + signOut, new { });
        Assert.Equal(HttpStatusCode.NoContent, revoked.StatusCode);
    }

    [Fact]
    public async Task SearchAndTrackingReadsHaveATighterSharedLimit()
    {
        using var factory = new Refs.ApiFactory(TestDatabase.ConnectionString());
        var f = await Refs.Setup(factory);
        using var admin = f.Admin;
        using var manager = f.Manager;
        using var analyst = f.Analyst;
        var seed = await AssignmentHttpTests.Seed(f);
        var search = seed.Root + "/search";
        var shipment = seed.Root + "/" + seed.Shipment;

        for (var request = 0; request < 120; request++)
        {
            var path = (request % 3) switch
            {
                0 => search, 1 => shipment + "/events", _ => shipment + "/tracking-projection"
            };
            using var response = await analyst.GetAsync(path);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }
        foreach (var path in new[] { search, shipment + "/events", shipment + "/tracking-projection" })
        {
            using var response = await analyst.GetAsync(path);
            Assert.True(response.StatusCode == HttpStatusCode.TooManyRequests,
                path + " answered " + (int)response.StatusCode);
        }
        using var ordinary = await analyst.GetAsync(shipment);
        Assert.Equal(HttpStatusCode.OK, ordinary.StatusCode);
    }

    [Theory]
    [InlineData("events")]
    [InlineData("tracking-projection")]
    public async Task AccessRevokedDuringATrackingReadReleasesNothing(string route)
    {
        using var factory = new Refs.ApiFactory(TestDatabase.ConnectionString());
        var f = await Refs.Setup(factory);
        using var admin = f.Admin;
        using var manager = f.Manager;
        using var analyst = f.Analyst;
        var seed = await AssignmentHttpTests.Seed(f);

        await using var blocker = new NpgsqlConnection(TestDatabase.ConnectionString());
        await blocker.OpenAsync();
        await using var observer = new NpgsqlConnection(TestDatabase.ConnectionString());
        await observer.OpenAsync();
        await using var hold = await blocker.BeginTransactionAsync();
        // The data read touches this table; the authorization check before it does not.
        await using (var command = new NpgsqlCommand(
            "LOCK TABLE shipment_tracking_projections IN ACCESS EXCLUSIVE MODE", blocker, hold))
            await command.ExecuteNonQueryAsync();
        var pending = analyst.GetAsync(seed.Root + "/" + seed.Shipment + "/" + route);
        await using (var waiting = new NpgsqlCommand("""
            SELECT count(*) FROM pg_stat_activity
            WHERE datname=current_database() AND wait_event_type='Lock'
              AND query LIKE '%shipment_tracking_projections%' AND pid<>pg_backend_pid()
            """, observer))
        {
            var deadline = DateTimeOffset.UtcNow.AddSeconds(30);
            while ((long)(await waiting.ExecuteScalarAsync())! == 0)
            {
                Assert.False(pending.IsCompleted, "The read finished without reaching the lock");
                Assert.True(DateTimeOffset.UtcNow < deadline, "The read never reached the lock");
                await Task.Delay(20);
            }
        }
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<HarborOpsDbContext>();
            var ids = scope.ServiceProvider.GetRequiredService<IdentityStore>();
            var organizations = scope.ServiceProvider.GetRequiredService<OrganizationStore>();
            var actor = (await ids.LoginAsync(f.AdminEmail, Refs.Password, "m20", CancellationToken.None))!;
            Assert.NotNull((await organizations.SelectAsync(actor.UserId, actor.SessionId, f.A,
                CancellationToken.None)).Value);
            var target = await db.AuthUsers.AsNoTracking().SingleAsync(x => x.Email == f.AnalystEmail);
            var member = await db.OrganizationMemberships.AsNoTracking()
                .SingleAsync(x => x.OrganizationId == f.A && x.UserId == target.Id);
            Assert.Equal(OrganizationAccessError.None, await organizations.RemoveMemberAsync(
                actor.UserId, actor.SessionId, f.A, target.Id, member.Version, "m20",
                CancellationToken.None));
        }
        await hold.RollbackAsync();

        // Removal also clears the session's selected organization, so the answer is the
        // one any new request now receives, without tracking data.
        using var response = await pending;
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("organization_selection_required", body);
        Assert.DoesNotContain("eventCount", body);
    }
}
