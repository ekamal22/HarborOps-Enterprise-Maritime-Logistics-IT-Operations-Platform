using HarborOps.Infrastructure.Persistence;
using HarborOps.Infrastructure.References;
using Microsoft.EntityFrameworkCore;

namespace HarborOps.IntegrationTests;

/// <summary>
/// Inserts ports into a schema held at a migration that predates the M14 coordinate columns,
/// where the current entity mapping cannot be used to write.
/// </summary>
internal static class HistoricalPorts
{
    public static async Task InsertAsync(HarborOpsDbContext db, params PortReference[] ports)
    {
        foreach (var port in ports)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO ports (id, organization_id, reference_code, name, country_code, un_locode,
                    status, source_kind, version, created_at_utc, updated_at_utc)
                VALUES ({port.Id}, {port.OrganizationId}, {port.ReferenceCode}, {port.Name}, {port.CountryCode},
                    {port.UnLocode}, {port.Status}, {port.SourceKind}, {port.Version},
                    {port.CreatedAtUtc}, {port.UpdatedAtUtc})
                """);
    }
}
