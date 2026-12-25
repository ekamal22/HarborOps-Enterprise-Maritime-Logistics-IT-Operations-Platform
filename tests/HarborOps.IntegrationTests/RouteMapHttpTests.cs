using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using HarborOps.Api.Audit;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Maritime;
using HarborOps.Infrastructure.Organizations;
using HarborOps.Infrastructure.Persistence;
using HarborOps.Infrastructure.References;
using HarborOps.Infrastructure.Shipments;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

/// <summary>
/// Route map verification against real PostgreSQL. Every HTTP request in these tests is served
/// by an API host that connects with the restricted harborops_api login.
/// </summary>
public sealed class RouteMapHttpTests
{
    private static string Root(Guid org) => "/api/v1/organizations/" + org;
    private static string Map(Guid org) => Root(org) + "/route-map";

    private sealed class Harness : IDisposable
    {
        public required string Admin { get; init; }
        public required string Api { get; init; }
        public required ReferenceDataHttpTests.ApiFactory AdminFactory { get; init; }
        public required ReferenceDataHttpTests.ApiFactory ApiHost { get; init; }
        public required ReferenceDataHttpTests.Fixture Fixture { get; init; }
        public required HttpClient Manager { get; init; }
        public required HttpClient Analyst { get; init; }
        public required HttpClient Administrator { get; init; }

        public HttpClient Client() => ApiHost.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true });

        public async Task<HttpClient> SignIn(string email, Guid? organization = null)
        {
            var client = Client();
            await ReferenceDataHttpTests.Login(client, email);
            if (organization.HasValue) await ReferenceDataHttpTests.Select(client, organization.Value);
            return client;
        }

        public void Dispose()
        {
            // Integration tests share one database, and the M14 downgrade guard refuses to discard
            // recorded coordinates. Clear them so later downgrade tests are not affected.
            using (var db = Context(Admin))
                db.Database.ExecuteSqlRaw(
                    "UPDATE ports SET latitude = NULL, longitude = NULL WHERE latitude IS NOT NULL");
            Manager.Dispose(); Analyst.Dispose(); Administrator.Dispose();
            Fixture.Manager.Dispose(); Fixture.Analyst.Dispose(); Fixture.Admin.Dispose();
            ApiHost.Dispose(); AdminFactory.Dispose();
        }
    }

    private static async Task<Harness> Start()
    {
        var admin = TestDatabase.ConnectionString();
        var adminFactory = new ReferenceDataHttpTests.ApiFactory(admin);
        var fixture = await ReferenceDataHttpTests.Setup(adminFactory);
        var secret = "api-" + Guid.NewGuid().ToString("N");
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AuditRoles:ApiPassword"] = secret,
            ["AuditRoles:WorkerPassword"] = "worker-" + Guid.NewGuid().ToString("N")
        }).Build();
        await using (var db = Context(admin))
            await AuditRoleProvisioner.ProvisionAsync(db, configuration, CancellationToken.None);
        var api = new NpgsqlConnectionStringBuilder(admin) { Username = "harborops_api", Password = secret }.ConnectionString;
        var apiHost = new ReferenceDataHttpTests.ApiFactory(api);
        var harness = new Harness
        {
            Admin = admin, Api = api, AdminFactory = adminFactory, ApiHost = apiHost, Fixture = fixture,
            Manager = apiHost.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true }),
            Analyst = apiHost.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true }),
            Administrator = apiHost.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = true })
        };
        foreach (var (client, email) in new[] { (harness.Manager, fixture.ManagerEmail),
            (harness.Analyst, fixture.AnalystEmail), (harness.Administrator, fixture.AdminEmail) })
        {
            await ReferenceDataHttpTests.Login(client, email);
            await ReferenceDataHttpTests.Select(client, fixture.A);
        }
        return harness;
    }

    private static HarborOpsDbContext Context(string connection) =>
        new(new DbContextOptionsBuilder<HarborOpsDbContext>().UseNpgsql(connection).Options);

    private static async Task<JsonElement> Created(HttpClient client, string route, object body)
    {
        using var response = await ReferenceDataHttpTests.Send(client, HttpMethod.Post, route, body);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }
    private static async Task<Guid> Create(HttpClient client, string route, object body) =>
        (await Created(client, route, body)).GetProperty("id").GetGuid();

    private static async Task<HttpStatusCode> Status(HttpClient client, HttpMethod method, string route, object body)
    {
        using var response = await ReferenceDataHttpTests.Send(client, method, route, body);
        return response.StatusCode;
    }

    private static async Task<JsonElement> Read(HttpClient client, Guid org)
    {
        using var response = await client.GetAsync(Map(org));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString());
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }

    private static async Task<(HttpStatusCode Status, string Code, string Body)> Refused(HttpClient client, string url)
    {
        using var response = await client.GetAsync(url);
        var body = await response.Content.ReadAsStringAsync();
        var code = body.Length == 0 ? "" : JsonSerializer.Deserialize<JsonElement>(body).GetProperty("code").GetString()!;
        Assert.DoesNotContain("\"ports\"", body);
        return (response.StatusCode, code, body);
    }

    private static string[] Codes(JsonElement map, string collection) =>
        map.GetProperty(collection).EnumerateArray().Select(x => x.GetProperty("referenceCode").GetString()!)
            .Order(StringComparer.Ordinal).ToArray();
    private static JsonElement Row(JsonElement map, string collection, string code) =>
        map.GetProperty(collection).EnumerateArray().Single(x => x.GetProperty("referenceCode").GetString() == code);
    private static string[] Properties(JsonElement value) =>
        value.EnumerateObject().Select(x => x.Name).Order(StringComparer.Ordinal).ToArray();

    private sealed record Seeded(Guid North, Guid South, Guid Unknown, Guid Vessel);

    private static async Task<Seeded> Seed(HttpClient manager, Guid org, string tag)
    {
        var root = Root(org);
        var north = await Create(manager, root + "/ports", new { referenceCode = tag + "-NORTH",
            name = "Synthetic " + tag + " North", countryCode = "TR", latitude = 41.015137m, longitude = 28.97953m });
        var south = await Create(manager, root + "/ports", new { referenceCode = tag + "-SOUTH",
            name = "Synthetic " + tag + " South", countryCode = "US", latitude = 0, longitude = 0 });
        var unknown = await Create(manager, root + "/ports", new { referenceCode = tag + "-NOWHERE",
            name = "Synthetic " + tag + " Unplaced", countryCode = "US" });
        var vessel = await Create(manager, root + "/vessels",
            new { referenceCode = tag + "-VESSEL", name = "Synthetic " + tag + " Vessel" });
        await Create(manager, root + "/voyages", new { referenceCode = tag + "-VOY", vesselId = vessel,
            originPortId = north, destinationPortId = south,
            plannedDepartureAtUtc = "2026-11-01T22:00:00Z", plannedArrivalAtUtc = "2026-11-05T06:00:00Z" });
        await Create(manager, root + "/shipments", new { referenceCode = tag + "-SHP",
            originPortId = north, destinationPortId = unknown });
        return new(north, south, unknown, vessel);
    }

    private static async Task<Guid> AddMember(Harness harness, string role, string email, Guid org, string adminEmail)
    {
        await using var scope = harness.AdminFactory.Services.CreateAsyncScope();
        var identities = scope.ServiceProvider.GetRequiredService<IdentityStore>();
        var organizations = scope.ServiceProvider.GetRequiredService<OrganizationStore>();
        var actor = (await identities.LoginAsync(adminEmail, ReferenceDataHttpTests.Password, "m14", CancellationToken.None))!;
        Assert.NotNull((await organizations.SelectAsync(actor.UserId, actor.SessionId, org, CancellationToken.None)).Value);
        var member = (await identities.LoginAsync(email, ReferenceDataHttpTests.Password, "m14", CancellationToken.None))!.UserId;
        Assert.NotNull((await organizations.PutMemberAsync(actor.UserId, actor.SessionId, org, member, role,
            "Active", null, "m14", CancellationToken.None)).Value);
        return member;
    }

    private static async Task<string> Provision(Harness harness, string label)
    {
        await using var scope = harness.AdminFactory.Services.CreateAsyncScope();
        var email = "m14-" + label + "-" + Guid.NewGuid().ToString("N") + "@example.test";
        await scope.ServiceProvider.GetRequiredService<IdentityStore>().ProvisionAsync(
            email, "Synthetic Map User", ReferenceDataHttpTests.Password, CancellationToken.None);
        return email;
    }

    [Fact]
    public async Task MapReturnsOnlyRecordedPlannedGeographyWithProvenanceAndUnknownPositions()
    {
        using var h = await Start();
        await Seed(h.Manager, h.Fixture.A, "ALPHA");
        foreach (var client in new[] { h.Manager, h.Analyst })
        {
            var map = await Read(client, h.Fixture.A);
            Assert.Equal(new[] { "ports", "routeKind", "shipments", "simulated", "truncated", "voyages" }, Properties(map));
            Assert.Equal("PlannedSchematic", map.GetProperty("routeKind").GetString());
            Assert.True(map.GetProperty("simulated").GetBoolean());
            Assert.Equal(new[] { "ALPHA-NORTH", "ALPHA-NOWHERE", "ALPHA-SOUTH" }, Codes(map, "ports"));
            var north = Row(map, "ports", "ALPHA-NORTH");
            Assert.Equal(41.015137m, north.GetProperty("position").GetProperty("latitude").GetDecimal());
            Assert.Equal(28.97953m, north.GetProperty("position").GetProperty("longitude").GetDecimal());
            Assert.Equal("UserProvided", north.GetProperty("sourceKind").GetString());
            // Zero is a recorded position, a missing coordinate is not.
            var south = Row(map, "ports", "ALPHA-SOUTH").GetProperty("position");
            Assert.Equal(0m, south.GetProperty("latitude").GetDecimal());
            Assert.Equal(JsonValueKind.Null, Row(map, "ports", "ALPHA-NOWHERE").GetProperty("position").ValueKind);
            // The exact member sets exclude vessel positions, actual times and arrival estimates.
            Assert.Equal(new[] { "destinationPortId", "id", "originPortId", "plannedArrivalAtUtc",
                "plannedDepartureAtUtc", "referenceCode", "sourceKind", "voyageStatus" },
                Properties(Row(map, "voyages", "ALPHA-VOY")));
            Assert.Equal(new[] { "destinationPortId", "displayName", "id", "originPortId", "plannedArrivalAtUtc",
                "plannedDepartureAtUtc", "referenceCode", "sourceKind", "workflowStatus" },
                Properties(Row(map, "shipments", "ALPHA-SHP")));
            Assert.Equal(JsonValueKind.Null,
                Row(map, "shipments", "ALPHA-SHP").GetProperty("plannedArrivalAtUtc").ValueKind);
            Assert.Equal("UserProvided", Row(map, "voyages", "ALPHA-VOY").GetProperty("sourceKind").GetString());
            var truncated = map.GetProperty("truncated");
            Assert.False(truncated.GetProperty("ports").GetBoolean() ||
                truncated.GetProperty("voyages").GetBoolean() || truncated.GetProperty("shipments").GetBoolean());
        }
        // Stored provenance is passed through, not overwritten.
        await using (var db = Context(h.Admin))
        {
            db.Ports.Add(new PortReference { Id = Guid.NewGuid(), OrganizationId = h.Fixture.A,
                ReferenceCode = "ALPHA-SYN", Name = "Synthetic Seeded Port", CountryCode = "US",
                SourceKind = "Synthetic", CreatedAtUtc = DateTimeOffset.UtcNow, UpdatedAtUtc = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync();
        }
        Assert.Equal("Synthetic", Row(await Read(h.Analyst, h.Fixture.A), "ports", "ALPHA-SYN")
            .GetProperty("sourceKind").GetString());
    }

    [Fact]
    public async Task OrganizationsNeverSeeEachOthersGeography()
    {
        using var h = await Start();
        var alpha = await Seed(h.Manager, h.Fixture.A, "ALPHA");
        var otherAdmin = h.Fixture.ManagerEmail.Replace("m3-manager-", "m3-adminb-");
        var otherEmail = await Provision(h, "other-manager");
        await AddMember(h, "Manager", otherEmail, h.Fixture.B, otherAdmin);
        using var other = await h.SignIn(otherEmail, h.Fixture.B);
        var bravo = await Seed(other, h.Fixture.B, "BRAVO");

        var mine = await Read(h.Manager, h.Fixture.A);
        var theirs = await Read(other, h.Fixture.B);
        Assert.Equal(new[] { "ALPHA-VOY" }, Codes(mine, "voyages"));
        Assert.Equal(new[] { "BRAVO-VOY" }, Codes(theirs, "voyages"));
        foreach (var secret in new[] { "BRAVO", bravo.North.ToString(), bravo.South.ToString(), bravo.Unknown.ToString() })
            Assert.DoesNotContain(secret, mine.GetRawText());
        foreach (var secret in new[] { "ALPHA", alpha.North.ToString(), alpha.South.ToString(), alpha.Unknown.ToString() })
            Assert.DoesNotContain(secret, theirs.GetRawText());

        foreach (var (client, foreign) in new[] { (h.Manager, h.Fixture.B), (h.Analyst, h.Fixture.B), (other, h.Fixture.A) })
        {
            var refused = await Refused(client, Map(foreign));
            Assert.Equal((HttpStatusCode.NotFound, "resource_not_found"), (refused.Status, refused.Code));
        }
        var absent = await Refused(h.Manager, Map(Guid.NewGuid()));
        Assert.Equal((HttpStatusCode.NotFound, "resource_not_found"), (absent.Status, absent.Code));

        // A foreign port can neither be edited nor attached to this tenant's records.
        Assert.Equal(HttpStatusCode.NotFound, await Status(h.Manager, HttpMethod.Patch,
            Root(h.Fixture.A) + "/ports/" + bravo.North, new { latitude = 1, longitude = 1, expectedVersion = 1 }));
        Assert.Equal(HttpStatusCode.NotFound, await Status(h.Manager, HttpMethod.Post,
            Root(h.Fixture.A) + "/shipments",
            new { referenceCode = "ALPHA-FOREIGN", originPortId = bravo.North, destinationPortId = alpha.South }));
        Assert.Equal(41.015137m, Row(await Read(other, h.Fixture.B), "ports", "BRAVO-NORTH")
            .GetProperty("position").GetProperty("latitude").GetDecimal());
    }

    [Fact]
    public async Task OnlyRolesThatSeeEverySourceRecordMayReadAndRevocationIsImmediate()
    {
        using var h = await Start();
        await Seed(h.Manager, h.Fixture.A, "ALPHA");
        var denied = await Refused(h.Administrator, Map(h.Fixture.A));
        Assert.Equal((HttpStatusCode.Forbidden, "access_denied"), (denied.Status, denied.Code));
        foreach (var role in new[] { "Auditor", "Support" })
        {
            var email = await Provision(h, role.ToLowerInvariant());
            await AddMember(h, role, email, h.Fixture.A, h.Fixture.AdminEmail);
            using var client = await h.SignIn(email, h.Fixture.A);
            var refused = await Refused(client, Map(h.Fixture.A));
            Assert.Equal((HttpStatusCode.Forbidden, "access_denied"), (refused.Status, refused.Code));
        }

        var revokedEmail = await Provision(h, "revoked");
        var revokedId = await AddMember(h, "Analyst", revokedEmail, h.Fixture.A, h.Fixture.AdminEmail);
        using var revoked = await h.SignIn(revokedEmail);
        var unselected = await Refused(revoked, Map(h.Fixture.A));
        Assert.Equal((HttpStatusCode.Conflict, "organization_selection_required"), (unselected.Status, unselected.Code));
        await ReferenceDataHttpTests.Select(revoked, h.Fixture.A);
        await Read(revoked, h.Fixture.A);
        await using (var db = Context(h.Admin))
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE organization_memberships SET status='Removed', version=version+1 WHERE user_id={revokedId}");
        var after = await Refused(revoked, Map(h.Fixture.A));
        Assert.Equal(HttpStatusCode.Forbidden, after.Status);

        using var logout = await h.SignIn(h.Fixture.AnalystEmail, h.Fixture.A);
        using (var done = await ReferenceDataHttpTests.Send(logout, HttpMethod.Post, "/api/v1/auth/logout"))
            Assert.True(done.IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Refused(logout, Map(h.Fixture.A))).Status);
        using var anonymous = h.Client();
        Assert.Equal(HttpStatusCode.Unauthorized, (await Refused(anonymous, Map(h.Fixture.A))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Refused(h.Manager, Map(h.Fixture.A) + "?limit=1")).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await Refused(h.Manager, Map(Guid.Empty))).Status);
    }

    [Fact]
    public async Task CancelledAndArchivedRecordsAreNotDrawnAndArchivedEndpointsRemainDescribed()
    {
        using var h = await Start();
        var seed = await Seed(h.Manager, h.Fixture.A, "ALPHA");
        var root = Root(h.Fixture.A);
        var cancelled = await Create(h.Manager, root + "/voyages", new { referenceCode = "ALPHA-CANCEL",
            vesselId = seed.Vessel, originPortId = seed.North, destinationPortId = seed.South });
        Assert.Equal(HttpStatusCode.OK, await Status(h.Manager, HttpMethod.Patch, root + "/voyages/" + cancelled,
            new { voyageStatus = "Cancelled", expectedVersion = 1 }));
        var archived = await Create(h.Manager, root + "/voyages", new { referenceCode = "ALPHA-ARCHIVE",
            vesselId = seed.Vessel, originPortId = seed.North, destinationPortId = seed.South });
        Assert.Equal(HttpStatusCode.NoContent, await Status(h.Manager, HttpMethod.Delete, root + "/voyages/" + archived,
            new { expectedVersion = 1 }));
        var dropped = await Create(h.Manager, root + "/shipments", new { referenceCode = "ALPHA-DROPPED",
            originPortId = seed.North, destinationPortId = seed.South });
        Assert.Equal(HttpStatusCode.OK, await Status(h.Manager, HttpMethod.Patch, root + "/shipments/" + dropped,
            new { workflowStatus = "Cancelled", expectedVersion = 1 }));
        var shelved = await Create(h.Manager, root + "/shipments", new { referenceCode = "ALPHA-SHELVED",
            originPortId = seed.North, destinationPortId = seed.South });
        Assert.Equal(HttpStatusCode.NoContent, await Status(h.Manager, HttpMethod.Delete, root + "/shipments/" + shelved,
            new { expectedVersion = 1 }));
        var idle = await Create(h.Manager, root + "/ports",
            new { referenceCode = "ALPHA-IDLE", name = "Synthetic Idle", countryCode = "US" });
        foreach (var port in new[] { idle, seed.South })
            Assert.Equal(HttpStatusCode.NoContent, await Status(h.Manager, HttpMethod.Delete, root + "/ports/" + port,
                new { expectedVersion = 1 }));

        var map = await Read(h.Analyst, h.Fixture.A);
        Assert.Equal(new[] { "ALPHA-VOY" }, Codes(map, "voyages"));
        Assert.Equal(new[] { "ALPHA-SHP" }, Codes(map, "shipments"));
        Assert.Equal(new[] { "ALPHA-NORTH", "ALPHA-NOWHERE", "ALPHA-SOUTH" }, Codes(map, "ports"));
        Assert.Equal("Archived", Row(map, "ports", "ALPHA-SOUTH").GetProperty("status").GetString());
    }

    [Fact]
    public async Task CoordinateWritesAreValidatedRestrictedToManagersAndAudited()
    {
        using var h = await Start();
        var root = Root(h.Fixture.A) + "/ports";
        object Body(object? latitude, object? longitude) =>
            new { referenceCode = "GEO-BAD", name = "Synthetic Bad", countryCode = "US", latitude, longitude };
        foreach (var body in new[] { Body(1, null), Body(null, 1), Body(90.000001m, 0), Body(0, -180.000001m),
            Body(0.0000001m, 0), Body("41", "29"), Body(true, false),
            new { referenceCode = "GEO-BAD", name = "Synthetic Bad", countryCode = "US", latitude = 1 } })
            Assert.Equal(HttpStatusCode.BadRequest, await Status(h.Manager, HttpMethod.Post, root, body));
        Assert.Equal(HttpStatusCode.BadRequest, await Status(h.Manager, HttpMethod.Post, Root(h.Fixture.A) + "/vessels",
            new { referenceCode = "GEO-VES", name = "Synthetic", latitude = 1, longitude = 1 }));

        var created = await Created(h.Manager, root, new
            { referenceCode = "GEO-OK", name = "Synthetic Ok", countryCode = "US" });
        var id = created.GetProperty("id").GetGuid();
        Assert.Equal(JsonValueKind.Null, created.GetProperty("latitude").ValueKind);
        var url = root + "/" + id;
        Assert.Equal(HttpStatusCode.Forbidden, await Status(h.Analyst, HttpMethod.Patch, url,
            new { latitude = 1, longitude = 2, expectedVersion = 1 }));
        Assert.Equal(HttpStatusCode.BadRequest, await Status(h.Manager, HttpMethod.Patch, url,
            new { latitude = 1, expectedVersion = 1 }));
        Assert.Equal(HttpStatusCode.OK, await Status(h.Manager, HttpMethod.Patch, url,
            new { latitude = -33.5m, longitude = 151.25m, expectedVersion = 1 }));
        // An unrelated edit keeps the recorded pair.
        Assert.Equal(HttpStatusCode.OK, await Status(h.Manager, HttpMethod.Patch, url,
            new { name = "Synthetic Renamed", expectedVersion = 2 }));
        var position = Row(await Read(h.Manager, h.Fixture.A), "ports", "GEO-OK").GetProperty("position");
        Assert.Equal((-33.5m, 151.25m), (position.GetProperty("latitude").GetDecimal(),
            position.GetProperty("longitude").GetDecimal()));
        Assert.Equal(HttpStatusCode.Conflict, await Status(h.Manager, HttpMethod.Patch, url,
            new { latitude = 1, longitude = 2, expectedVersion = 1 }));
        Assert.Equal(HttpStatusCode.OK, await Status(h.Manager, HttpMethod.Patch, url,
            new { latitude = (decimal?)null, longitude = (decimal?)null, expectedVersion = 3 }));
        Assert.Equal(JsonValueKind.Null,
            Row(await Read(h.Manager, h.Fixture.A), "ports", "GEO-OK").GetProperty("position").ValueKind);

        await using var db = Context(h.Admin);
        var events = await db.Database.SqlQuery<int>(
            $"SELECT count(*)::int AS \"Value\" FROM audit_entries WHERE resource_id = {id}").SingleAsync();
        Assert.Equal(4, events);
        // Each update names exactly the columns that changed; coordinate values are never stored.
        var metadata = await db.Database.SqlQuery<string>($"""
            SELECT metadata::text AS "Value" FROM audit_entries
            WHERE resource_id = {id} AND metadata->>'operation' = 'update' ORDER BY occurred_at_utc
            """).ToListAsync();
        Assert.Equal(new[] { "latitude,longitude", "name", "latitude,longitude" }, metadata.Select(text =>
        {
            using var document = JsonDocument.Parse(text);
            return string.Join(",", document.RootElement.GetProperty("changedFields").EnumerateArray()
                .Select(field => field.GetString()));
        }));
        Assert.All(metadata, text =>
        {
            Assert.DoesNotContain("33.5", text, StringComparison.Ordinal);
            Assert.DoesNotContain("151.25", text, StringComparison.Ordinal);
        });
    }

    [Fact]
    public async Task DatabaseRefusesPartialOrOutOfRangePairsFromTheRestrictedRole()
    {
        using var h = await Start();
        var seed = await Seed(h.Manager, h.Fixture.A, "ALPHA");
        await using var direct = new NpgsqlConnection(h.Api);
        await direct.OpenAsync();
        foreach (var assignment in new[] { "latitude = 1, longitude = NULL", "latitude = NULL, longitude = 1",
            "latitude = 90.5, longitude = 0", "latitude = 0, longitude = 180.5", "latitude = 'NaN', longitude = 0" })
        {
            await using var update = new NpgsqlCommand($"UPDATE ports SET {assignment} WHERE id = @id", direct);
            update.Parameters.AddWithValue("id", seed.North);
            var error = await Assert.ThrowsAsync<PostgresException>(() => update.ExecuteNonQueryAsync());
            Assert.Equal(("23514", "CK_ports_coordinates"), (error.SqlState, error.ConstraintName));
        }
        await using var alter = new NpgsqlCommand("ALTER TABLE ports DROP CONSTRAINT \"CK_ports_coordinates\"", direct);
        Assert.Equal("42501", (await Assert.ThrowsAsync<PostgresException>(() => alter.ExecuteNonQueryAsync())).SqlState);
    }

    [Fact]
    public async Task LimitsAreReportedAndRouteEndpointsBeyondTheCapAreStillDescribed()
    {
        using var h = await Start();
        var now = DateTimeOffset.UtcNow;
        var org = h.Fixture.A;
        await using (var db = Context(h.Admin))
        {
            PortReference Port(string code) => new() { Id = Guid.NewGuid(), OrganizationId = org,
                ReferenceCode = code, Name = "Synthetic " + code, CountryCode = "US",
                SourceKind = "Synthetic", CreatedAtUtc = now, UpdatedAtUtc = now };
            var ports = Enumerable.Range(0, 500).Select(i => Port("BULK-" + i.ToString("D4"))).ToList();
            var last = Port("ZZZ-LAST");
            db.Ports.AddRange(ports);
            db.Ports.Add(last);
            await db.SaveChangesAsync();
            var user = await db.AuthUsers.AsNoTracking().SingleAsync(x =>
                x.NormalizedEmail == IdentityStore.NormalizeEmail(h.Fixture.ManagerEmail));
            db.Shipments.AddRange(Enumerable.Range(0, 201).Select(i => new ShipmentRecord
            {
                Id = Guid.NewGuid(), OrganizationId = org, ReferenceCode = "BULK-S" + i.ToString("D4"),
                OriginPortId = ports[0].Id, DestinationPortId = i == 0 ? last.Id : ports[1].Id,
                WorkflowStatus = "Draft", RecordStatus = "Active", SourceKind = "Synthetic", Version = 1,
                CreatedAtUtc = now, UpdatedAtUtc = now, ChangedByUserId = user.Id
            }));
            var vessel = new VesselReference { Id = Guid.NewGuid(), OrganizationId = org,
                ReferenceCode = "BULK-VESSEL", Name = "Synthetic Bulk Vessel", SourceKind = "Synthetic",
                CreatedAtUtc = now, UpdatedAtUtc = now };
            db.Vessels.Add(vessel);
            db.Voyages.AddRange(Enumerable.Range(0, 201).Select(i => new VoyageRecord
            {
                Id = Guid.NewGuid(), OrganizationId = org, ReferenceCode = "BULK-V" + i.ToString("D4"),
                VesselId = vessel.Id, OriginPortId = ports[0].Id, DestinationPortId = ports[1].Id,
                SourceKind = "Synthetic", CreatedAtUtc = now, UpdatedAtUtc = now
            }));
            await db.SaveChangesAsync();
        }
        var map = await Read(h.Manager, org);
        Assert.True(map.GetProperty("truncated").GetProperty("ports").GetBoolean());
        Assert.True(map.GetProperty("truncated").GetProperty("shipments").GetBoolean());
        Assert.True(map.GetProperty("truncated").GetProperty("voyages").GetBoolean());
        Assert.Equal(200, map.GetProperty("voyages").GetArrayLength());
        Assert.Equal(200, map.GetProperty("shipments").GetArrayLength());
        Assert.Equal(501, map.GetProperty("ports").GetArrayLength());
        Assert.Contains("ZZZ-LAST", Codes(map, "ports"));
    }

    [Fact]
    public async Task UpgradeAddsUnknownCoordinatesAndDowngradeNeverDiscardsRecordedOnes()
    {
        const string before = "20261118190000_M18IncidentLifecycle";
        var schema = "m14_upgrade_" + Guid.NewGuid().ToString("N");
        var scoped = M10UpgradeTests.Scoped(schema);
        await using var admin = new NpgsqlConnection(TestDatabase.ConnectionString());
        await admin.OpenAsync();
        await using (var create = new NpgsqlCommand($"CREATE SCHEMA \"{schema}\"", admin))
            await create.ExecuteNonQueryAsync();
        try
        {
            await using var db = Context(scoped);
            await db.Database.MigrateAsync(before);
            var org = Guid.NewGuid();
            var port = Guid.NewGuid();
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO organizations (id, slug, display_name, status, version, created_at_utc, updated_at_utc)
                VALUES ({org}, {"m14-" + org.ToString("N")[..10]}, 'Synthetic Upgrade', 'Active', 1, now(), now())
                """);
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO ports (id, organization_id, reference_code, name, country_code, status, source_kind,
                    version, created_at_utc, updated_at_utc)
                VALUES ({port}, {org}, 'OLD-PORT', 'Synthetic Old', 'US', 'Active', 'UserProvided', 7, now(), now())
                """);
            await using var direct = new NpgsqlConnection(scoped);
            await direct.OpenAsync();
            async Task<string> Text(string sql)
            {
                await using var command = new NpgsqlCommand(sql, direct);
                return (string)(await command.ExecuteScalarAsync())!;
            }
            async Task Execute(string sql)
            {
                await using var command = new NpgsqlCommand(sql, direct);
                await command.ExecuteNonQueryAsync();
            }
            Task<string> Capture() => Text("SELECT pg_get_functiondef('m16_audit_capture()'::regprocedure)");
            Task<string> Security() => Text("""
                SELECT concat_ws('|', proowner::regrole::text, coalesce(proacl::text, ''), prosecdef::text,
                    coalesce(proconfig::text, ''))
                FROM pg_proc WHERE oid = 'm16_audit_capture()'::regprocedure
                """);
            const string previousFields = "WHEN 'ports' THEN ARRAY['name','code','status']";
            const string widenedFields = "WHEN 'ports' THEN ARRAY['name','code','status','latitude','longitude']";
            var original = await Capture();
            var security = await Security();
            Assert.Equal(2, original.Split(previousFields).Length);

            await db.Database.MigrateAsync();
            Assert.Equal(original.Replace(previousFields, widenedFields), await Capture());
            Assert.Equal(security, await Security());
            var upgraded = await db.Ports.AsNoTracking().SingleAsync(x => x.Id == port);
            Assert.Null(upgraded.Latitude);
            Assert.Null(upgraded.Longitude);
            Assert.Equal(7, upgraded.Version);
            foreach (var pair in new[] { "latitude = 1, longitude = NULL", "latitude = 90.5, longitude = 0" })
                Assert.Equal("23514", (await Assert.ThrowsAsync<PostgresException>(
                    () => Execute($"UPDATE ports SET {pair} WHERE id = '{port}'"))).SqlState);
            await Execute($"UPDATE ports SET latitude = 1, longitude = 2 WHERE id = '{port}'");
            var refused = await Assert.ThrowsAsync<PostgresException>(() => db.Database.MigrateAsync(before));
            Assert.Contains("would discard recorded port coordinates", refused.MessageText);
            Assert.Equal(1m, (await db.Ports.AsNoTracking().SingleAsync(x => x.Id == port)).Latitude);
            await Execute($"UPDATE ports SET latitude = NULL, longitude = NULL WHERE id = '{port}'");

            // A coordinate written while the downgrade starts is waited for and then refuses it.
            await using (var writer = new NpgsqlConnection(scoped))
            {
                await writer.OpenAsync();
                await using var pending = await writer.BeginTransactionAsync();
                await using (var write = new NpgsqlCommand(
                    $"UPDATE ports SET latitude = 3, longitude = 4 WHERE id = '{port}'", writer, pending))
                    await write.ExecuteNonQueryAsync();
                var downgrade = Task.Run(() => db.Database.MigrateAsync(before));
                var waiting = "0";
                for (var attempt = 0; attempt < 200 && waiting == "0" && !downgrade.IsCompleted; attempt++)
                {
                    await Task.Delay(50);
                    waiting = await Text($"""
                        SELECT count(*)::text FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
                        JOIN pg_namespace n ON n.oid = c.relnamespace
                        WHERE n.nspname = '{schema}' AND c.relname = 'ports' AND NOT l.granted
                        """);
                }
                Assert.NotEqual("0", waiting);
                await pending.CommitAsync();
                var late = await Assert.ThrowsAsync<PostgresException>(() => downgrade);
                Assert.Contains("would discard recorded port coordinates", late.MessageText);
            }
            Assert.Equal("3.000000", await Text($"SELECT latitude::text FROM ports WHERE id = '{port}'"));
            await Execute($"UPDATE ports SET latitude = NULL, longitude = NULL WHERE id = '{port}'");

            await db.Database.MigrateAsync(before);
            Assert.DoesNotContain("20261224120000_M14PortCoordinates", await db.Database.GetAppliedMigrationsAsync());
            Assert.Equal(original, await Capture());
            Assert.Equal(security, await Security());

            // A capture definition other than the expected one stops the migration and changes nothing.
            var unexpected = original.Replace(previousFields, "WHEN 'ports' THEN ARRAY['name','status']");
            await Execute(unexpected);
            var stopped = await Assert.ThrowsAsync<PostgresException>(() => db.Database.MigrateAsync());
            Assert.Contains("unexpected audit capture definition", stopped.MessageText);
            Assert.Equal(unexpected, await Capture());
            Assert.Equal("0", await Text($"""
                SELECT count(*)::text FROM information_schema.columns
                WHERE table_schema = '{schema}' AND table_name = 'ports' AND column_name = 'latitude'
                """));
            Assert.DoesNotContain("20261224120000_M14PortCoordinates", await db.Database.GetAppliedMigrationsAsync());
        }
        finally
        {
            await using var drop = new NpgsqlCommand($"DROP SCHEMA \"{schema}\" CASCADE", admin);
            await drop.ExecuteNonQueryAsync();
        }
    }
}
