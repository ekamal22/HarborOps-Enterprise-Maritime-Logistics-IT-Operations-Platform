using HarborOps.Domain.Maps;
using HarborOps.Domain.Organizations;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Organizations;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace HarborOps.Infrastructure.Maps;

public sealed record MapPosition(decimal Latitude, decimal Longitude);
public sealed record MapPort(Guid Id, string ReferenceCode, string Name, string CountryCode,
    string? UnLocode, string Status, string SourceKind, MapPosition? Position);
public sealed record MapVoyage(Guid Id, string ReferenceCode, string VoyageStatus,
    Guid OriginPortId, Guid DestinationPortId, DateTimeOffset? PlannedDepartureAtUtc,
    DateTimeOffset? PlannedArrivalAtUtc, string SourceKind);
public sealed record MapShipment(Guid Id, string ReferenceCode, string? DisplayName,
    string WorkflowStatus, Guid OriginPortId, Guid DestinationPortId,
    DateTimeOffset? PlannedDepartureAtUtc, DateTimeOffset? PlannedArrivalAtUtc, string SourceKind);
public sealed record MapTruncation(bool Ports, bool Voyages, bool Shipments);
public sealed record RouteMap(string RouteKind, bool Simulated, IReadOnlyList<MapPort> Ports,
    IReadOnlyList<MapVoyage> Voyages, IReadOnlyList<MapShipment> Shipments, MapTruncation Truncated);
public sealed record RouteMapResult(RouteMap? Value, OrganizationAccessError Error);

/// <summary>
/// Read model for the planned route map. It exposes only recorded ports, recorded planned
/// voyages and shipments of the selected organization. Voyage and shipment statuses are the values
/// recorded in the application, not live transport status. It holds no vessel positions, no actual
/// times and no arrival estimate.
/// </summary>
public sealed class RouteMapStore(HarborOpsDbContext db, OrganizationStore organizations, TimeProvider clock)
{
    // Every permission is required: the map combines reference, voyage and shipment data.
    private static readonly OrganizationPermission[] Required =
    [
        OrganizationPermission.ViewReferenceData,
        OrganizationPermission.ViewVoyageData,
        OrganizationPermission.ViewShipmentData
    ];

    // Lock order matches M3 and M4: organization, session, account. Writers take the
    // organization row for update, so the reads below observe one consistent state.
    private async Task<OrganizationAccessError> ScopeAsync(CurrentSession session, Guid orgId,
        CancellationToken ct)
    {
        await db.Organizations.FromSqlInterpolated(
            $"SELECT * FROM organizations WHERE id = {orgId} FOR SHARE").AsNoTracking().SingleOrDefaultAsync(ct);
        var active = await db.AuthSessions.FromSqlInterpolated(
            $"SELECT * FROM auth_sessions WHERE id = {session.SessionId} FOR SHARE").AsNoTracking().SingleOrDefaultAsync(ct);
        if (active is null || active.UserId != session.UserId ||
            active.RevokedAtUtc != null || active.IdleExpiresAtUtc <= clock.GetUtcNow() ||
            active.AbsoluteExpiresAtUtc <= clock.GetUtcNow())
            return OrganizationAccessError.Revoked;
        if (active.SelectedOrganizationId is null) return OrganizationAccessError.SelectionRequired;
        if (active.SelectedOrganizationId != orgId) return OrganizationAccessError.NotFound;
        var user = await db.AuthUsers.FromSqlInterpolated(
            $"SELECT * FROM users WHERE id = {session.UserId} FOR SHARE").AsNoTracking().SingleOrDefaultAsync(ct);
        if (user is null || user.Status != "Active" || user.SecurityVersion != active.SecurityVersion)
            return OrganizationAccessError.Revoked;
        foreach (var permission in Required)
        {
            var scope = await organizations.ResolveAsync(session.UserId, session.SessionId, orgId, permission, ct);
            if (scope.Value is null) return scope.Error;
        }
        return OrganizationAccessError.None;
    }

    public async Task<RouteMapResult> ReadAsync(CurrentSession session, Guid orgId, CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var access = await ScopeAsync(session, orgId, ct);
        if (access != OrganizationAccessError.None) return new(null, access);

        var voyages = await db.Voyages.AsNoTracking()
            .Where(x => x.OrganizationId == orgId && x.RecordStatus == "Active" && x.VoyageStatus != "Cancelled")
            .OrderBy(x => x.ReferenceCode).ThenBy(x => x.Id)
            .Take(RouteMapPolicy.MaxVoyages + 1)
            .Select(x => new MapVoyage(x.Id, x.ReferenceCode, x.VoyageStatus, x.OriginPortId,
                x.DestinationPortId, x.PlannedDepartureAtUtc, x.PlannedArrivalAtUtc, x.SourceKind))
            .ToListAsync(ct);
        var shipments = await db.Shipments.AsNoTracking()
            .Where(x => x.OrganizationId == orgId && x.RecordStatus == "Active" && x.WorkflowStatus != "Cancelled")
            .OrderBy(x => x.ReferenceCode).ThenBy(x => x.Id)
            .Take(RouteMapPolicy.MaxShipments + 1)
            .Select(x => new MapShipment(x.Id, x.ReferenceCode, x.DisplayName, x.WorkflowStatus,
                x.OriginPortId, x.DestinationPortId, x.PlannedDepartureAtUtc, x.PlannedArrivalAtUtc,
                x.SourceKind))
            .ToListAsync(ct);
        var moreVoyages = Trim(voyages, RouteMapPolicy.MaxVoyages);
        var moreShipments = Trim(shipments, RouteMapPolicy.MaxShipments);

        var ports = await db.Ports.AsNoTracking()
            .Where(x => x.OrganizationId == orgId && x.Status == "Active")
            .OrderBy(x => x.ReferenceCode).ThenBy(x => x.Id)
            .Take(RouteMapPolicy.MaxPorts + 1)
            .ToListAsync(ct);
        var morePorts = Trim(ports, RouteMapPolicy.MaxPorts);

        // Route endpoints are always described, including archived ports and ports beyond the cap.
        var listed = ports.Select(x => x.Id).ToHashSet();
        var missing = voyages.SelectMany(x => new[] { x.OriginPortId, x.DestinationPortId })
            .Concat(shipments.SelectMany(x => new[] { x.OriginPortId, x.DestinationPortId }))
            .Where(id => !listed.Contains(id)).Distinct().ToArray();
        if (missing.Length != 0)
            ports.AddRange(await db.Ports.AsNoTracking()
                .Where(x => x.OrganizationId == orgId && missing.Contains(x.Id))
                .ToListAsync(ct));
        await tx.CommitAsync(ct);

        var mapped = ports
            .OrderBy(x => x.ReferenceCode, StringComparer.Ordinal).ThenBy(x => x.Id)
            .Select(x => new MapPort(x.Id, x.ReferenceCode, x.Name, x.CountryCode, x.UnLocode,
                x.Status, x.SourceKind,
                x.Latitude.HasValue && x.Longitude.HasValue
                    ? new MapPosition(x.Latitude.Value, x.Longitude.Value) : null))
            .ToList();
        return new(new RouteMap(RouteMapPolicy.RouteKind, true, mapped, voyages, shipments,
            new MapTruncation(morePorts, moreVoyages, moreShipments)), OrganizationAccessError.None);
    }

    private static bool Trim<T>(List<T> rows, int limit)
    {
        if (rows.Count <= limit) return false;
        rows.RemoveRange(limit, rows.Count - limit);
        return true;
    }
}
