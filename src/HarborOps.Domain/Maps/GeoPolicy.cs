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
            value < -limit || value > limit || DecimalPlaces(text) > MaxDecimalPlaces)
            throw new ArgumentException("Invalid coordinate");
        return value;
    }

    // Counted on the text, because parsing rounds to decimal precision and would hide digits such as
    // 1e-30. The text has already been accepted by the parser above.
    private static long DecimalPlaces(string text)
    {
        var mark = text.IndexOfAny(['e', 'E']);
        var mantissa = mark < 0 ? text : text[..mark];
        var exponent = 0;
        if (mark >= 0 && !int.TryParse(text.AsSpan(mark + 1), NumberStyles.AllowLeadingSign,
                CultureInfo.InvariantCulture, out exponent))
            return long.MaxValue;
        var point = mantissa.IndexOf('.');
        var digits = (point < 0 ? mantissa : mantissa.Remove(point, 1)).TrimStart('+', '-');
        var significant = digits.TrimEnd('0');
        if (significant.Length == 0) return 0;
        var fraction = point < 0 ? 0 : mantissa.Length - point - 1;
        return (long)fraction - (digits.Length - significant.Length) - exponent;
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
