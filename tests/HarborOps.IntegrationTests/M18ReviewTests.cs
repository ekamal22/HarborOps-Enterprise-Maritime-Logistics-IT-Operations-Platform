using System.Net;
using HarborOps.Infrastructure.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

// Witnesses for defects found by the correctness review: separation of duties after resolution,
// replay of commands whose server-side inputs can change between attempts, caller time offsets and
// the bounded history view.
[Collection("M12ServerRoleIsolation")]
public sealed class M18ReviewTests
{
    private static async Task RestoreBaseline(M18World w)
    {
        await using var scope = w.Setup.Services.CreateAsyncScope();
        await BootstrapSeeder.SeedAsync(scope.ServiceProvider.GetRequiredService<HarborOpsDbContext>(), CancellationToken.None);
    }

    [Fact]
    public async Task SeverityIsFixedAfterResolutionSoTheResolverCannotRemoveTheSecondConfirmer()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, action) = await M18LifecycleTests.ToMonitoring(w, support, "SEV-1");
        v = await M18LifecycleTests.DispositionAction(w, support, id, v, action);
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        v = await w.Post(support, id, "/transitions", M18LifecycleTests.Move(v, "Resolved", "recovery_confirmed"));

        await w.Post(support, id, "/severity", new { expectedVersion = v, severity = "SEV-3", reasonCode = "downgrade" },
            HttpMethod.Patch, HttpStatusCode.Conflict);
        await w.Post(support, id, "/transitions", M18LifecycleTests.Move(v, "Closed", "self_close"),
            expected: HttpStatusCode.Conflict);
        Assert.Equal("SEV-1", await w.Scalar<string>("SELECT severity FROM it_incidents WHERE id=@i", ("i", id)));
        Assert.Equal(v, await w.Scalar<long>("SELECT version FROM it_incidents WHERE id=@i", ("i", id)));

        // the database repeats both rules for a statement that bypasses the application
        foreach (var statement in new[]
        {
            "UPDATE it_incidents SET severity='SEV-3',version=version+1 WHERE id=@i",
            "UPDATE it_incidents SET state='Closed',resolved_by=@other,closed_by=@self,closed_at_utc=now(),version=version+1 WHERE id=@i"
        })
        {
            await using var connection = new NpgsqlConnection(w.Roles.Admin);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(statement, connection);
            command.Parameters.AddWithValue("i", id);
            command.Parameters.AddWithValue("self", w.Users["support"].Id);
            command.Parameters.AddWithValue("other", w.Users["support2"].Id);
            var failure = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());
            Assert.Equal(PostgresErrorCodes.CheckViolation, failure.SqlState);
        }

        // reopening remains the audited route to a new severity
        v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = "impact_reassessed" });
        v = await w.Post(support, id, "/reopen", M18LifecycleTests.Move(v, "Investigating", "severity_review"));
        await w.Post(support, id, "/severity", new { expectedVersion = v, severity = "SEV-3", reasonCode = "downgrade" },
            HttpMethod.Patch);
    }

    [Fact]
    public async Task SnapshotRetryReplaysAfterTheServerSampleHasChanged()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v) = await w.CreateIncident(support);
        using (await support.GetAsync("/health/ready")) { }
        var operation = Guid.NewGuid();
        var first = await w.Post(support, id, "/m17-snapshot", new { expectedVersion = v }, operation: operation);
        // the sample has one-second resolution, so a later probe is a different observation
        await Task.Delay(TimeSpan.FromMilliseconds(1500));
        using (await support.GetAsync("/health/ready")) { }
        var second = await w.Post(support, id, "/m17-snapshot", new { expectedVersion = v }, operation: operation);
        Assert.Equal(first, second);
        Assert.Equal(1L, await w.Scalar<long>("SELECT count(*) FROM it_incident_evidence WHERE incident_id=@i", ("i", id)));
    }

    [Fact]
    public async Task CommittedRecoveryReplaysWhileTheServiceIsDegradedAndNewClaimsAreStillRefused()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, _) = await M18LifecycleTests.ToMonitoring(w, support);
        var operation = Guid.NewGuid();
        var body = new { expectedVersion = v, rootCauseCode = "pool_exhaustion" };
        var recorded = await w.Post(support, id, "/recovery", body, operation: operation);
        await w.Exec("DELETE FROM bootstrap_records");
        try
        {
            Assert.Equal(recorded, await w.Post(support, id, "/recovery", body, operation: operation));
            await w.Post(support, id, "/recovery", new { expectedVersion = recorded, rootCauseCode = "pool_exhaustion" },
                expected: HttpStatusCode.Conflict);
            // the same key with a different claim is not a replay
            await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "other_cause" },
                expected: HttpStatusCode.Conflict, operation: operation);
        }
        finally { await RestoreBaseline(w); }
        Assert.Equal(2L, await w.Scalar<long>("SELECT count(*) FROM it_incident_evidence WHERE incident_id=@i AND kind='RecoveryProbe'", ("i", id)));
    }

    [Fact]
    public async Task CallerTimeOffsetsAreStoredAsTheSameUtcInstant()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var admin = await w.Client("admin");
        var detected = DateTimeOffset.UtcNow.AddMinutes(-5).ToOffset(TimeSpan.FromHours(3));
        var (id, _) = await w.CreateIncident(support, M18World.NewIncident(detected: detected));
        var stored = await w.Scalar<DateTime>("SELECT detected_at_utc FROM it_incidents WHERE id=@i", ("i", id));
        Assert.True((stored - detected.UtcDateTime).Duration() < TimeSpan.FromMilliseconds(1));
        using var grant = await M18World.Send(admin, HttpMethod.Put,
            w.Route(null, "/read-grants/" + w.Users["auditor"].Id),
            new { expiresAtUtc = DateTimeOffset.UtcNow.AddHours(2).ToOffset(TimeSpan.FromHours(-5)) });
        Assert.Equal(HttpStatusCode.OK, grant.StatusCode);
    }

    [Fact]
    public async Task BoundedHistoryShowsTheNewestNotesAndEveryPendingAction()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, _) = await w.CreateIncident(support);
        await w.Exec("""
            INSERT INTO it_incident_notes(organization_id,incident_id,body,actor_user_id,occurred_at_utc)
            SELECT @o,@i,'note ' || n,@u,now() - make_interval(secs => 200 - n) FROM generate_series(1,105) n
            """, ("o", w.A), ("i", id), ("u", w.Users["support"].Id));
        await w.Exec("""
            INSERT INTO it_incident_actions(organization_id,incident_id,title,state,owner_user_id,created_at_utc)
            SELECT @o,@i,'action ' || n,CASE WHEN n=1 THEN 'Proposed' ELSE 'Cancelled' END,@u,
                now() - make_interval(secs => 200 - n) FROM generate_series(1,105) n
            """, ("o", w.A), ("i", id), ("u", w.Users["support"].Id));
        var history = await M18LifecycleTests.History(w, support, id);
        var notes = history.GetProperty("notes").EnumerateArray().Select(n => n.GetProperty("body").GetString()).ToList();
        Assert.Equal(100, notes.Count);
        Assert.Equal("note 6", notes[0]);
        Assert.Equal("note 105", notes[^1]);
        var actions = history.GetProperty("actions").EnumerateArray().Select(a => a.GetProperty("title").GetString()).ToList();
        Assert.Equal(100, actions.Count);
        Assert.Contains("action 1", actions);
    }
}
