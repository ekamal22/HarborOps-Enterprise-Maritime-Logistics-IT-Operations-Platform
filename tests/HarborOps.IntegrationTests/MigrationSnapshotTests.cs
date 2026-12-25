using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Xunit;

namespace HarborOps.IntegrationTests;

public sealed class MigrationSnapshotTests
{
    [Fact]
    public void ModelSnapshot_MatchesCurrentEntityModel()
    {
        using var db = SnapshotOnlyContext();
        var snapshot = db.GetService<IModelRuntimeInitializer>()
            .Initialize(db.GetService<IMigrationsAssembly>().ModelSnapshot!.Model, designTime: true);
        var current = db.GetService<IDesignTimeModel>().Model;
        var changes = db.GetService<IMigrationsModelDiffer>()
            .GetDifferences(snapshot.GetRelationalModel(), current.GetRelationalModel());
        var details = string.Join("; ", changes.Select(change =>
            change.GetType().Name + " " +
            change.GetType().GetProperty("Table")?.GetValue(change) + "." +
            change.GetType().GetProperty("Name")?.GetValue(change)));
        Assert.False(db.Database.HasPendingModelChanges(), details);
    }

    [Fact]
    public void Migrations_AreDiscoveredInOrder()
    {
        using var db = SnapshotOnlyContext();
        Assert.Equal(
            new[] { "20261030170000_InitialBootstrap", "20261031010000_IdentitySessions", "20261031020000_OrganizationMemberships", "20261031110000_PortVesselReferences", "20261101010000_VoyageContainerReferences", "20261101180000_ShipmentLifecycle", "20261102080000_ShipmentAssignments", "20261103090000_IntegrationSources", "20261103190000_TrackingInboxAndHistory", "20261104180000_AuditEntries", "20261104190000_TrackingWorker", "20261105180000_ShipmentTrackingProjections", "20261107120000_M10CorrectionAuthority", "20261107180000_ShipmentExceptions", "20261107230000_M12ShipmentExportAudit", "20261109010000_M15ScopedNotifications", "20261109020000_M13OperationalKpis",
                "20261110010000_M13TenantReportCapacity",
                "20261112090000_M15MembershipFeedIndexes",
                "20261118190000_M18IncidentLifecycle",
                "20261224120000_M14PortCoordinates",
                "20261225120000_M9ReconciliationClosure",
                "20261225130000_M21TrackingClaimOrder",
                "20261225140000_M13MemberSetIntegrity" },
            db.Database.GetMigrations().ToArray());
    }

    private static HarborOpsDbContext SnapshotOnlyContext()
    {
        var options = new DbContextOptionsBuilder<HarborOpsDbContext>()
            .UseNpgsql("Host=127.0.0.1;Port=1;Database=snapshot_only;Username=snapshot;Password=snapshot")
            .Options;
        return new HarborOpsDbContext(options);
    }
}
