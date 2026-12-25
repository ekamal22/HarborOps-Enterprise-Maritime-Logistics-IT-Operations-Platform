using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Organizations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

// M20-02: cross-cutting permission, object scope, CSRF, malformed input and export checks over
// every registered route. The sweeps send requests through the restricted harborops_api role.
public sealed class M20PermissionInjectionTests
{
    // Role letters: A analyst, M manager, S support, D administrator, U auditor.
    private sealed record Route(string Method, string Path, string Allowed, Func<Seed, object?>? Body = null);

    private static readonly string[] Roles = ["analyst", "manager", "support", "admin", "auditor"];
    private const string Letters = "AMSDU";
    private const string Organization = "/api/v1/organizations/{organizationId}";

    private static readonly string[] PublicRoutes =
    [
        "GET /api/v1/auth/csrf", "POST /api/v1/auth/login", "GET /api/v1/system/baseline",
        "GET /health/live", "GET /health/ready",
        // Authenticated by source credential, not by a browser session; covered below.
        "POST /integrations/v1/tracking-events"
    ];

    private static readonly Route[] SessionRoutes =
    [
        new("GET", "/api/v1/auth/session", ""),
        new("GET", "/api/v1/auth/session/guard", ""),
        new("POST", "/api/v1/auth/logout", ""),
        new("POST", "/api/v1/auth/logout-all", ""),
        new("POST", "/api/v1/auth/account/disable-self", "", _ => new { password = "not-the-password" }),
        new("GET", "/api/v1/me/organizations", ""),
        new("GET", "/api/v1/me/organization-context", ""),
        new("PUT", "/api/v1/auth/session/organization", "", s => new { organizationId = s.A }),
        new("DELETE", "/api/v1/auth/session/organization", "")
    ];

    private static readonly Route[] OrganizationRoutes = Build();

    private static Route[] Build()
    {
        var routes = new List<Route>();
        void Add(string method, string suffix, string allowed, Func<Seed, object?>? body = null) =>
            routes.Add(new(method, Organization + suffix, allowed, body));

        Add("GET", "", "AMSDU");
        Add("PATCH", "", "D", _ => new { displayName = "Renamed by probe", expectedVersion = 1 });
        Add("GET", "/memberships", "D");
        Add("GET", "/memberships/{userId}", "D");
        Add("PUT", "/memberships/{userId}", "D",
            _ => new { role = "Administrator", status = "Active", expectedVersion = 1 });
        Add("DELETE", "/memberships/{userId}", "D", _ => new { expectedVersion = 1 });

        foreach (var (name, id) in new[] { ("ports", "portId"), ("vessels", "vesselId") })
        {
            Add("GET", "/" + name, "AM");
            Add("GET", "/" + name + "/{" + id + "}", "AM");
            Add("POST", "/" + name, "M", _ => name == "ports"
                ? new { referenceCode = "PROBE-P", name = "Probe", countryCode = "US" }
                : (object)new { referenceCode = "PROBE-V", name = "Probe" });
            Add("PATCH", "/" + name + "/{" + id + "}", "M", _ => new { name = "Probe rename", expectedVersion = 1 });
            Add("DELETE", "/" + name + "/{" + id + "}", "M", _ => new { expectedVersion = 1 });
        }
        foreach (var (name, id) in new[] { ("voyages", "voyageId"), ("containers", "containerId") })
        {
            Add("GET", "/" + name, "AM");
            Add("GET", "/" + name + "/{" + id + "}", "AM");
            Add("POST", "/" + name, "M", s => name == "voyages"
                ? new
                {
                    referenceCode = "PROBE-VOY", vesselId = s.Id("vesselId"), originPortId = s.Id("portId"),
                    destinationPortId = s.Id("otherPortId"), plannedDepartureAtUtc = "2027-01-01T00:00:00Z",
                    plannedArrivalAtUtc = "2027-01-02T00:00:00Z"
                }
                : (object)new
                {
                    referenceCode = "PROBE-BOX", identifierKind = "Synthetic",
                    containerIdentifier = "SYN-BOX-PROBE1", equipmentType = "Dry20"
                });
            Add("PATCH", "/" + name + "/{" + id + "}", "M", _ => new { recordStatus = "Active", expectedVersion = 1 });
            Add("DELETE", "/" + name + "/{" + id + "}", "M", _ => new { expectedVersion = 1 });
        }

        Add("GET", "/shipments", "AMU");
        Add("GET", "/shipments/{shipmentId}", "AMU");
        Add("GET", "/shipments/{shipmentId}/status-changes", "AMU");
        Add("POST", "/shipments", "AM", s => new
        { referenceCode = "PROBE-SHP", originPortId = s.Id("portId"), destinationPortId = s.Id("otherPortId") });
        Add("PATCH", "/shipments/{shipmentId}", "AM", _ => new { displayName = "Probe rename", expectedVersion = 1 });
        Add("DELETE", "/shipments/{shipmentId}", "AM", _ => new { expectedVersion = 1 });
        Add("GET", "/shipments/search", "AMU");
        Add("GET", "/exports/shipments", "AM");

        foreach (var (name, key) in new[] { ("container-assignments", "containerId"), ("voyage-assignments", "voyageId") })
        {
            var path = "/shipments/{shipmentId}/" + name;
            var item = key == "containerId" ? "/{containerAssignmentId}" : "/{voyageAssignmentId}";
            Add("GET", path, "AMU");
            Add("GET", path + item, "AMU");
            Add("POST", path, "AM", s => key == "containerId"
                ? new { containerId = s.Id(key), startsAtUtc = "2040-01-01T00:00:00Z" }
                : (object)new { voyageId = s.Id(key), startsAtUtc = "2040-01-01T00:00:00Z" });
            Add("PATCH", path + item, "AM", _ => new { expectedVersion = 1, endsAtUtc = "2041-01-01T00:00:00Z" });
        }

        Add("GET", "/shipments/{shipmentId}/events", "AMU");
        Add("GET", "/shipments/{shipmentId}/tracking-projection", "AMU");
        Add("POST", "/shipments/{shipmentId}/tracking-projection/rebuild", "M");
        Add("POST", "/shipments/{shipmentId}/tracking-corrections", "M", _ => new
        { targetReceiptId = Guid.NewGuid(), expectedGeneration = 0, reason = "Synthetic probe reason" });

        Add("GET", "/tracking-work", "AMU");
        Add("GET", "/tracking-work/{receiptId}", "AMU");
        Add("POST", "/tracking-work/{receiptId}/redrive", "M", _ => new { reason = "Synthetic probe reason" });

        Add("GET", "/shipments/{shipmentId}/exceptions", "AMU");
        Add("GET", "/exceptions", "AMU");
        Add("GET", "/exceptions/{exceptionId}", "AMU");
        Add("GET", "/exceptions/{exceptionId}/history", "AMU");
        Add("POST", "/shipments/{shipmentId}/exceptions/evaluate", "M");
        Add("PATCH", "/exceptions/{exceptionId}", "M", _ => new
        { action = "Acknowledge", expectedVersion = 1, reason = "Synthetic probe reason" });

        Add("GET", "/notifications", "AMU");
        Add("GET", "/notifications/unread-count", "AMU");
        Add("GET", "/notifications/{notificationId}", "AMU");
        Add("PATCH", "/notifications/{notificationId}", "AMU", _ => new { action = "MarkRead", expectedVersion = 1 });

        Add("GET", "/analytics/catalog", "AM");
        Add("GET", "/analytics/overview", "AM");
        Add("GET", "/analytics/reports/{reportId}/members", "AM");
        Add("GET", "/analytics/grants", "D");
        Add("PUT", "/analytics/grants/{targetId}", "D", _ => new { enabled = true });

        Add("GET", "/audit-events", "U");
        Add("GET", "/audit-events/{auditId}", "U");

        const string incident = "/incidents/{incidentId}";
        Add("GET", "/incidents", "MSD");
        Add("GET", incident, "SD");
        Add("GET", "/incidents/m17-prefill", "MSD");
        Add("POST", "/incidents", "MSD", _ => M18World.NewIncident());
        Add("POST", incident + "/transitions", "SD",
            _ => new { expectedVersion = 1, toState = "Triaged", reasonCode = "triage_started" });
        Add("POST", incident + "/reopen", "SD",
            _ => new { expectedVersion = 1, toState = "Investigating", reasonCode = "recurrence" });
        Add("PATCH", incident + "/impact", "MSD",
            _ => new { expectedVersion = 1, impactCode = "reduced_capacity", reasonCode = "impact_update" });
        Add("PATCH", incident + "/severity", "SD",
            _ => new { expectedVersion = 1, severity = "SEV-1", reasonCode = "severity_update" });
        Add("GET", incident + "/summary", "MSD");
        Add("GET", incident + "/history", "SD");
        Add("POST", incident + "/actions", "SD",
            s => new { expectedVersion = 1, title = "Probe action", ownerUserId = s.Id("userId") });
        Add("PATCH", incident + "/actions/{actionId}", "SD", s => new
        {
            expectedVersion = 1, actionId = s.Id("actionId"), expectedActionVersion = 1, toState = "Done",
            reasonCode = "completed"
        });
        Add("POST", incident + "/evidence", "SD",
            _ => new { expectedVersion = 1, observationCode = "symptom_observed" });
        Add("POST", incident + "/m17-snapshot", "SD", _ => new { expectedVersion = 1 });
        Add("POST", incident + "/root-cause", "SD", _ => new { expectedVersion = 1, rootCauseCode = "unknown" });
        Add("POST", incident + "/recovery", "SD", _ => new { expectedVersion = 1, rootCauseCode = "unknown" });
        Add("GET", "/incidents/read-grants", "D");
        Add("PUT", "/incidents/read-grants/{recipientId}", "D",
            _ => new { expiresAtUtc = DateTimeOffset.UtcNow.AddHours(1) });
        Add("DELETE", "/incidents/read-grants/{recipientId}", "D", _ => new { expectedVersion = 1 });
        Add("POST", incident + "/notes", "SD", _ => new { expectedVersion = 1, body = "Probe note" });
        Add("PATCH", incident + "/assignment", "SD",
            s => new { expectedVersion = 1, assignedTo = s.Id("userId"), reasonCode = "handover" });
        return [.. routes];
    }

    // Organization A data that a caller without access must never read or change.
    private sealed class Seed : IDisposable
    {
        public required M18World World { get; init; }
        public Guid A => World.A;
        public Guid B => World.B;
        public string Marker { get; } = "M20Z" + Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();
        public Dictionary<string, Guid> Ids { get; } = new();
        public Guid Id(string name) => Ids.TryGetValue(name, out var id) ? id : Guid.NewGuid();
        private readonly List<ReferenceDataHttpTests.ApiFactory> factories = [];

        public static async Task<Seed> Create()
        {
            var seed = new Seed { World = await M18World.CreateAsync() };
            await seed.Fill();
            return seed;
        }

        // Rate limits are held per application instance, so a fresh one starts with a full quota.
        public async Task<HttpClient> Fresh(string user, Guid? organization = null)
        {
            var factory = new ReferenceDataHttpTests.ApiFactory(World.Roles.Api,
                settings: new Dictionary<string, string>
                { ["M18:EnableIncidents"] = "true", ["M18:RequestsPerMinute"] = "600" });
            factories.Add(factory);
            var client = factory.CreateClient(new WebApplicationFactoryClientOptions
            { HandleCookies = true, AllowAutoRedirect = false });
            await ReferenceDataHttpTests.Login(client, World.Users[user].Email, M18World.Password);
            await ReferenceDataHttpTests.Select(client, organization ?? A);
            return client;
        }

        private async Task Fill()
        {
            await AddMembersToOrganizationB();
            var manager = await World.Client("manager");
            var analyst = await World.Client("analyst");
            var root = "/api/v1/organizations/" + A;
            async Task<Guid> Made(HttpClient client, string path, object body)
            {
                using var response = await M18World.Send(client, HttpMethod.Post, root + path, body);
                var text = await response.Content.ReadAsStringAsync();
                Assert.True(response.StatusCode == HttpStatusCode.Created,
                    path + " " + (int)response.StatusCode + " " + text);
                using var json = JsonDocument.Parse(text);
                return json.RootElement.GetProperty("id").GetGuid();
            }

            Ids["portId"] = await Made(manager, "/ports",
                new { referenceCode = Marker + "-PA", name = Marker + " Origin", countryCode = "US" });
            Ids["otherPortId"] = await Made(manager, "/ports",
                new { referenceCode = Marker + "-PB", name = Marker + " Destination", countryCode = "US" });
            Ids["vesselId"] = await Made(manager, "/vessels",
                new { referenceCode = Marker + "-VES", name = Marker + " Vessel" });
            Ids["containerId"] = await Made(manager, "/containers", new
            {
                referenceCode = Marker + "-BOX", identifierKind = "Synthetic",
                containerIdentifier = "SYN-BOX-" + Marker, equipmentType = "Dry20"
            });
            Ids["voyageId"] = await Made(manager, "/voyages", new
            {
                referenceCode = Marker + "-VOY", vesselId = Ids["vesselId"], originPortId = Ids["portId"],
                destinationPortId = Ids["otherPortId"], plannedDepartureAtUtc = "2026-11-10T09:00:00Z",
                plannedArrivalAtUtc = "2026-11-20T09:00:00Z"
            });
            Ids["shipmentId"] = await Made(analyst, "/shipments", new
            {
                referenceCode = Marker + "-SHP", displayName = Marker + " cargo",
                originPortId = Ids["portId"], destinationPortId = Ids["otherPortId"]
            });
            var shipment = "/shipments/" + Ids["shipmentId"];
            Ids["containerAssignmentId"] = await Made(analyst, shipment + "/container-assignments",
                new { containerId = Ids["containerId"], startsAtUtc = "2026-11-10T10:00:00Z" });
            Ids["voyageAssignmentId"] = await Made(manager, shipment + "/voyage-assignments",
                new { voyageId = Ids["voyageId"], startsAtUtc = "2026-11-10T10:00:00Z" });
            var support = await World.Client("support");
            Ids["incidentId"] = (await World.CreateIncident(support,
                body: M18World.NewIncident(title: Marker + " incident"))).Id;
            Ids["userId"] = World.Users["support2"].Id;
            Ids["targetId"] = Ids["recipientId"] = World.Users["auditor"].Id;

            var auditor = await World.Client("auditor");
            using var audit = await auditor.GetAsync(root + "/audit-events?limit=1");
            Assert.Equal(HttpStatusCode.OK, audit.StatusCode);
            Ids["auditId"] = (await audit.Content.ReadFromJsonAsync<JsonElement>())
                .GetProperty("entries")[0].GetProperty("id").GetGuid();
            using var report = await analyst.GetAsync(root + "/analytics/overview");
            Assert.Equal(HttpStatusCode.OK, report.StatusCode);
            Ids["reportId"] = (await report.Content.ReadFromJsonAsync<JsonElement>())
                .GetProperty("reportId").GetGuid();
        }

        private async Task AddMembersToOrganizationB()
        {
            await using var scope = World.Setup.Services.CreateAsyncScope();
            var ids = scope.ServiceProvider.GetRequiredService<IdentityStore>();
            var organizations = scope.ServiceProvider.GetRequiredService<OrganizationStore>();
            var session = (await ids.LoginAsync(World.Users["adminb"].Email, M18World.Password, "m20",
                CancellationToken.None))!;
            Assert.NotNull((await organizations.SelectAsync(session.UserId, session.SessionId, B,
                CancellationToken.None)).Value);
            foreach (var (name, role) in new[]
                     { ("managerb", "Manager"), ("analystb", "Analyst"), ("auditorb", "Auditor") })
            {
                var email = $"m20-{name}-{Guid.NewGuid():N}@example.test";
                await ids.ProvisionAsync(email, "Synthetic " + name, M18World.Password, CancellationToken.None);
                var id = (await ids.LoginAsync(email, M18World.Password, "m20", CancellationToken.None))!.UserId;
                World.Users[name] = (email, id);
                Assert.NotNull((await organizations.PutMemberAsync(session.UserId, session.SessionId, B, id,
                    role, "Active", null, "m20", CancellationToken.None)).Value);
            }
        }

        public string Path(string template, Guid organization)
        {
            var path = template.Replace("{organizationId}", organization.ToString());
            while (path.IndexOf('{') is var start and >= 0)
            {
                var end = path.IndexOf('}', start);
                path = path[..start] + Id(path[(start + 1)..end]) + path[(end + 1)..];
            }
            return path;
        }

        // Every business table. Sessions, authentication events, audit entries and report snapshots
        // are written by the act of asking and are left out.
        public async Task<string> State()
        {
            await using var connection = new NpgsqlConnection(World.Roles.Admin);
            await connection.OpenAsync();
            var tables = new List<string>();
            await using (var list = new NpgsqlCommand("""
                SELECT table_name FROM information_schema.tables
                WHERE table_schema='public' AND table_type='BASE TABLE'
                  AND table_name NOT IN ('auth_sessions','auth_events','audit_entries','__EFMigrationsHistory')
                  AND table_name NOT LIKE 'operational_kpi_report%'
                ORDER BY table_name
                """, connection))
            await using (var reader = await list.ExecuteReaderAsync())
                while (await reader.ReadAsync()) tables.Add(reader.GetString(0));
            Assert.Contains("shipments", tables);
            var state = new StringBuilder();
            foreach (var table in tables)
            {
                await using var digest = new NpgsqlCommand(
                    $"SELECT md5(COALESCE(string_agg(t::text,'|' ORDER BY t::text),'')) FROM \"{table}\" t",
                    connection);
                state.Append(table).Append('=').Append(await digest.ExecuteScalarAsync()).Append('\n');
            }
            return state.ToString();
        }

        public void AssertNoOrganizationData(string body, string context)
        {
            Assert.False(body.Contains(Marker, StringComparison.OrdinalIgnoreCase), context + " disclosed " + body);
            Assert.False(body.Contains("M18 Alpha", StringComparison.Ordinal), context + " disclosed " + body);
            foreach (var user in new[] { "support", "support2", "manager", "analyst", "auditor", "admin" })
                Assert.False(body.Contains(World.Users[user].Email, StringComparison.OrdinalIgnoreCase),
                    context + " disclosed " + body);
        }

        public void Dispose()
        {
            foreach (var factory in factories) factory.Dispose();
            World.Dispose();
            World.Runtime.Dispose();
            World.Setup.Dispose();
        }
    }

    private static async Task<(HttpStatusCode Status, string Body)> Probe(HttpClient client, Route route,
        string path, Seed seed, bool csrf = true, string origin = "http://localhost")
    {
        using var request = new HttpRequestMessage(new HttpMethod(route.Method), path);
        if (origin.Length > 0) request.Headers.TryAddWithoutValidation("Origin", origin);
        if (route.Method != "GET")
        {
            if (csrf)
            {
                var token = await client.GetFromJsonAsync<JsonElement>("/api/v1/auth/csrf");
                request.Headers.TryAddWithoutValidation("X-HarborOps-CSRF", token.GetProperty("token").GetString());
            }
            request.Headers.TryAddWithoutValidation("Idempotency-Key", Guid.NewGuid().ToString("D"));
            request.Headers.TryAddWithoutValidation(M18World.OperationHeader, Guid.NewGuid().ToString("D"));
        }
        if (route.Body is not null) request.Content = JsonContent.Create(route.Body(seed));
        using var response = await client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync());
    }

    // The member page of a report first checks a token bound to the caller and session, so a
    // caller without one is refused there, before anything is read.
    private static bool Refused(HttpStatusCode status, string body) =>
        status is HttpStatusCode.Forbidden or HttpStatusCode.NotFound && !body.Contains("csrf_invalid") ||
        status == HttpStatusCode.Conflict && body.Contains("report_expired");

    private static void Report(List<string> failures, string subject) =>
        Assert.True(failures.Count == 0, subject + ":\n" + string.Join("\n", failures));

    // Placeholder names differ between route groups, so compare shapes.
    private static string Normalize(string route) =>
        System.Text.RegularExpressions.Regex.Replace(route, @"\{[^}]+\}", "{}");

    [Fact]
    public void EveryRegisteredRouteHasADeclaredAccessDecision()
    {
        using var factory = new ReferenceDataHttpTests.ApiFactory(TestDatabase.ConnectionString(),
            settings: new Dictionary<string, string> { ["M18:EnableIncidents"] = "true" });
        var open = PublicRoutes.Select(Normalize).ToHashSet();
        var declared = SessionRoutes.Concat(OrganizationRoutes)
            .Select(r => Normalize(r.Method + " " + r.Path)).Concat(open).ToHashSet();
        var registered = new HashSet<string>();
        var unprotected = new List<string>();
        foreach (var endpoint in factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
                     .OfType<RouteEndpoint>())
        {
            var path = "/" + endpoint.RoutePattern.RawText!.Trim('/');
            var methods = endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"];
            foreach (var method in methods)
            {
                var key = Normalize(method + " " + path);
                registered.Add(key);
                if (!open.Contains(key) && (endpoint.Metadata.GetMetadata<IAuthorizeData>() is null ||
                    endpoint.Metadata.GetMetadata<IAllowAnonymous>() is not null))
                    unprotected.Add(key);
            }
        }
        Assert.Empty(registered.Except(declared).Order());
        Assert.Empty(declared.Except(registered).Order());
        Assert.Empty(unprotected);
    }

    [Fact]
    public async Task AnonymousCallersAreRefusedOnEveryProtectedRoute()
    {
        using var seed = await Seed.Create();
        var before = await seed.State();
        using var client = seed.World.Runtime.CreateClient(new WebApplicationFactoryClientOptions
        { HandleCookies = true, AllowAutoRedirect = false });
        var failures = new List<string>();
        foreach (var route in SessionRoutes.Concat(OrganizationRoutes))
        {
            var path = seed.Path(route.Path, seed.A);
            var (status, body) = await Probe(client, route, path, seed);
            if (status != HttpStatusCode.Unauthorized) failures.Add($"{route.Method} {path} {(int)status}");
            seed.AssertNoOrganizationData(body, path);
        }
        Report(failures, "anonymous requests were not refused");
        Assert.Equal(before, await seed.State());
    }

    [Theory]
    [InlineData("manager", false, "http://localhost")]
    [InlineData("analyst", true, "https://attacker.example")]
    [InlineData("support", true, "")]
    public async Task StateChangingRoutesRequireAntiforgeryAndSameOrigin(string user, bool token, string origin)
    {
        using var seed = await Seed.Create();
        var client = await seed.Fresh(user);
        var before = await seed.State();
        var failures = new List<string>();
        foreach (var route in SessionRoutes.Concat(OrganizationRoutes).Where(r => r.Method != "GET"))
        {
            var path = seed.Path(route.Path, seed.A);
            var (status, body) = await Probe(client, route, path, seed, token, origin);
            if (status != HttpStatusCode.Forbidden ||
                !(body.Contains("csrf_invalid") || body.Contains("mutation_denied")))
                failures.Add($"{route.Method} {path} {(int)status} {body}");
        }
        Report(failures, "cross-site style writes were accepted");
        Assert.Equal(before, await seed.State());
        // The refused sign-out and disable requests left the session in place.
        using var session = await client.GetAsync("/api/v1/auth/session/guard");
        Assert.Equal(HttpStatusCode.OK, session.StatusCode);
    }

    [Fact]
    public async Task RolesWithoutThePermissionAreRefusedAndChangeNothing()
    {
        using var seed = await Seed.Create();
        var before = await seed.State();
        var failures = new List<string>();
        for (var index = 0; index < Roles.Length; index++)
        {
            var client = await seed.Fresh(Roles[index]);
            foreach (var route in OrganizationRoutes)
            {
                var allowed = route.Allowed.Contains(Letters[index]);
                if (allowed && route.Method != "GET") continue;
                var path = seed.Path(route.Path, seed.A);
                var (status, body) = await Probe(client, route, path, seed);
                var refused = Refused(status, body);
                // The declared-allowed reads keep the table honest: they must not be refused.
                var wrong = allowed
                    ? status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                        or HttpStatusCode.TooManyRequests
                    : !refused;
                if (wrong)
                    failures.Add($"{Roles[index]} {(allowed ? "allowed" : "denied")} {route.Method} " +
                        $"{route.Path} {(int)status} {body}");
            }
        }
        Report(failures, "role decisions differ from the declared matrix");
        Assert.Equal(before, await seed.State());
    }

    [Theory]
    [InlineData("adminb")]
    [InlineData("managerb")]
    [InlineData("analystb")]
    [InlineData("auditorb")]
    [InlineData("supportb")]
    public async Task MembersOfAnotherOrganizationCannotReachThisOne(string user)
    {
        using var seed = await Seed.Create();
        var client = await seed.Fresh(user, seed.B);
        var before = await seed.State();
        var failures = new List<string>();
        foreach (var route in OrganizationRoutes)
        {
            var path = seed.Path(route.Path, seed.A);
            var (status, body) = await Probe(client, route, path, seed);
            if (!Refused(status, body))
                failures.Add($"{route.Method} {route.Path} {(int)status} {body}");
            seed.AssertNoOrganizationData(body, path);
        }
        Report(failures, "another organization was reachable");
        using (var select = await ReferenceDataHttpTests.Send(client, HttpMethod.Put,
                   "/api/v1/auth/session/organization", new { organizationId = seed.A }))
            Assert.Equal(HttpStatusCode.NotFound, select.StatusCode);
        Assert.Equal(before, await seed.State());
    }

    [Theory]
    [InlineData("adminb", "D")]
    [InlineData("managerb", "M")]
    [InlineData("analystb", "A")]
    [InlineData("auditorb", "U")]
    [InlineData("supportb", "S")]
    public async Task ForeignObjectIdsInsideTheCallersOrganizationRevealAndChangeNothing(string user, string letter)
    {
        using var seed = await Seed.Create();
        var client = await seed.Fresh(user, seed.B);
        var before = await seed.State();
        var failures = new List<string>();
        // An Administrator may add any existing account to their own organization, so the
        // membership grant is the one route where a foreign user id is valid input.
        var routes = OrganizationRoutes.Where(r => r.Path[Organization.Length..].Contains('{') &&
            r.Allowed.Contains(letter) && !(r.Method == "PUT" && r.Path.EndsWith("/memberships/{userId}")));
        foreach (var route in routes)
        {
            var path = seed.Path(route.Path, seed.B);
            var (status, body) = await Probe(client, route, path, seed);
            if ((int)status is < 400 or >= 500 || status == HttpStatusCode.TooManyRequests)
                failures.Add($"{route.Method} {route.Path} {(int)status} {body}");
            seed.AssertNoOrganizationData(body, path);
        }
        Report(failures, "a foreign object was accepted");
        Assert.Equal(before, await seed.State());
    }

    private static readonly string[] Payloads =
    [
        "' OR '1'='1", "'; DROP TABLE shipments; --", "\" OR 1=1 --",
        "1 UNION SELECT password_hash FROM user_credentials",
        "%", "_", "\\", "<script>alert(1)</script>", "${jndi:ldap://example.test/a}", "../../etc/passwd",
        "\u0000", "a\r\nX-Injected: 1", "\u202Egnp.exe"
    ];

    private static void AssertClean(HttpStatusCode status, string body, string context, List<string> failures)
    {
        if ((int)status >= 500) failures.Add($"{context} {(int)status} {body}");
        foreach (var internalText in new[] { "Npgsql", "PostgresException", "SqlState", "syntax error", "   at ",
                     "StackTrace", "$argon2" })
            if (body.Contains(internalText, StringComparison.OrdinalIgnoreCase))
                failures.Add($"{context} exposed '{internalText}': {body}");
    }

    [Fact]
    public async Task HostileQueryAndPathValuesAreInertAndExposeNoInternals()
    {
        using var seed = await Seed.Create();
        var before = await seed.State();
        var root = "/api/v1/organizations/" + seed.A;
        var shipment = root + "/shipments/" + seed.Ids["shipmentId"];
        var failures = new List<string>();
        var targets = new (string User, string Template)[]
        {
            ("manager", root + "/shipments?q={0}"), ("manager", root + "/shipments/search?q={0}"),
            ("analyst", root + "/shipments/search?cursor={0}"), ("analyst", root + "/shipments?after={0}"),
            ("manager", root + "/shipments?limit={0}"), ("analyst", root + "/shipments?workflowStatus={0}"),
            ("manager", root + "/ports?q={0}"), ("analyst", root + "/voyages?q={0}"),
            ("manager", root + "/containers?q={0}"), ("analyst", shipment + "/events?cursor={0}"),
            ("manager", shipment + "/events?snapshot={0}"), ("admin", root + "/memberships?after={0}"),
            ("support", root + "/incidents?cursor={0}"), ("auditor", root + "/audit-events?cursor={0}"),
            ("manager", root + "/shipments/{0}"), ("analyst", "/api/v1/organizations/{0}/shipments")
        };
        foreach (var group in targets.GroupBy(t => t.User))
        {
            var client = await seed.Fresh(group.Key);
            foreach (var (_, template) in group)
                foreach (var payload in Payloads)
                {
                    var path = template.Replace("{0}", Uri.EscapeDataString(payload));
                    using var response = await client.GetAsync(path);
                    var body = await response.Content.ReadAsStringAsync();
                    AssertClean(response.StatusCode, body, path, failures);
                    if (response.StatusCode == HttpStatusCode.TooManyRequests) failures.Add(path + " was throttled");
                    // A search for hostile text is a literal search, so it matches nothing seeded here.
                    if (response.IsSuccessStatusCode && template.Contains("?q=") &&
                        payload is "' OR '1'='1" or "\" OR 1=1 --" or "'; DROP TABLE shipments; --" &&
                        body.Contains(seed.Marker))
                        failures.Add(path + " matched rows");
                }
        }
        Report(failures, "hostile input was not inert");
        Assert.Equal(before, await seed.State());
    }

    [Fact]
    public async Task MalformedBodiesAreRejectedWithoutServerErrorsOrChanges()
    {
        using var seed = await Seed.Create();
        var before = await seed.State();
        var failures = new List<string>();
        var bodies = new (string Name, string Text, string Type)[]
        {
            ("truncated", "{", "application/json"), ("array", "[]", "application/json"),
            ("null", "null", "application/json"), ("string", "\"text\"", "application/json"),
            ("deep", new string('[', 2000) + new string(']', 2000), "application/json"),
            ("wrong types", "{\"referenceCode\":123,\"expectedVersion\":\"one\",\"role\":true}", "application/json"),
            ("unknown field", "{\"organizationId\":\"" + seed.B + "\",\"isAdmin\":true}", "application/json"),
            ("form", "referenceCode=A", "application/x-www-form-urlencoded"),
            ("oversized field", "{\"name\":\"" + new string('a', 20000) + "\"}", "application/json")
        };
        foreach (var (name, text, type) in bodies)
        {
            // One instance per body shape and role keeps every route inside its quota.
            var clients = new Dictionary<char, HttpClient>();
            foreach (var route in OrganizationRoutes.Where(r => r.Body is not null))
            {
                var letter = route.Allowed[0];
                if (!clients.TryGetValue(letter, out var client))
                    clients[letter] = client = await seed.Fresh(Roles[Letters.IndexOf(letter)]);
                var path = seed.Path(route.Path, seed.A);
                using var request = new HttpRequestMessage(new HttpMethod(route.Method), path)
                { Content = new StringContent(text, Encoding.UTF8, type) };
                request.Headers.TryAddWithoutValidation("Origin", "http://localhost");
                var token = await client.GetFromJsonAsync<JsonElement>("/api/v1/auth/csrf");
                request.Headers.TryAddWithoutValidation("X-HarborOps-CSRF", token.GetProperty("token").GetString());
                request.Headers.TryAddWithoutValidation("Idempotency-Key", Guid.NewGuid().ToString("D"));
                request.Headers.TryAddWithoutValidation(M18World.OperationHeader, Guid.NewGuid().ToString("D"));
                using var response = await client.SendAsync(request);
                var body = await response.Content.ReadAsStringAsync();
                var context = $"{name}: {route.Method} {route.Path}";
                AssertClean(response.StatusCode, body, context, failures);
                if ((int)response.StatusCode is < 400 or 429)
                    failures.Add($"{context} {(int)response.StatusCode} {body}");
            }
        }
        Report(failures, "malformed input was not refused cleanly");
        Assert.Equal(before, await seed.State());
    }

    [Fact]
    public async Task HostileTextInBodiesIsStoredLiterallyOrRefused()
    {
        using var seed = await Seed.Create();
        var client = await seed.Fresh("manager");
        var root = "/api/v1/organizations/" + seed.A;
        var failures = new List<string>();
        var number = 0;
        foreach (var payload in Payloads)
        {
            number++;
            var requests = new (string Path, string Field, object Body)[]
            {
                (root + "/ports", "name", new
                    { referenceCode = seed.Marker + "-P" + number, name = payload, countryCode = "US" }),
                (root + "/shipments", "displayName", new
                {
                    referenceCode = seed.Marker + "-S" + number, displayName = payload,
                    originPortId = seed.Ids["portId"], destinationPortId = seed.Ids["otherPortId"]
                })
            };
            foreach (var (path, field, input) in requests)
            {
                using var response = await M18World.Send(client, HttpMethod.Post, path, input);
                var body = await response.Content.ReadAsStringAsync();
                var context = path + " " + JsonSerializer.Serialize(payload);
                AssertClean(response.StatusCode, body, context, failures);
                if (response.StatusCode != HttpStatusCode.Created) continue;
                using var created = JsonDocument.Parse(body);
                var id = created.RootElement.GetProperty("id").GetGuid();
                var stored = (await client.GetFromJsonAsync<JsonElement>(path + "/" + id))
                    .GetProperty(field).GetString();
                if (stored != payload.Trim())
                    failures.Add($"{context} stored as {JsonSerializer.Serialize(stored)}");
            }
        }
        Report(failures, "hostile text was altered or caused a server error");
        using var list = await client.GetAsync(root + "/shipments");
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
    }

    [Fact]
    public async Task ExportsStayInsideTheOrganizationAndNeutralizeFormulas()
    {
        using var seed = await Seed.Create();
        var analyst = await seed.Fresh("analyst");
        var root = "/api/v1/organizations/" + seed.A;
        string[] formulas = ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)"];
        var number = 0;
        foreach (var formula in formulas)
        {
            using var created = await M18World.Send(analyst, HttpMethod.Post, root + "/shipments", new
            {
                referenceCode = seed.Marker + "-F" + ++number, displayName = formula,
                originPortId = seed.Ids["portId"], destinationPortId = seed.Ids["otherPortId"]
            });
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }
        var export = root + "/exports/shipments";
        using (var response = await analyst.GetAsync(export))
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal("text/csv", response.Content.Headers.ContentType!.MediaType);
            var csv = await response.Content.ReadAsStringAsync();
            Assert.Contains(seed.Marker + "-SHP", csv);
            foreach (var formula in formulas)
            {
                Assert.Contains("\"'" + formula.Replace("\"", "\"\"") + "\"", csv);
                Assert.DoesNotContain(",\"" + formula.Replace("\"", "\"\"") + "\"", csv);
            }
        }
        using (var crossOrigin = new HttpRequestMessage(HttpMethod.Get, export))
        {
            crossOrigin.Headers.TryAddWithoutValidation("Origin", "https://attacker.example");
            using var refused = await analyst.SendAsync(crossOrigin);
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            seed.AssertNoOrganizationData(await refused.Content.ReadAsStringAsync(), "cross-origin export");
        }
        var other = await seed.Fresh("analystb", seed.B);
        using (var foreign = await other.GetAsync(export))
        {
            Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
            seed.AssertNoOrganizationData(await foreign.Content.ReadAsStringAsync(), "foreign export");
        }
        using (var own = await other.GetAsync("/api/v1/organizations/" + seed.B + "/exports/shipments"))
        {
            Assert.Equal(HttpStatusCode.OK, own.StatusCode);
            seed.AssertNoOrganizationData(await own.Content.ReadAsStringAsync(), "other organization export");
        }
    }

    [Fact]
    public async Task ReportMemberTokensAreBoundToTheCallerAndSession()
    {
        using var seed = await Seed.Create();
        var analyst = await seed.Fresh("analyst");
        var root = "/api/v1/organizations/" + seed.A + "/analytics";
        var overview = await analyst.GetFromJsonAsync<JsonElement>(root + "/overview");
        var path = root + "/reports/" + overview.GetProperty("reportId").GetGuid() + "/members?metricCode=K01";
        var token = overview.GetProperty("reportToken").GetString()!;
        async Task<(HttpStatusCode Status, string Body)> Read(HttpClient client)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, path);
            request.Headers.TryAddWithoutValidation("X-HarborOps-Report", token);
            using var response = await client.SendAsync(request);
            return (response.StatusCode, await response.Content.ReadAsStringAsync());
        }
        var own = await Read(analyst);
        Assert.True(own.Status == HttpStatusCode.OK, own.Body);
        // A colleague with the same permission, the same user in another session, and
        // another organization are all refused.
        foreach (var (user, organization) in new[]
                 { ("manager", seed.A), ("analyst", seed.A), ("analystb", seed.B) })
        {
            var replay = await Read(await seed.Fresh(user, organization));
            Assert.True(replay.Status == HttpStatusCode.Conflict, user + " " + replay.Body);
            seed.AssertNoOrganizationData(replay.Body, user);
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData("Bearer")]
    [InlineData("Bearer not-a-credential")]
    [InlineData("Basic dXNlcjpwYXNz")]
    [InlineData("Bearer ' OR '1'='1")]
    public async Task IntegrationIntakeRefusesMissingOrForgedCredentials(string? authorization)
    {
        using var factory = new ReferenceDataHttpTests.ApiFactory(TestDatabase.ConnectionString());
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        { BaseAddress = new Uri("https://localhost") });
        using var request = new HttpRequestMessage(HttpMethod.Post, "/integrations/v1/tracking-events")
        { Content = new StringContent("{}", Encoding.UTF8, "application/json") };
        if (authorization is not null) request.Headers.TryAddWithoutValidation("Authorization", authorization);
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
