using Npgsql;
using Xunit;

namespace HarborOps.IntegrationTests;

// The report and shipment foreign keys of a report's member rows were replaced by
// checks over the whole inserted set (20261225140000_M13MemberSetIntegrity). Each test
// states one guarantee the foreign keys gave and shows that it still holds, for the
// table's own administrator, whom row-level security does not restrict.
[Collection("M13ExclusiveServer")]
public sealed class M13MemberSetIntegrityTests
{
    private sealed record World(string Admin, string Api, Guid A, Guid B, Guid Shipment,
        Guid Actor, Guid Session);

    private static async Task<World> CreateAsync()
    {
        var roles = await M10RuntimeIdentityTests.ProvisionAsync();
        using var factory = new ReferenceDataHttpTests.ApiFactory(roles.Admin);
        var fixture = await ReferenceDataHttpTests.Setup(factory);
        using var administrator = fixture.Admin;
        using var manager = fixture.Manager;
        using var analyst = fixture.Analyst;
        var seed = await AssignmentHttpTests.Seed(fixture);
        await using var db = await OpenAsync(roles.Admin);
        await using var lookup = new NpgsqlCommand("""
            SELECT a.user_id,a.id FROM auth_sessions a
            JOIN organization_memberships m ON m.user_id=a.user_id
                AND m.organization_id=a.selected_organization_id
            WHERE a.selected_organization_id=@org AND m.role='Manager'
                AND m.status='Active' AND a.revoked_at_utc IS NULL
            ORDER BY a.issued_at_utc DESC LIMIT 1
            """, db);
        lookup.Parameters.AddWithValue("org", fixture.A);
        await using var row = await lookup.ExecuteReaderAsync();
        Assert.True(await row.ReadAsync());
        return new(roles.Admin, roles.Api, fixture.A, fixture.B, seed.Shipment,
            row.GetGuid(0), row.GetGuid(1));
    }

    private static async Task<NpgsqlConnection> OpenAsync(string connection)
    {
        var db = new NpgsqlConnection(connection);
        await db.OpenAsync();
        return db;
    }

    private static async Task<int> RunAsync(NpgsqlConnection db, string sql,
        params (string Name, object Value)[] values)
    {
        await using var command = new NpgsqlCommand(sql, db) { CommandTimeout = 60 };
        foreach (var (name, value) in values) command.Parameters.AddWithValue(name, value);
        return await command.ExecuteNonQueryAsync();
    }

    private static async Task<long> MembersAsync(NpgsqlConnection db, Guid report)
    {
        await using var command = new NpgsqlCommand(
            "SELECT count(*) FROM operational_kpi_members WHERE report_id=@id", db);
        command.Parameters.AddWithValue("id", report);
        return Convert.ToInt64(await command.ExecuteScalarAsync());
    }

    private static async Task<Guid> ReportAsync(NpgsqlConnection db, World w, Guid org)
    {
        var id = Guid.NewGuid();
        Assert.Equal(1, await RunAsync(db, """
            INSERT INTO operational_kpi_reports (id,organization_id,actor_user_id,
                actor_session_id,policy_version,filters_sha256,from_utc,before_utc,
                evaluated_at_utc,expires_at_utc)
            VALUES (@id,@org,@actor,@session,'m13-kpi-v1',repeat('a',64),
                clock_timestamp()-interval '7 days',clock_timestamp(),
                clock_timestamp(),clock_timestamp()+interval '10 minutes')
            """, ("id", id), ("org", org), ("actor", w.Actor), ("session", w.Session)));
        return id;
    }

    // One statement, one row per shipment, as the real build inserts them.
    private static Task<int> InsertAsync(NpgsqlConnection db, Guid org, Guid report,
        params Guid[] shipments) => RunAsync(db, """
            INSERT INTO operational_kpi_members
                (organization_id,report_id,metric_code,dimension,member_key,shipment_id)
            SELECT @org,@report,'K01','',s,s FROM unnest(@shipments) AS s
            """, ("org", org), ("report", report), ("shipments", shipments));

    private static async Task RefusedAsync(string state, string? constraint, Func<Task> action)
    {
        var error = await Assert.ThrowsAsync<PostgresException>(action);
        Assert.Equal(state, error.SqlState);
        if (constraint is not null) Assert.Equal(constraint, error.ConstraintName);
    }

    [ExclusiveM13PostgresFact]
    public async Task MemberSetNamesOnlyExistingReportsShipmentsAndExceptionsOfItsOrganization()
    {
        var w = await CreateAsync();
        await using var db = await OpenAsync(w.Admin);
        var own = await ReportAsync(db, w, w.A);
        var foreign = await ReportAsync(db, w, w.B);

        await RefusedAsync("23503", "fk_m13_member_report",
            () => InsertAsync(db, w.A, Guid.NewGuid(), w.Shipment));
        // The report exists, but belongs to the other organization.
        await RefusedAsync("23503", "fk_m13_member_report",
            () => InsertAsync(db, w.A, foreign, w.Shipment));
        await RefusedAsync("23503", "fk_m13_member_shipment",
            () => InsertAsync(db, w.A, own, Guid.NewGuid()));
        // The shipment exists, but belongs to the other organization.
        await RefusedAsync("23503", "fk_m13_member_shipment",
            () => InsertAsync(db, w.B, foreign, w.Shipment));
        // One bad row refuses the whole set, including its valid row.
        await RefusedAsync("23503", "fk_m13_member_shipment",
            () => InsertAsync(db, w.A, own, w.Shipment, Guid.NewGuid()));
        await RefusedAsync("23503", "fk_m13_member_exception", () => RunAsync(db, """
            INSERT INTO operational_kpi_members (organization_id,report_id,metric_code,
                dimension,member_key,shipment_id,exception_id)
            VALUES (@org,@report,'K11','',@key,@shipment,@key)
            """, ("org", w.A), ("report", own), ("key", Guid.NewGuid()),
            ("shipment", w.Shipment)));
        Assert.Equal(0L, await MembersAsync(db, own));
        Assert.Equal(0L, await MembersAsync(db, foreign));

        // Positive control, then the same rules for a changed row.
        Assert.Equal(1, await InsertAsync(db, w.A, own, w.Shipment));
        await RefusedAsync("23503", "fk_m13_member_shipment", () => RunAsync(db,
            "UPDATE operational_kpi_members SET shipment_id=@id,member_key=@id WHERE report_id=@report",
            ("id", Guid.NewGuid()), ("report", own)));
        await RefusedAsync("23503", "fk_m13_member_report", () => RunAsync(db,
            "UPDATE operational_kpi_members SET report_id=@id WHERE report_id=@report",
            ("id", foreign), ("report", own)));
        Assert.Equal(1L, await MembersAsync(db, own));
        await RunAsync(db, "DELETE FROM operational_kpi_reports WHERE id=ANY(@ids)",
            ("ids", new[] { own, foreign }));
    }

    [ExclusiveM13PostgresFact]
    public async Task DeletingReportsRemovesExactlyTheirMembersAndKeysCannotMoveUnderThem()
    {
        var w = await CreateAsync();
        await using var db = await OpenAsync(w.Admin);
        var first = await ReportAsync(db, w, w.A);
        var second = await ReportAsync(db, w, w.A);
        var kept = await ReportAsync(db, w, w.A);
        foreach (var report in new[] { first, second, kept })
            Assert.Equal(1, await InsertAsync(db, w.A, report, w.Shipment));

        await RefusedAsync("23503", "fk_m13_member_report", () => RunAsync(db,
            "UPDATE operational_kpi_reports SET id=@next WHERE id=@id",
            ("next", Guid.NewGuid()), ("id", kept)));
        await RefusedAsync("23503", "fk_m13_member_report", () => RunAsync(db,
            "UPDATE operational_kpi_reports SET organization_id=@org WHERE id=@id",
            ("org", w.B), ("id", kept)));
        await RefusedAsync("23503", "fk_m13_member_report",
            () => RunAsync(db, "TRUNCATE operational_kpi_reports"));
        // An older snapshot could miss members, so that deletion is refused outright.
        await using (var tx = await db.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead))
        {
            await RefusedAsync("25001", null, () => RunAsync(db,
                "DELETE FROM operational_kpi_reports WHERE id=@id", ("id", kept)));
            await tx.RollbackAsync();
        }
        foreach (var report in new[] { first, second, kept })
            Assert.Equal(1L, await MembersAsync(db, report));

        Assert.Equal(2, await RunAsync(db,
            "DELETE FROM operational_kpi_reports WHERE id=ANY(@ids)",
            ("ids", new[] { first, second })));
        Assert.Equal(0L, await MembersAsync(db, first));
        Assert.Equal(0L, await MembersAsync(db, second));
        Assert.Equal(1L, await MembersAsync(db, kept));

        // A shipment named by a report can be neither deleted nor re-keyed.
        await RefusedAsync("23514", null, () => RunAsync(db,
            "DELETE FROM shipments WHERE id=@id", ("id", w.Shipment)));
        await RefusedAsync("23514", null, () => RunAsync(db,
            "UPDATE shipments SET id=@next,version=version+1 WHERE id=@id",
            ("next", Guid.NewGuid()), ("id", w.Shipment)));
        Assert.Equal(1, await RunAsync(db,
            "DELETE FROM operational_kpi_reports WHERE id=@id", ("id", kept)));
        Assert.Equal(0L, await MembersAsync(db, kept));
    }

    private static async Task WaitUntilBlockedAsync(NpgsqlConnection monitor, int pid)
    {
        for (var i = 0; i < 100; i++)
        {
            await using var command = new NpgsqlCommand(
                "SELECT cardinality(pg_blocking_pids(@pid))>0", monitor);
            command.Parameters.AddWithValue("pid", pid);
            if (await command.ExecuteScalarAsync() is true) return;
            await Task.Delay(100);
        }
        Assert.Fail("The second session never waited for the first");
    }

    [ExclusiveM13PostgresFact]
    public async Task ConcurrentReportDeletionLeavesNoOrphanInEitherOrder()
    {
        var w = await CreateAsync();
        await using var one = await OpenAsync(w.Admin);
        await using var two = await OpenAsync(w.Admin);
        await using var monitor = await OpenAsync(w.Admin);

        // Members first: the deletion waits for them and then removes them too.
        var report = await ReportAsync(monitor, w, w.A);
        await using (var insert = await one.BeginTransactionAsync())
        {
            Assert.Equal(1, await InsertAsync(one, w.A, report, w.Shipment));
            var delete = RunAsync(two,
                "DELETE FROM operational_kpi_reports WHERE id=@id", ("id", report));
            await WaitUntilBlockedAsync(monitor, two.ProcessID);
            await insert.CommitAsync();
            Assert.Equal(1, await delete);
        }
        Assert.Equal(0L, await MembersAsync(monitor, report));

        // Deletion first: the members wait for it and are then refused.
        report = await ReportAsync(monitor, w, w.A);
        await using (var delete = await two.BeginTransactionAsync())
        {
            Assert.Equal(1, await RunAsync(two,
                "DELETE FROM operational_kpi_reports WHERE id=@id", ("id", report)));
            var insert = InsertAsync(one, w.A, report, w.Shipment);
            await WaitUntilBlockedAsync(monitor, one.ProcessID);
            await delete.CommitAsync();
            await RefusedAsync("23503", "fk_m13_member_report", () => insert);
        }
        Assert.Equal(0L, await MembersAsync(monitor, report));
    }

    // A shipment nothing else refers to, so only the report members protect it. Stored
    // without triggers, which would add history rows with their own foreign keys.
    private static async Task<Guid> BareShipmentAsync(NpgsqlConnection db, World w)
    {
        var id = Guid.NewGuid();
        await using var tx = await db.BeginTransactionAsync();
        await RunAsync(db, "SET LOCAL session_replication_role=replica");
        Assert.Equal(1, await RunAsync(db, """
            INSERT INTO shipments SELECT (jsonb_populate_record(s,jsonb_build_object(
                'id',@next,'reference_code',@code,'external_reference',NULL))).*
            FROM shipments s WHERE s.id=@id
            """, ("next", id), ("code", "BARE-" + id.ToString("N")[..12].ToUpperInvariant()),
            ("id", w.Shipment)));
        await tx.CommitAsync();
        return id;
    }

    // The shipment rules of M5 and M6 refuse every deletion on their own. They are
    // switched off, inside a transaction, to show what the member checks do alone.
    private static async Task ShipmentRulesAsync(NpgsqlConnection db, string action)
    {
        await RunAsync(db, $"ALTER TABLE shipments {action} TRIGGER shipments_validate");
        await RunAsync(db, $"ALTER TABLE shipments {action} TRIGGER zz_m6_guard_shipment");
    }

    [ExclusiveM13PostgresFact]
    public async Task ReferencedShipmentCannotBeDeletedOrReKeyedEvenWithoutTheShipmentRules()
    {
        var w = await CreateAsync();
        await using var db = await OpenAsync(w.Admin);
        var shipment = await BareShipmentAsync(db, w);
        var report = await ReportAsync(db, w, w.A);
        Assert.Equal(1, await InsertAsync(db, w.A, report, shipment));
        foreach (var change in new[]
        {
            "DELETE FROM shipments WHERE id=@id",
            "UPDATE shipments SET id=gen_random_uuid() WHERE id=@id"
        })
        {
            await using var tx = await db.BeginTransactionAsync();
            await ShipmentRulesAsync(db, "DISABLE");
            await RefusedAsync("23503", "fk_m13_member_shipment",
                () => RunAsync(db, change, ("id", shipment)));
            await tx.RollbackAsync();
        }
        Assert.Equal(1L, await MembersAsync(db, report));

        // Control: once no report names it, the same deletion succeeds.
        await RunAsync(db, "DELETE FROM operational_kpi_reports WHERE id=@id", ("id", report));
        await using (var tx = await db.BeginTransactionAsync())
        {
            await ShipmentRulesAsync(db, "DISABLE");
            Assert.Equal(1, await RunAsync(db,
                "DELETE FROM shipments WHERE id=@id", ("id", shipment)));
            await tx.RollbackAsync();
        }
    }

    [ExclusiveM13PostgresFact]
    public async Task ConcurrentShipmentDeletionIsRefusedInEitherOrder()
    {
        var w = await CreateAsync();
        await using var one = await OpenAsync(w.Admin);
        await using var two = await OpenAsync(w.Admin);
        await using var monitor = await OpenAsync(w.Admin);
        var shipment = await BareShipmentAsync(monitor, w);
        var report = await ReportAsync(monitor, w, w.A);

        // Members checked but not committed: the deletion waits, then is refused.
        await using (var insert = await one.BeginTransactionAsync())
        await using (var delete = await two.BeginTransactionAsync())
        {
            Assert.Equal(1, await InsertAsync(one, w.A, report, shipment));
            await ShipmentRulesAsync(two, "DISABLE");
            var pending = RunAsync(two, "DELETE FROM shipments WHERE id=@id", ("id", shipment));
            await WaitUntilBlockedAsync(monitor, two.ProcessID);
            await insert.CommitAsync();
            await RefusedAsync("23503", "fk_m13_member_shipment", () => pending);
            await delete.RollbackAsync();
        }
        Assert.Equal(1L, await MembersAsync(monitor, report));
        await RunAsync(monitor, "DELETE FROM operational_kpi_members WHERE report_id=@id",
            ("id", report));

        // Deleted but not committed: the members wait, then are refused.
        await using (var delete = await two.BeginTransactionAsync())
        {
            await ShipmentRulesAsync(two, "DISABLE");
            Assert.Equal(1, await RunAsync(two,
                "DELETE FROM shipments WHERE id=@id", ("id", shipment)));
            await ShipmentRulesAsync(two, "ENABLE");
            // Changing a trigger locks the table against writers, not against this read lock.
            var pending = InsertAsync(one, w.A, report, shipment);
            await WaitUntilBlockedAsync(monitor, one.ProcessID);
            await delete.CommitAsync();
            await RefusedAsync("23503", "fk_m13_member_shipment", () => pending);
        }
        Assert.Equal(0L, await MembersAsync(monitor, report));
        await RunAsync(monitor, "DELETE FROM operational_kpi_reports WHERE id=@id", ("id", report));
    }

    private static async Task CopyAsync(NpgsqlConnection db, Guid org, Guid report,
        params Guid[] shipments)
    {
        var writer = await db.BeginTextImportAsync("""
            COPY operational_kpi_members (organization_id,report_id,metric_code,dimension,
                member_key,shipment_id) FROM STDIN (FORMAT csv)
            """);
        foreach (var shipment in shipments)
            await writer.WriteAsync($"{org},{report},K01,\"\",{shipment},{shipment}\n");
        await writer.DisposeAsync();
    }

    [ExclusiveM13PostgresFact]
    public async Task CopyAndShadowTablesCannotBypassTheMemberChecks()
    {
        var w = await CreateAsync();
        await using var db = await OpenAsync(w.Admin);
        var own = await ReportAsync(db, w, w.A);
        var foreign = await ReportAsync(db, w, w.B);
        var ghost = Guid.NewGuid();
        await RefusedAsync("23503", "fk_m13_member_shipment",
            () => CopyAsync(db, w.A, own, w.Shipment, ghost));
        await RefusedAsync("23503", "fk_m13_member_report",
            () => CopyAsync(db, w.A, foreign, w.Shipment));

        // A temporary table with the parent's name must not satisfy the check.
        await RunAsync(db, "CREATE TEMP TABLE shipments (organization_id uuid,id uuid)");
        await RunAsync(db, "INSERT INTO pg_temp.shipments VALUES (@org,@id)",
            ("org", w.A), ("id", ghost));
        await RefusedAsync("23503", "fk_m13_member_shipment",
            () => InsertAsync(db, w.A, own, ghost));
        await RunAsync(db, "DROP TABLE pg_temp.shipments");
        Assert.Equal(0L, await MembersAsync(db, own));

        await CopyAsync(db, w.A, own, w.Shipment);
        Assert.Equal(1L, await MembersAsync(db, own));
        await RunAsync(db, "DELETE FROM operational_kpi_reports WHERE id=ANY(@ids)",
            ("ids", new[] { own, foreign }));
    }

    [ExclusiveM13PostgresFact]
    public async Task OnlyTheRestrictedApiLoginCanWriteSnapshotsAndItIsHeldToTheSameChecks()
    {
        var w = await CreateAsync();
        await using var admin = await OpenAsync(w.Admin);
        var writers = new List<string>();
        await using (var privileges = new NpgsqlCommand("""
            SELECT r.rolname||' '||p||' '||t FROM pg_roles r
            CROSS JOIN unnest(ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','TRIGGER']) p
            CROSS JOIN unnest(ARRAY['operational_kpi_reports','operational_kpi_members']) t
            WHERE NOT r.rolsuper AND left(r.rolname,3)<>'pg_'
              AND has_table_privilege(r.rolname,t,p) ORDER BY 1
            """, admin))
        await using (var rows = await privileges.ExecuteReaderAsync())
            while (await rows.ReadAsync()) writers.Add(rows.GetString(0));
        Assert.Equal(new[]
        {
            "harborops_api DELETE operational_kpi_members",
            "harborops_api DELETE operational_kpi_reports",
            "harborops_api INSERT operational_kpi_members",
            "harborops_api INSERT operational_kpi_reports"
        }, writers.Order(StringComparer.Ordinal));

        await using var api = await OpenAsync(w.Api);
        foreach (var valid in new[] { false, true })
        {
            await using var tx = await api.BeginTransactionAsync();
            var report = Guid.NewGuid();
            var expires = DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 30;
            var signature = Convert.ToHexString(System.Security.Cryptography.HMACSHA256.HashData(
                Convert.FromBase64String(ReferenceDataHttpTests.CorrectionProofKey),
                System.Text.Encoding.UTF8.GetBytes(
                    $"m11-read-v1|{w.A:N}|{w.Actor:N}|{w.Session:N}|{expires}"))).ToLowerInvariant();
            await RunAsync(api, """
                SELECT set_config('harborops.m11_read_scope',@scope,true),
                    set_config('harborops.m13_materialize_org',@org::text,true),
                    set_config('harborops.m13_materialize_report',@report::text,true)
                """, ("scope", $"{w.A:D}|{w.Actor:D}|{w.Session:D}|{expires}|{signature}"),
                ("org", w.A), ("report", report));
            Assert.Equal(1, await RunAsync(api, """
                INSERT INTO operational_kpi_reports (id,organization_id,actor_user_id,
                    actor_session_id,policy_version,filters_sha256,from_utc,before_utc,
                    evaluated_at_utc,expires_at_utc)
                VALUES (@id,@org,@actor,@session,'m13-kpi-v1',repeat('a',64),
                    clock_timestamp()-interval '7 days',clock_timestamp(),
                    clock_timestamp(),clock_timestamp()+interval '10 minutes')
                """, ("id", report), ("org", w.A), ("actor", w.Actor), ("session", w.Session)));
            if (valid)
                Assert.Equal(1, await InsertAsync(api, w.A, report, w.Shipment));
            else
                await RefusedAsync("23503", "fk_m13_member_shipment",
                    () => InsertAsync(api, w.A, report, w.Shipment, Guid.NewGuid()));
            await tx.RollbackAsync();
        }
        // Row-level security rules COPY FROM out for this login altogether.
        await RefusedAsync("0A000", null, () => CopyAsync(api, w.A, Guid.NewGuid(), w.Shipment));
    }
}
