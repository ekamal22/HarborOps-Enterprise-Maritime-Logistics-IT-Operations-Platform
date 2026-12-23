using System.Globalization;

namespace HarborOps.Domain.Maps;

/// <summary>
/// Rules for recorded port coordinates. A port has either a complete coordinate pair or none.
/// Missing coordinates are reported as unknown; they are never defaulted or derived.
/// </summary>
public static class GeoPolicy
{
    public const int MaxDecimalPlaces = 6;

    public static (decimal? Latitude, decimal? Longitude) Coordinates(string? latitude, string? longitude)
    {
        if (latitude is null && longitude is null) return (null, null);
        if (latitude is null || longitude is null)
            throw new ArgumentException("Latitude and longitude must be supplied together");
        return (Value(latitude, 90m), Value(longitude, 180m));
    }

    private static decimal Value(string text, decimal limit)
    {
        if (!decimal.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint |
                NumberStyles.AllowExponent, CultureInfo.InvariantCulture, out var value) ||
            value < -limit || value > limit ||
            decimal.Round(value, MaxDecimalPlaces) != value)
            throw new ArgumentException("Invalid coordinate");
        return value;
    }
}

/// <summary>Contract constants and selection rules of the planned route map.</summary>
public static class RouteMapPolicy
{
    public const string RouteKind = "PlannedSchematic";
    public const int MaxPorts = 500;
    public const int MaxVoyages = 200;
    public const int MaxShipments = 200;
}
