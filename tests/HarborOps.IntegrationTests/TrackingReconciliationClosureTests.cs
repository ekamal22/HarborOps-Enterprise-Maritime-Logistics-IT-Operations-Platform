using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HarborOps.Api.Audit;
using HarborOps.Domain.Tracking;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Integrations;
using HarborOps.Infrastructure.Persistence;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

/// <summary>
/// The operator resolution path for parked NeedsReconciliation work. HTTP requests run as the restricted
/// harborops_api login and processing runs as the restricted harborops_worker login; the migration login
/// is used only to seed fixtures and to read the durable result.
/// </summary>
public sealed class TrackingReconciliationClosureTests
{
    private const string Migration = "20261225120000_M9ReconciliationClosure";
    private const string Reason = "No approved transport mapping exists";
    private const string Parked = "Claimed,ReconciliationRequired";
    private const string Closed = Parked + ",ReconciliationClosed";

    private sealed class World : IAsyncDisposable
    {
        public required string Admin { get; init; }
        public required string Api { get; init; }
        public required string Worker { get; init; }
        public required ReferenceDataHttpTests.ApiFactory Seeding { get; init; }
        public required ReferenceDataHttpTests.ApiFactory Factory { get; init; }
        public required ReferenceDataHttpTests.Fixture Fixture { get; init; }
        public required HttpClient Manager { get; init; }
        public required Guid ManagerId { get; init; }
        public required Guid SessionId { get; init; }
        public required ProvisionedIntegrationSource Source { get; init; }
        public string Queue => "/api/v1/organizations/" + Fixture.A + "/tracking-work";

        public static async Task<World> Create(int? pendingLimit = null)
        {
            var admin = TestDatabase.ConnectionString();
            var apiSecret = "api-" + Guid.NewGuid().ToString("N");
            var workerSecret = "worker-" + Guid.NewGuid().ToString("N");
            await using (var db = Context(admin))
            {
                await db.Database.MigrateAsync();
                await AuditRoleProvisioner.ProvisionAsync(db, new ConfigurationBuilder()
                    .AddInMemoryCollection(new Dictionary<string, string?>
                    {
                        ["AuditRoles:ApiPassword"] = apiSecret,
                        ["AuditRoles:WorkerPassword"] = workerSecret
                    }).Build(), CancellationToken.None);
            }
            string For(string role, string secret) => new NpgsqlConnectionStringBuilder(admin)
            { Username = role, Password = secret }.ConnectionString;
            var api = For("harborops_api", apiSecret);
            var seeding = new ReferenceDataHttpTests.ApiFactory(admin);
            var fixture = await ReferenceDataHttpTests.Setup(seeding);
            var factory = new ReferenceDataHttpTests.ApiFactory(api, pendingLimit);
            var manager = await SignIn(factory, fixture.ManagerEmail, fixture.A);
            var managerId = (Guid)(await Scalar(admin, "SELECT id FROM users WHERE normalized_email=@email",
                ("email", IdentityStore.NormalizeEmail(fixture.ManagerEmail))))!;
            var sessionId = (Guid)(await Scalar(admin, """
                SELECT id FROM auth_sessions
                WHERE user_id=@user AND revoked_at_utc IS NULL AND selected_organization_id=@org
                ORDER BY issued_at_utc DESC LIMIT 1
                """, ("user", managerId), ("org", fixture.A)))!;
            return new World
            {
                Admin = admin, Api = api, Worker = For("harborops_worker", workerSecret),
                Seeding = seeding, Factory = factory, Fixture = fixture, Manager = manager,
                ManagerId = managerId, SessionId = sessionId,
                Source = await G9Support.NewSource(seeding, fixture.A, "g9_close")
            };
        }

        public static async Task<HttpClient> SignIn(ReferenceDataHttpTests.ApiFactory factory,
            string email, Guid organization)
        {
            var client = factory.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });
            await ReferenceDataHttpTests.Login(client, email);
            await ReferenceDataHttpTests.Select(client, organization);
            return client;
        }

        public Task<Guid> Accept(string? transport = null) => G9Support.Accept(Factory, Source,
            G9Support.TransportPayload("close-" + Guid.NewGuid().ToString("N")[..16], transport ?? "SYN-VOYAGE-1"));

        /// <summary>Claims and finalizes the only claimable item as the restricted worker login.</summary>
        public async Task Process(Guid receipt, Guid? organization = null)
        {
            await using var db = Context(Worker);
            var store = new TrackingWorkStore(db, new TrackingWorkerSettings());
            var claim = await store.ClaimOneAsync(organization ?? Fixture.A, CancellationToken.None);
            Assert.NotNull(claim);
            Assert.Equal(receipt, claim!.ReceiptId);
            Assert.Equal(TrackingWorkDisposition.NeedsReconciliation,
                await store.FinalizeAsync(claim, CancellationToken.None));
        }

        public async Task<Guid> Park()
        {
            var receipt = await Accept();
            await Process(receipt);
            return receipt;
        }

        public Task<HttpResponseMessage> Close(HttpClient client, string reason, bool csrf,
            params (Guid Receipt, int Generation)[] items) =>
            ReferenceDataHttpTests.Send(client, HttpMethod.Post, Queue + "/reconciliation-closures",
                new { items = items.Select(x => new { receiptId = x.Receipt, redriveGeneration = x.Generation }), reason },
                csrf);

        public async Task ExpectClosed(int closed, int alreadyClosed, params (Guid, int)[] items)
        {
            using var response = await Close(Manager, Reason, true, items);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal(closed, body.GetProperty("closed").GetInt32());
            Assert.Equal(alreadyClosed, body.GetProperty("alreadyClosed").GetInt32());
        }

        public async Task ExpectFailure(HttpStatusCode status, string code, params (Guid, int)[] items)
        {
            using var response = await Close(Manager, Reason, true, items);
            Assert.Equal(status, response.StatusCode);
            Assert.Contains(code, await response.Content.ReadAsStringAsync());
        }

        public async Task<string> State(Guid receipt) => (string)(await Scalar(Admin, """
            SELECT state||'|'||COALESCE(last_error_code,'')||'|'||redrive_generation
            FROM tracking_inbox_work_items WHERE receipt_id=@r
            """, ("r", receipt)))!;

        public async Task<string> Kinds(Guid receipt) => (string)(await Scalar(Admin, """
            SELECT COALESCE(string_agg(event_kind, ',' ORDER BY occurred_at_utc, id), '')
            FROM tracking_work_attempt_events WHERE receipt_id=@r
            """, ("r", receipt)))!;

        public async Task ExpectOpen(Guid receipt)
        {
            Assert.StartsWith("NeedsReconciliation|", await State(receipt));
            Assert.Equal(Parked, await Kinds(receipt));
        }

        public async Task<(int Unresolved, int Parked, int Limit)> Backlog()
        {
            using var response = await Manager.GetAsync(Queue + "/backlog");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<JsonElement>();
            return (body.GetProperty("unresolved").GetInt32(), body.GetProperty("needsReconciliation").GetInt32(),
                body.GetProperty("limit").GetInt32());
        }

        public async ValueTask DisposeAsync()
        {
            Manager.Dispose();
            Fixture.Admin.Dispose();
            Fixture.Manager.Dispose();
            Fixture.Analyst.Dispose();
            await Factory.DisposeAsync();
            await Seeding.DisposeAsync();
        }
    }

    private static HarborOpsDbContext Context(string connection) => new(
        new DbContextOptionsBuilder<HarborOpsDbContext>().UseNpgsql(connection).Options);

    private static TrackingWorkAdminStore Store(HarborOpsDbContext db) =>
        new(db, new ConfigurationBuilder().Build());

    private static async Task<object?> Scalar(string connection, string sql, params (string, object)[] values)
    {
        await using var direct = new NpgsqlConnection(connection);
        await direct.OpenAsync();
        await using var command = new NpgsqlCommand(sql, direct);
        foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value);
        return await command.ExecuteScalarAsync();
    }

    // ExecuteNonQuery reads every result, so errors raised at COMMIT by deferred constraints surface here.
    private static async Task<PostgresException> Denied(string connection, string sql,
        params (string, object)[] values)
    {
        await using var direct = new NpgsqlConnection(connection);
        await direct.OpenAsync();
        await using var command = new NpgsqlCommand(sql, direct);
        foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value);
        return await Assert.ThrowsAsync<PostgresException>(() => command.ExecuteNonQueryAsync());
    }

    private const string DirectClose = """
        UPDATE tracking_inbox_work_items
           SET state='DeadLetter',last_error_code='reconciliation_closed',
               completed_at_utc=clock_timestamp(),updated_at_utc=clock_timestamp()
         WHERE receipt_id=@r
        """;

    private const string DirectEvidence = """
        INSERT INTO tracking_work_attempt_events
            (id,receipt_id,organization_id,source_id,generation,attempt_count,
             lease_epoch,event_kind,reason_code,actor_user_id,redrive_reason,occurred_at_utc)
        SELECT gen_random_uuid(),receipt_id,organization_id,source_id,redrive_generation,attempt_count,
               lease_epoch,'ReconciliationClosed','reconciliation_closed',@actor,
               'Direct closure evidence',clock_timestamp()
        FROM tracking_inbox_work_items WHERE receipt_id=@r
        """;

    [Fact]
    public async Task ManagerClosesParkedTransportWorkUnderTheRestrictedRolesAndKeepsAllEvidence()
    {
        await using var world = await World.Create();
        var receipt = await world.Park();
        Assert.Equal((1, 1, 10_000), await world.Backlog());
        Assert.Equal("NeedsReconciliation|unresolved_reference|0", await world.State(receipt));
        const string evidence = """
            SELECT md5(r::text)||md5(e::text) FROM tracking_inbox_receipts r
            JOIN tracking_accepted_events e ON e.receipt_id=r.id WHERE r.id=@r
            """;
        var before = await Scalar(world.Admin, evidence, ("r", receipt));
        Assert.NotNull(before);

        // The Manager can select parked work and sees which event family it belongs to.
        using (var listed = await world.Manager.GetAsync(world.Queue + "?limit=100&state=NeedsReconciliation"))
        {
            Assert.Equal(HttpStatusCode.OK, listed.StatusCode);
            var item = Assert.Single((await listed.Content.ReadFromJsonAsync<JsonElement>())
                .GetProperty("items").EnumerateArray().ToList());
            Assert.Equal(receipt, item.GetProperty("receiptId").GetGuid());
            Assert.Equal("Transport", item.GetProperty("eventFamily").GetString());
        }
        using (var other = await world.Manager.GetAsync(world.Queue + "?state=Pending"))
            Assert.Empty((await other.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("items").EnumerateArray());
        using (var invalid = await world.Manager.GetAsync(world.Queue + "?state=Parked"))
            Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        await world.ExpectClosed(1, 0, (receipt, 0));
        Assert.Equal("DeadLetter|reconciliation_closed|0", await world.State(receipt));
        Assert.Equal(Closed, await world.Kinds(receipt));
        Assert.Equal((0, 0, 10_000), await world.Backlog());
        Assert.Equal(world.ManagerId + "|" + Reason + "|reconciliation_closed|0|1", await Scalar(world.Admin, """
            SELECT actor_user_id||'|'||redrive_reason||'|'||reason_code||'|'||generation||'|'||attempt_count
            FROM tracking_work_attempt_events WHERE receipt_id=@r AND event_kind='ReconciliationClosed'
            """, ("r", receipt)));
        Assert.Equal(before, await Scalar(world.Admin, evidence, ("r", receipt)));
        Assert.Equal(0L, await Scalar(world.Admin,
            "SELECT count(*) FROM tracking_processing_effects WHERE receipt_id=@r", ("r", receipt)));

        // Closed work is never claimed again on its own.
        await using (var db = Context(world.Worker))
            Assert.Null(await new TrackingWorkStore(db, new TrackingWorkerSettings())
                .ClaimOneAsync(world.Fixture.A, CancellationToken.None));

        // The closing record cannot be changed, not even by the migration login.
        foreach (var change in new[]
        {
            "UPDATE tracking_work_attempt_events SET redrive_reason='Rewritten reason' WHERE receipt_id=@r",
            "DELETE FROM tracking_work_attempt_events WHERE receipt_id=@r"
        })
        {
            Assert.Equal(PostgresErrorCodes.CheckViolation, (await Denied(world.Admin, change, ("r", receipt))).SqlState);
            Assert.Equal(PostgresErrorCodes.InsufficientPrivilege,
                (await Denied(world.Api, change, ("r", receipt))).SqlState);
        }

        // Closing is reversible through the existing redrive, up to the existing generation ceiling.
        for (var generation = 1; generation <= 3; generation++)
        {
            using (var redrive = await ReferenceDataHttpTests.Send(world.Manager, HttpMethod.Post,
                world.Queue + "/" + receipt + "/redrive", new { reason = "Mapping became available" }))
                Assert.Equal(HttpStatusCode.OK, redrive.StatusCode);
            await world.Process(receipt);
            await world.ExpectClosed(1, 0, (receipt, generation));
        }
        Assert.Equal("DeadLetter|reconciliation_closed|3", await world.State(receipt));
        using (var exhausted = await ReferenceDataHttpTests.Send(world.Manager, HttpMethod.Post,
            world.Queue + "/" + receipt + "/redrive", new { reason = "Mapping became available" }))
            Assert.Equal(HttpStatusCode.Conflict, exhausted.StatusCode);
        Assert.Equal(4L, await Scalar(world.Admin, """
            SELECT count(*) FROM tracking_work_attempt_events
            WHERE receipt_id=@r AND event_kind='ReconciliationClosed'
            """, ("r", receipt)));
    }

    [Fact]
    public async Task DatabaseRefusesClosureByTheWorkerOrWithoutMatchingManagerEvidence()
    {
        await using var world = await World.Create();
        var receipt = await world.Park();

        Assert.Contains("reserved for operators", (await Denied(world.Worker, DirectClose, ("r", receipt))).MessageText);
        // A transition without evidence fails at COMMIT for the API login and for the migration login.
        foreach (var login in new[] { world.Api, world.Admin })
        {
            var bare = await Denied(login, DirectClose, ("r", receipt));
            Assert.Equal(PostgresErrorCodes.CheckViolation, bare.SqlState);
            Assert.Contains("requires immutable attributed evidence", bare.MessageText);
        }
        // Evidence without the transition is refused, as is evidence that names a user who is no Manager.
        Assert.Contains("attributed manual redrive or closure", (await Denied(world.Api, DirectEvidence,
            ("r", receipt), ("actor", world.ManagerId))).MessageText);
        var analystId = (Guid)(await Scalar(world.Admin, "SELECT id FROM users WHERE normalized_email=@email",
            ("email", IdentityStore.NormalizeEmail(world.Fixture.AnalystEmail))))!;
        Assert.Contains("attributed manual redrive or closure", (await Denied(world.Api,
            DirectClose + ";" + DirectEvidence, ("r", receipt), ("actor", analystId))).MessageText);
        // The closed code is reserved: neither another state nor another code can use the transition.
        Assert.Equal(PostgresErrorCodes.CheckViolation, (await Denied(world.Api,
            DirectClose.Replace("reconciliation_closed", "operator_choice"), ("r", receipt))).SqlState);
        foreach (var code in new[] { "'operator_choice'", "NULL" })
            Assert.Contains("Invalid tracking work transition", (await Denied(world.Admin,
                DirectClose.Replace("'reconciliation_closed'", code), ("r", receipt))).MessageText);
        await world.ExpectOpen(receipt);

        var leased = await world.Accept();
        await using (var db = Context(world.Worker))
            Assert.NotNull(await new TrackingWorkStore(db, new TrackingWorkerSettings())
                .ClaimOneAsync(world.Fixture.A, CancellationToken.None));
        Assert.Contains("reserved for operators", (await Denied(world.Admin, """
            UPDATE tracking_inbox_work_items
               SET state='DeadLetter',last_error_code='reconciliation_closed',lease_token=NULL,
                   lease_expires_at_utc=NULL,completed_at_utc=clock_timestamp(),updated_at_utc=clock_timestamp()
             WHERE receipt_id=@r
            """, ("r", leased))).MessageText);
        await world.ExpectFailure(HttpStatusCode.Conflict, "work_state_conflict", (leased, 0));
        Assert.Equal("Leased||0", await world.State(leased));

        // One generation has at most one closing record.
        await world.ExpectClosed(1, 0, (receipt, 0));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, (await Denied(world.Api, DirectEvidence,
            ("r", receipt), ("actor", world.ManagerId))).SqlState);
        Assert.Equal(Closed, await world.Kinds(receipt));
    }

    [Fact]
    public async Task OnlyAnActiveManagerWithAValidRequestCanClose()
    {
        await using var world = await World.Create();
        var receipt = await world.Park();
        async Task Refused(HttpClient client, HttpStatusCode expected)
        {
            using var response = await world.Close(client, Reason, true, (receipt, 0));
            Assert.Equal(expected, response.StatusCode);
            await world.ExpectOpen(receipt);
        }

        using var administrator = await World.SignIn(world.Factory, world.Fixture.AdminEmail, world.Fixture.A);
        using var analyst = await World.SignIn(world.Factory, world.Fixture.AnalystEmail, world.Fixture.A);
        using var anonymous = world.Factory.CreateClient();
        await Refused(administrator, HttpStatusCode.Forbidden);
        await Refused(analyst, HttpStatusCode.Forbidden);
        await Refused(anonymous, HttpStatusCode.Unauthorized);
        using (var hidden = await administrator.GetAsync(world.Queue + "/backlog"))
            Assert.Equal(HttpStatusCode.Forbidden, hidden.StatusCode);
        await Scalar(world.Admin, """
            UPDATE organization_memberships SET role='Auditor' WHERE organization_id=@org AND user_id=
                (SELECT id FROM users WHERE normalized_email=@email)
            """, ("org", world.Fixture.A), ("email", IdentityStore.NormalizeEmail(world.Fixture.AnalystEmail)));
        using (var readable = await analyst.GetAsync(world.Queue + "/backlog"))
            Assert.Equal(HttpStatusCode.OK, readable.StatusCode);
        await Refused(analyst, HttpStatusCode.Forbidden);

        using (var unprotected = await world.Close(world.Manager, Reason, false, (receipt, 0)))
            Assert.Equal(HttpStatusCode.Forbidden, unprotected.StatusCode);
        foreach (var payload in new object[]
        {
            new { reason = Reason },
            new { items = Array.Empty<object>(), reason = Reason },
            new { items = new object?[] { null }, reason = Reason },
            new { items = new[] { new { receiptId = receipt } }, reason = Reason },
            new { items = new[] { new { receiptId = receipt, redriveGeneration = 4 } }, reason = Reason },
            new { items = new[] { new { receiptId = Guid.Empty, redriveGeneration = 0 } }, reason = Reason },
            new { items = Enumerable.Repeat(new { receiptId = receipt, redriveGeneration = 0 }, 2), reason = Reason },
            new { items = Enumerable.Range(0, 101).Select(_ => new { receiptId = Guid.NewGuid(), redriveGeneration = 0 }),
                reason = Reason },
            new { items = new[] { new { receiptId = receipt, redriveGeneration = 0 } } },
            new { items = new[] { new { receiptId = receipt, redriveGeneration = 0 } }, reason = "short" },
            new { items = new[] { new { receiptId = receipt, redriveGeneration = 0 } }, reason = "<b>not plain text</b>" }
        })
        {
            using var response = await ReferenceDataHttpTests.Send(world.Manager, HttpMethod.Post,
                world.Queue + "/reconciliation-closures", payload);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
        await world.ExpectOpen(receipt);

        // Control: the same request from the Manager is accepted.
        await world.ExpectClosed(1, 0, (receipt, 0));
    }

    [Fact]
    public async Task ForeignOrUnknownReceiptsAreNotFoundAndLeaveTheWholeBatchOpen()
    {
        await using var world = await World.Create();
        var own = await world.Park();
        var foreignSource = await G9Support.NewSource(world.Seeding, world.Fixture.B, "g9_closeb");
        var foreign = await G9Support.Accept(world.Factory, foreignSource,
            G9Support.TransportPayload("foreign-" + Guid.NewGuid().ToString("N")[..16], "SYN-VOYAGE-1"));
        await world.Process(foreign, world.Fixture.B);

        await world.ExpectFailure(HttpStatusCode.NotFound, "resource_not_found", (foreign, 0));
        await world.ExpectFailure(HttpStatusCode.NotFound, "resource_not_found", (own, 0), (foreign, 0));
        await world.ExpectFailure(HttpStatusCode.NotFound, "resource_not_found", (own, 0), (Guid.NewGuid(), 0));
        // The Manager has no membership in the other organization at all.
        using (var elsewhere = await ReferenceDataHttpTests.Send(world.Manager, HttpMethod.Post,
            "/api/v1/organizations/" + world.Fixture.B + "/tracking-work/reconciliation-closures",
            new { items = new[] { new { receiptId = foreign, redriveGeneration = 0 } }, reason = Reason }))
            Assert.Equal(HttpStatusCode.NotFound, elsewhere.StatusCode);
        await world.ExpectOpen(own);
        await world.ExpectOpen(foreign);
        Assert.Equal((1, 1, 10_000), await world.Backlog());

        await world.ExpectClosed(1, 0, (own, 0));
        await world.ExpectOpen(foreign);
    }

    [Fact]
    public async Task ClosureReleasesExactlyTheClosedCapacityAndNeverRaisesTheLimit()
    {
        await using var world = await World.Create(pendingLimit: 3);
        var first = await world.Park();
        var second = await world.Park();
        var pending = await world.Accept();
        Assert.Equal((3, 2, 3), await world.Backlog());
        async Task Full()
        {
            var refused = await G9Support.Submit(world.Factory, world.Source,
                G9Support.TransportPayload("full-" + Guid.NewGuid().ToString("N")[..16], "SYN-VOYAGE-1"));
            Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.Status);
        }
        await Full();

        await world.ExpectClosed(1, 0, (first, 0));
        Assert.Equal((2, 1, 3), await world.Backlog());
        var admitted = await world.Accept();
        await Full();

        // Reopening closed work needs free capacity like any new event.
        using (var redrive = await ReferenceDataHttpTests.Send(world.Manager, HttpMethod.Post,
            world.Queue + "/" + first + "/redrive", new { reason = "Mapping became available" }))
        {
            Assert.Equal(HttpStatusCode.Conflict, redrive.StatusCode);
            Assert.Contains("work_capacity_exceeded", await redrive.Content.ReadAsStringAsync());
        }
        Assert.Equal((3, 1, 3), await world.Backlog());
        // Work that was never parked cannot be closed to make room.
        await world.ExpectFailure(HttpStatusCode.Conflict, "work_state_conflict", (second, 0), (pending, 0));
        await world.ExpectOpen(second);
        Assert.Equal("Pending||0", await world.State(pending));
        Assert.Equal("Pending||0", await world.State(admitted));
    }

    [Fact]
    public async Task RepeatedRequestsAddNothingAndAStaleGenerationIsRefused()
    {
        await using var world = await World.Create();
        var receipt = await world.Park();
        var other = await world.Park();
        await world.ExpectClosed(1, 0, (receipt, 0));
        using (var replay = await world.Close(world.Manager, "A different later reason", true, (receipt, 0)))
        {
            Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
            Assert.Equal(1, (await replay.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("alreadyClosed").GetInt32());
        }
        Assert.Equal(Reason, await Scalar(world.Admin, """
            SELECT string_agg(redrive_reason, ';') FROM tracking_work_attempt_events
            WHERE receipt_id=@r AND event_kind='ReconciliationClosed'
            """, ("r", receipt)));
        await world.ExpectClosed(1, 1, (receipt, 0), (other, 0));
        await world.ExpectFailure(HttpStatusCode.Conflict, "work_state_conflict", (receipt, 1));

        // After a redrive parks the item again, a late copy of the first request must not close it.
        using (var redrive = await ReferenceDataHttpTests.Send(world.Manager, HttpMethod.Post,
            world.Queue + "/" + receipt + "/redrive", new { reason = "Mapping became available" }))
            Assert.Equal(HttpStatusCode.OK, redrive.StatusCode);
        await world.ExpectFailure(HttpStatusCode.Conflict, "work_state_conflict", (receipt, 0));
        await world.Process(receipt);
        await world.ExpectFailure(HttpStatusCode.Conflict, "work_state_conflict", (receipt, 0));
        Assert.StartsWith("NeedsReconciliation|", await world.State(receipt));
        await world.ExpectClosed(1, 0, (receipt, 1));
    }

    [Fact]
    public async Task ConcurrentClosuresAndRedrivesSerializeWithoutLostOrDuplicateEvidence()
    {
        await using var world = await World.Create();
        var receipts = new List<Guid>();
        for (var i = 0; i < 6; i++) receipts.Add(await world.Park());
        async Task<TrackingClosureResult> Close(IEnumerable<Guid> order)
        {
            await using var db = Context(world.Api);
            return await Store(db).CloseReconciliationAsync(world.Fixture.A, world.ManagerId, world.SessionId,
                order.Select(x => new TrackingClosureItem(x, 0)).ToArray(), Reason, CancellationToken.None);
        }

        // Overlapping batches in opposite order: no deadlock, one record per item.
        var shared = receipts.Take(3).ToArray();
        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(i =>
            Task.Run(() => Close(i % 2 == 0 ? shared : shared.Reverse()))));
        Assert.All(results, x => Assert.Equal(TrackingClosureOutcome.Closed, x.Outcome));
        Assert.Equal(3, results.Sum(x => x.Closed));
        Assert.Equal(21, results.Sum(x => x.AlreadyClosed));
        foreach (var receipt in shared) Assert.Equal(Closed, await world.Kinds(receipt));

        // A closure racing a redrive ends in one of the two serial orders.
        foreach (var receipt in receipts.Skip(3))
        {
            var closing = Task.Run(() => Close([receipt]));
            var redriving = Task.Run(async () =>
            {
                await using var db = Context(world.Api);
                return await Store(db).RedriveAsync(world.Fixture.A, world.ManagerId, world.SessionId, receipt,
                    "Concurrent operator redrive", CancellationToken.None);
            });
            Assert.Equal(TrackingRedriveOutcome.Redriven, await redriving);
            var closed = (await closing).Outcome;
            Assert.Contains(closed, new[] { TrackingClosureOutcome.Closed, TrackingClosureOutcome.StateConflict });
            Assert.Equal("Pending||1", await world.State(receipt));
            Assert.Equal((closed == TrackingClosureOutcome.Closed ? Closed : Parked) + ",Redriven",
                await world.Kinds(receipt));
        }
    }

    [Fact]
    public async Task SecurityVersionChangeWhileClosureWaitsOnTheOrganizationLockIsDenied()
    {
        await using var world = await World.Create();
        var receipt = await world.Park();
        await using var blocker = new NpgsqlConnection(world.Admin);
        await blocker.OpenAsync();
        await using var held = await blocker.BeginTransactionAsync();
        await using (var hold = new NpgsqlCommand("""
            SELECT id FROM organizations WHERE id=@org FOR UPDATE;
            UPDATE users SET security_version=security_version+1 WHERE id=@user
            """, blocker, held))
        {
            hold.Parameters.AddWithValue("org", world.Fixture.A);
            hold.Parameters.AddWithValue("user", world.ManagerId);
            await hold.ExecuteNonQueryAsync();
        }
        var racing = Task.Run(async () =>
        {
            await using var db = Context(world.Api);
            return await Store(db).CloseReconciliationAsync(world.Fixture.A, world.ManagerId, world.SessionId,
                [new TrackingClosureItem(receipt, 0)], Reason, CancellationToken.None);
        });
        Assert.True(await TrackingWorkerG9ProcessTests.WaitFor(async () => await G9Support.Count(world.Admin, """
            SELECT count(*) FROM pg_stat_activity
            WHERE datname=current_database() AND usename='harborops_api' AND wait_event_type='Lock'
            """) >= 1, TimeSpan.FromSeconds(30)), "The closure must be waiting on the organization lock");
        Assert.False(racing.IsCompleted);
        await held.CommitAsync();
        Assert.Equal(TrackingClosureOutcome.AccessDenied, (await racing.WaitAsync(TimeSpan.FromSeconds(30))).Outcome);
        await world.ExpectOpen(receipt);
    }

    // The COMMIT is cut on the PostgreSQL wire before the server sees it, or after the server processed it
    // but before the client learns the result. The operator retries the same request in both cases.
    [Theory]
    [InlineData(TrackingCommitSocketProxy.CutPoint.BeforeCommitForward, false)]
    [InlineData(TrackingCommitSocketProxy.CutPoint.AfterCommitServerReady, true)]
    public async Task RetryAfterAnInterruptedCommitClosesExactlyOnce(
        TrackingCommitSocketProxy.CutPoint cutPoint, bool committed)
    {
        await using var world = await World.Create();
        var receipt = await world.Park();
        async Task<TrackingClosureResult> Close(string connection)
        {
            await using var db = Context(connection);
            return await Store(db).CloseReconciliationAsync(world.Fixture.A, world.ManagerId, world.SessionId,
                [new TrackingClosureItem(receipt, 0)], Reason, CancellationToken.None);
        }
        await using (var proxy = new TrackingCommitSocketProxy(world.Api, cutPoint,
            "INSERT INTO tracking_work_attempt_events"))
        {
            await Assert.ThrowsAnyAsync<Exception>(() => Close(proxy.ProxiedConnectionString(world.Api)));
            Assert.True(proxy.Triggered, "A real COMMIT wire exchange must have been interrupted");
        }
        if (committed) Assert.Equal(Closed, await world.Kinds(receipt));
        else await world.ExpectOpen(receipt);

        var retry = await Close(world.Api);
        Assert.Equal(new TrackingClosureResult(TrackingClosureOutcome.Closed, committed ? 0 : 1, committed ? 1 : 0), retry);
        Assert.Equal(Closed, await world.Kinds(receipt));
        Assert.Equal("DeadLetter|reconciliation_closed|0", await world.State(receipt));
    }

    [Fact]
    public async Task MigrationKeepsParkedWorkRestoresTheOriginalGuardsAndRefusesToDropClosures()
    {
        var connection = TestDatabase.ConnectionString();
        var schema = "g9_closure_" + Guid.NewGuid().ToString("N");
        var scoped = new NpgsqlConnectionStringBuilder(connection) { SearchPath = schema + ",public" }.ConnectionString;
        await Scalar(connection, $"CREATE SCHEMA \"{schema}\"");
        try
        {
            await using var db = Context(scoped);
            var previous = db.Database.GetMigrations().TakeWhile(x => x != Migration).Last();
            await db.Database.MigrateAsync(previous);
            var definition = $"""
                SELECT (SELECT string_agg(pg_get_functiondef(p.oid), E'\n' ORDER BY p.proname)
                        FROM pg_proc p WHERE p.pronamespace='{schema}'::regnamespace AND p.proname IN
                            ('m9_guard_work_item','m9_log_work_transition','m9_assert_processing_effect'))
                    || (SELECT string_agg(p.proacl::text, ';' ORDER BY p.proname)
                        FROM pg_proc p WHERE p.pronamespace='{schema}'::regnamespace AND p.proacl IS NOT NULL
                            AND p.proname LIKE 'm9%')
                    || (SELECT string_agg(conname||pg_get_constraintdef(oid), ';' ORDER BY conname)
                        FROM pg_constraint WHERE conrelid='{schema}.tracking_work_attempt_events'::regclass)
                    || (SELECT string_agg(indexdef, ';' ORDER BY indexname) FROM pg_indexes
                        WHERE schemaname='{schema}' AND tablename='tracking_work_attempt_events')
                """;
            var original = (string)(await Scalar(scoped, definition))!;
            using var factory = new ReferenceDataHttpTests.ApiFactory(scoped);
            var fixture = await ReferenceDataHttpTests.Setup(factory, migrateToHead: false);
            using var admin = fixture.Admin;
            using var manager = fixture.Manager;
            using var analyst = fixture.Analyst;
            var source = await G9Support.NewSource(factory, fixture.A, "g9_closeup");
            var receipt = await TrackingWorkerG9AuthorizationTests.ParkedReceipt(factory, fixture.A, source, "g9-closeup");

            await db.Database.MigrateAsync(Migration);
            Assert.NotEqual(original, await Scalar(scoped, definition));
            // Without closures the downgrade is clean and restores the previous definitions exactly.
            await db.Database.MigrateAsync(previous);
            Assert.Equal(original, await Scalar(scoped, definition));
            await db.Database.MigrateAsync(Migration);

            using (var closed = await ReferenceDataHttpTests.Send(manager, HttpMethod.Post,
                "/api/v1/organizations/" + fixture.A + "/tracking-work/reconciliation-closures",
                new { items = new[] { new { receiptId = receipt, redriveGeneration = 0 } }, reason = Reason }))
                Assert.Equal(HttpStatusCode.OK, closed.StatusCode);
            var refused = await Assert.ThrowsAsync<PostgresException>(() => db.Database.MigrateAsync(previous));
            Assert.Contains("closure evidence prevents downgrade", refused.MessageText);
            Assert.Contains(Migration, await db.Database.GetAppliedMigrationsAsync());
            Assert.Equal(1L, await Scalar(scoped,
                "SELECT count(*) FROM tracking_work_attempt_events WHERE event_kind='ReconciliationClosed'"));
        }
        finally
        {
            await Scalar(connection, $"DROP SCHEMA \"{schema}\" CASCADE");
        }
    }
}
