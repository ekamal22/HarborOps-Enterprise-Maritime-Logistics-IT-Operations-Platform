using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;
using static HarborOps.IntegrationTests.M18LifecycleTests;

namespace HarborOps.IntegrationTests;

// Witnesses for the changes-required review of the M18 revision: root cause tracking, prior and
// new values, an audit entry for every successful command, the approved preconditions for
// regression, contradiction, ownership and closure, history reachability and replay.
[Collection("M12ServerRoleIsolation")]
public sealed class M18RemediationTests
{
    private static async Task<JsonElement> Get(M18World w, HttpClient client, string suffix)
    {
        using var response = await client.GetAsync(w.Route(null, suffix));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await M18World.Json(response);
    }

    private static Task<long> Conflict(M18World w, HttpClient client, Guid id, string suffix, object body,
        HttpMethod? method = null) => w.Post(client, id, suffix, body, method, HttpStatusCode.Conflict);

    private static List<JsonElement> Events(JsonElement history, string kind) =>
        history.GetProperty("events").EnumerateArray()
            .Where(e => e.GetProperty("kind").GetString() == kind).ToList();

    private static string? Text(JsonElement element, string name) => element.GetProperty(name).GetString();

    private static async Task<long> Resolve(M18World w, HttpClient support, Guid id, long v, Guid action,
        string cause = "pool_exhaustion")
    {
        v = await DispositionAction(w, support, id, v, action);
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = cause });
        return await w.Post(support, id, "/transitions", Move(v, "Resolved", "recovery_confirmed"));
    }

    [Fact]
    public async Task RootCauseIsReadableAndItsHistorySurvivesReopening()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var manager = await w.Client("manager");
        var (id, v, action) = await ToMonitoring(w, support);
        v = await Resolve(w, support, id, v, action);

        Assert.Equal("pool_exhaustion", Text(await Get(w, support, "/" + id), "rootCauseCode"));
        var list = (await Get(w, support, "")).GetProperty("incidents");
        Assert.Equal("pool_exhaustion", Text(list[0], "rootCauseCode"));
        Assert.Null(Text(await Get(w, manager, "/" + id + "/summary"), "rootCauseCode"));

        v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = "errors_returned" });
        await w.Post(support, id, "/reopen", Move(v, "Investigating", "regression_observed"));

        var history = await History(w, support, id);
        Assert.Null(Text(history.GetProperty("incident"), "rootCauseCode"));
        var reopened = Assert.Single(Events(history, "Reopened"));
        Assert.Equal("pool_exhaustion", Text(reopened, "priorValue"));
        var resolved = Events(history, "Transitioned").Single(e => Text(e, "toState") == "Resolved");
        Assert.Equal("pool_exhaustion", Text(resolved, "newValue"));
        var recorded = Assert.Single(Events(history, "RecoveryVerified"));
        Assert.Equal("pool_exhaustion", Text(recorded, "newValue"));
    }

    [Fact]
    public async Task TheDefaultRootCauseNeverReplacesARecordedOne()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, action) = await ToMonitoring(w, support);
        v = await DispositionAction(w, support, id, v, action);
        v = await w.Post(support, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        await Conflict(w, support, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "undetermined" });

        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "undetermined" });
        Assert.Equal("pool_exhaustion", Text(await Get(w, support, "/" + id), "rootCauseCode"));
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "undetermined" });
        var history = await History(w, support, id);
        Assert.Equal("pool_exhaustion", Text(history.GetProperty("incident"), "rootCauseCode"));
        Assert.All(Events(history, "RecoveryVerified"), e => Assert.Equal("pool_exhaustion", Text(e, "newValue")));

        // a different recorded cause is still an explicit correction
        await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "disk_full" });
        Assert.Equal("disk_full", Text(await Get(w, support, "/" + id), "rootCauseCode"));
    }

    [Fact]
    public async Task RecoveryWithoutAnyRecordedCauseStoresThePlaceholder()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, action) = await ToMonitoring(w, support);
        v = await DispositionAction(w, support, id, v, action);
        await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "undetermined" });
        Assert.Equal("undetermined", Text(await Get(w, support, "/" + id), "rootCauseCode"));
    }

    [Theory]
    [InlineData("degraded")]
    [InlineData("unavailable")]
    public async Task AResponderReportedProblemAfterRecoveryBlocksResolution(string status)
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, action) = await ToMonitoring(w, support);
        v = await DispositionAction(w, support, id, v, action);
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        // nobody can assert health, only a server probe can
        await w.Post(support, id, "/evidence",
            new { expectedVersion = v, observationCode = "looks_fine", observedStatus = "healthy" },
            expected: HttpStatusCode.BadRequest);
        v = await w.Post(support, id, "/evidence",
            new { expectedVersion = v, observationCode = "errors_returned", observedStatus = status });
        using (var refused = await M18World.Send(support, HttpMethod.Post, w.Route(null, "/" + id + "/transitions"),
            Move(v, "Resolved", "recovery_confirmed")))
        {
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            Assert.Equal("contradictory_evidence", Text(await M18World.Json(refused), "code"));
        }
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        await w.Post(support, id, "/transitions", Move(v, "Resolved", "recovery_confirmed"));
    }

    [Fact]
    public async Task RootCauseIsTrackedForAServiceThatCannotVerifyRecovery()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var manager = await w.Client("manager");
        var (id, v) = await ToInvestigating(w, support, service: "notifications");
        await w.Post(manager, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "queue_stalled" },
            expected: HttpStatusCode.Forbidden);
        var audit = await w.AuditCount(w.A);
        v = await w.Post(support, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "queue_stalled" });
        Assert.Equal(audit + 1, await w.AuditCount(w.A));
        await Conflict(w, support, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "queue_stalled" });
        v = await w.Post(support, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "credential_expired" });

        var history = await History(w, support, id);
        Assert.Equal("credential_expired", Text(history.GetProperty("incident"), "rootCauseCode"));
        var last = Events(history, "RootCauseRecorded")[^1];
        Assert.Equal("queue_stalled", Text(last, "priorValue"));
        Assert.Equal("credential_expired", Text(last, "newValue"));
        // recording a cause never claims recovery
        Assert.Equal(0L, await w.Scalar<long>("SELECT count(*) FROM it_incidents WHERE id=@i AND recovery_verified", ("i", id)));
    }

    [Fact]
    public async Task AssignmentImpactAndSeverityChangesKeepPriorAndNewValuesAndRejectNoOps()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var first = w.Users["support"].Id.ToString("D");
        var second = w.Users["support2"].Id.ToString("D");
        var (id, v) = await ToInvestigating(w, support);
        v = await w.Post(support, id, "/assignment",
            new { expectedVersion = v, assignedTo = w.Users["support2"].Id, reasonCode = "handover" }, HttpMethod.Patch);
        v = await w.Post(support, id, "/impact",
            new { expectedVersion = v, impactCode = "service_unavailable", reasonCode = "worse" }, HttpMethod.Patch);
        v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = "full_outage" });
        v = await w.Post(support, id, "/severity",
            new { expectedVersion = v, severity = "SEV-1", reasonCode = "outage" }, HttpMethod.Patch);

        var audit = await w.AuditCount(w.A);
        await Conflict(w, support, id, "/assignment",
            new { expectedVersion = v, assignedTo = w.Users["support2"].Id, reasonCode = "again" }, HttpMethod.Patch);
        await Conflict(w, support, id, "/impact",
            new { expectedVersion = v, impactCode = "service_unavailable", reasonCode = "again" }, HttpMethod.Patch);
        Assert.Equal(audit, await w.AuditCount(w.A));
        Assert.Equal(v, await w.EventCount(id));

        var history = await History(w, support, id);
        var assigned = Events(history, "Assigned")[^1];
        Assert.Equal(first, Text(assigned, "priorValue"));
        Assert.Equal(second, Text(assigned, "newValue"));
        var impact = Assert.Single(Events(history, "ImpactUpdated"));
        Assert.Equal("reduced_capacity", Text(impact, "priorValue"));
        Assert.Equal("service_unavailable", Text(impact, "newValue"));
        var severity = Assert.Single(Events(history, "SeverityChanged"));
        Assert.Equal("SEV-2", Text(severity, "priorValue"));
        Assert.Equal("SEV-1", Text(severity, "newValue"));
        Assert.Equal("Investigating", Text(severity, "fromState"));

        // an Auditor sees the classification values but never responder identities
        using var admin = await w.Client("admin");
        using var granted = await M18World.Send(admin, HttpMethod.Put,
            w.Route(null, "/read-grants/" + w.Users["auditor"].Id), new { expiresAtUtc = DateTimeOffset.UtcNow.AddHours(1) });
        Assert.Equal(HttpStatusCode.OK, granted.StatusCode);
        using var auditor = await w.Client("auditor");
        var view = await History(w, auditor, id);
        Assert.DoesNotContain(first, view.ToString());
        Assert.DoesNotContain(second, view.ToString());
        Assert.Equal("SEV-1", Text(Events(view, "SeverityChanged")[0], "newValue"));
    }

    [Fact]
    public async Task EverySuccessfulRecoveryRecordingWritesItsOwnAuditEntry()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, _) = await ToMonitoring(w, support);
        const string count = "SELECT count(*) FROM audit_entries WHERE organization_id=@o AND event_type='incident.recovery_verified'";
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        var after = await w.Scalar<long>(count, ("o", w.A));
        await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        Assert.Equal(after + 1, await w.Scalar<long>(count, ("o", w.A)));
    }

    [Fact]
    public async Task RegressionNeedsAnObservationMadeSinceMonitoringOrResolution()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var second = await w.Client("support2");
        var (id, v, action) = await ToMonitoring(w, support);
        await Conflict(w, support, id, "/transitions", Move(v, "Investigating", "regression"));
        v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = "latency_returned" });
        v = await w.Post(support, id, "/transitions", Move(v, "Investigating", "regression"));

        v = await w.Post(support, id, "/notes", new { expectedVersion = v, body = "second mitigation" });
        v = await w.Post(support, id, "/transitions", Move(v, "Mitigated"));
        v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = "replica_promoted" });
        v = await w.Post(support, id, "/transitions", Move(v, "Monitoring"));
        v = await Resolve(w, support, id, v, action);
        v = await w.Post(second, id, "/transitions", Move(v, "Closed", "confirmed"));
        await Conflict(w, support, id, "/reopen", Move(v, "Investigating", "regression"));
        v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = "failed_again" });
        await w.Post(support, id, "/reopen", Move(v, "Investigating", "regression"));
    }

    [Theory]
    [InlineData("degraded")]
    [InlineData("unavailable")]
    public async Task ContradictoryEvidenceAfterRecoveryBlocksResolutionUntilVerifiedAgain(string status)
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v, action) = await ToMonitoring(w, support);
        v = await DispositionAction(w, support, id, v, action);
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        // the observation a degraded dependency snapshot would have stored
        await w.Exec("""
            INSERT INTO it_incident_evidence(organization_id,incident_id,kind,service_code,observation_code,
                source_status,observed_at_utc,actor_user_id,captured_at_utc)
            VALUES(@o,@i,'M17Snapshot','database','database_readiness',@s,now(),@a,clock_timestamp())
            """, ("o", w.A), ("i", id), ("s", status), ("a", w.Users["support"].Id));
        await Conflict(w, support, id, "/transitions", Move(v, "Resolved", "recovery_confirmed"));
        v = await w.Post(support, id, "/recovery", new { expectedVersion = v, rootCauseCode = "pool_exhaustion" });
        await w.Post(support, id, "/transitions", Move(v, "Resolved", "recovery_confirmed"));
    }

    [Fact]
    public async Task AnOwnerWhoLosesEligibilityBlocksProgressUntilReassigned()
    {
        using var w = await M18World.CreateAsync();
        using var second = await w.Client("support2");
        using var support = await w.Client("support");
        var (id, v) = await ToInvestigating(w, support);
        v = await w.Post(support, id, "/notes", new { expectedVersion = v, body = "plan" });
        v = await w.Post(support, id, "/actions", new { expectedVersion = v, title = "Restart", ownerUserId = w.Users["support2"].Id });
        await w.Exec("UPDATE organization_memberships SET status='Suspended' WHERE organization_id=@o AND user_id=@u",
            ("o", w.A), ("u", w.Users["support"].Id));
        await Conflict(w, second, id, "/transitions", Move(v, "Mitigated", "mitigation_applied"));
        v = await w.Post(second, id, "/assignment",
            new { expectedVersion = v, assignedTo = w.Users["support2"].Id, reasonCode = "owner_left" }, HttpMethod.Patch);
        await w.Post(second, id, "/transitions", Move(v, "Mitigated", "mitigation_applied"));
    }

    [Fact]
    public async Task LoweringSeverityDoesNotRemoveTheIndependentConfirmer()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var second = await w.Client("support2");
        var (id, v, action) = await ToMonitoring(w, support, "SEV-1");
        v = await w.Post(support, id, "/severity",
            new { expectedVersion = v, severity = "SEV-3", reasonCode = "downgrade" }, HttpMethod.Patch);
        v = await Resolve(w, support, id, v, action);
        await Conflict(w, support, id, "/transitions", Move(v, "Closed", "self_close"));
        // the database holds the same rule for a statement that bypasses the application
        await using (var connection = new NpgsqlConnection(w.Roles.Admin))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("""
                UPDATE it_incidents SET state='Closed',peak_severity='SEV-4',closed_by=resolved_by,
                    closed_at_utc=now(),version=version+1 WHERE id=@i
                """, connection);
            command.Parameters.AddWithValue("i", id);
            var failure = await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());
            Assert.Equal(PostgresErrorCodes.CheckViolation, failure.SqlState);
        }
        await w.Post(second, id, "/transitions", Move(v, "Closed", "confirmed"));
    }

    [Fact]
    public async Task ClosedIncidentsTakeNoNewActionsOrAssignmentAndInsertsCannotCarryLifecycleFacts()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var second = await w.Client("support2");
        var (id, v, action) = await ToMonitoring(w, support);
        v = await Resolve(w, support, id, v, action);
        v = await w.Post(second, id, "/transitions", Move(v, "Closed", "confirmed"));
        await Conflict(w, support, id, "/actions",
            new { expectedVersion = v, title = "Late action", ownerUserId = w.Users["support"].Id });
        await Conflict(w, support, id, "/assignment",
            new { expectedVersion = v, assignedTo = w.Users["support2"].Id, reasonCode = "late" }, HttpMethod.Patch);
        await Conflict(w, support, id, "/root-cause", new { expectedVersion = v, rootCauseCode = "rewritten" });
        Assert.Equal(v, await w.EventCount(id));

        foreach (var (column, value) in new[] { ("state", "'Closed'"), ("recovery_verified", "true"), ("root_cause_code", "'x'") })
        {
            var failure = await Assert.ThrowsAsync<PostgresException>(() => w.Exec($"""
                INSERT INTO it_incidents(organization_id,title,service_code,severity,impact_code,
                    detected_at_utc,created_by,{column})
                VALUES(@o,'Forged','api','SEV-4','none',now(),@u,{value})
                """, ("o", w.A), ("u", w.Users["support"].Id)));
            Assert.Equal(PostgresErrorCodes.CheckViolation, failure.SqlState);
        }
    }

    [Fact]
    public async Task OlderEventsNotesAndEvidenceAreReachableFromTheNewestPage()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        var (id, v) = await w.CreateIncident(support);
        for (var i = 0; i < 101; i++)
            v = await w.Post(support, id, "/notes", new { expectedVersion = v, body = $"note {i:000}" });
        for (var i = 0; i < 101; i++)
            v = await w.Post(support, id, "/evidence", new { expectedVersion = v, observationCode = $"reading_{i:000}" });

        var page = await History(w, support, id);
        Assert.Equal(100, page.GetProperty("notes").GetArrayLength());
        Assert.Equal("note 001", Text(page.GetProperty("notes")[0], "body"));
        Assert.Equal("reading_001", Text(page.GetProperty("evidence")[0], "observationCode"));
        Assert.Equal(v, page.GetProperty("events")[99].GetProperty("sequence").GetInt64());
        var older = await Get(w, support, $"/{id}/history?beforeSeq={page.GetProperty("nextEventBefore").GetInt64()}" +
            $"&notesBefore={page.GetProperty("nextNoteBefore").GetGuid()}&evidenceBefore={page.GetProperty("nextEvidenceBefore").GetGuid()}");
        Assert.Equal("note 000", Text(Assert.Single(older.GetProperty("notes").EnumerateArray().ToList()), "body"));
        Assert.Equal("reading_000", Text(Assert.Single(older.GetProperty("evidence").EnumerateArray().ToList()), "observationCode"));
        var events = older.GetProperty("events").EnumerateArray().ToList();
        Assert.Equal(100, events.Count);
        Assert.Equal(v - 100, events[^1].GetProperty("sequence").GetInt64());
        Assert.Equal(v - 199, events[0].GetProperty("sequence").GetInt64());
    }

    [Theory]
    [InlineData("Production", "600", 30)]
    [InlineData("Staging", "31", 30)]
    [InlineData("Production", "5", 5)]
    [InlineData("Development", "600", 600)]
    [InlineData("Development", null, 30)]
    public void OnlyADevelopmentProfileMayRaiseTheRateLimit(string environment, string? configured, int expected)
    {
        var configuration = new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
                { ["environment"] = environment, ["M18:RequestsPerMinute"] = configured })
            .Build();
        Assert.Equal(expected, HarborOps.Api.Authentication.AuthenticationSetup.IncidentRequestsPerMinute(configuration));
    }

    [Fact]
    public async Task TitlesWithSecretMarkersAreRejected()
    {
        using var w = await M18World.CreateAsync();
        using var support = await w.Client("support");
        using var refused = await M18World.Send(support, HttpMethod.Post, w.Route(),
            M18World.NewIncident("Login fails with password=hunter2hunter2"));
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var (id, v) = await ToInvestigating(w, support);
        await w.Post(support, id, "/actions",
            new { expectedVersion = v, title = "rotate password=hunter2hunter2", ownerUserId = w.Users["support"].Id },
            expected: HttpStatusCode.BadRequest);
        Assert.Equal(1L, await w.Scalar<long>("SELECT count(*) FROM it_incidents WHERE organization_id=@o", ("o", w.A)));
    }
}
