using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Maps;
using HarborOps.Infrastructure.Organizations;

namespace HarborOps.Api.Maps;

public static class RouteMapEndpoints
{
    private static IResult Failure(HttpContext ctx, int status, string code, string message) =>
        Results.Json(new { code, message, correlationId = ctx.Items["CorrelationId"] }, statusCode: status);

    private static IResult Error(HttpContext ctx, OrganizationAccessError error) =>
        error switch
        {
            OrganizationAccessError.SelectionRequired => Failure(ctx, 409, "organization_selection_required", "Select an organization to continue"),
            OrganizationAccessError.Revoked => Failure(ctx, 403, "organization_access_revoked", "Organization access is no longer available"),
            OrganizationAccessError.NotFound => Failure(ctx, 404, "resource_not_found", "Resource not found"),
            OrganizationAccessError.Forbidden => Failure(ctx, 403, "access_denied", "Access denied"),
            OrganizationAccessError.Invalid => Failure(ctx, 400, "invalid_request", "Invalid request"),
            _ => Failure(ctx, 500, "internal_error", "Request could not be completed")
        };

    public static void MapRouteMapEndpoints(this WebApplication app)
    {
        app.MapGet("/api/v1/organizations/{organizationId}/route-map", async (string organizationId,
            HttpContext ctx, RouteMapStore store, CancellationToken ct) =>
        {
            ctx.Response.Headers.CacheControl = "no-store";
            if (!Guid.TryParse(organizationId, out var org) || org == Guid.Empty ||
                ctx.Request.Query.Count != 0)
                return Error(ctx, OrganizationAccessError.Invalid);
            var result = await store.ReadAsync((CurrentSession)ctx.Items["IdentitySession"]!, org, ct);
            return result.Value is null ? Error(ctx, result.Error) : Results.Ok(result.Value);
        }).RequireAuthorization();
    }
}
