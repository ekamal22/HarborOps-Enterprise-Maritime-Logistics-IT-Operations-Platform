using HarborOps.Domain.Maps;
using HarborOps.Domain.Organizations;
using Xunit;

namespace HarborOps.UnitTests;

public sealed class GeoPolicyTests
{
    [Fact]
    public void AbsentCoordinatesStayUnknownRatherThanZero()
    {
        var (latitude, longitude) = GeoPolicy.Coordinates(null, null);
        Assert.Null(latitude);
        Assert.Null(longitude);
    }

    [Theory]
    [InlineData("0", "0", 0, 0)]
    [InlineData("90", "180", 90, 180)]
    [InlineData("-90", "-180", -90, -180)]
    [InlineData("41.015137", "28.979530", 41.015137, 28.979530)]
    [InlineData("1.5e1", "-2E1", 15, -20)]
    [InlineData("1.000000000", "100e-8", 1, 0.000001)]
    [InlineData("0e-30", "-0.0000000000", 0, 0)]
    public void AcceptsCoordinatesInRange(string latitude, string longitude, double lat, double lon)
    {
        var value = GeoPolicy.Coordinates(latitude, longitude);
        Assert.Equal((decimal)lat, value.Latitude);
        Assert.Equal((decimal)lon, value.Longitude);
    }

    [Theory]
    [InlineData("1", null)]
    [InlineData(null, "1")]
    [InlineData("90.000001", "0")]
    [InlineData("-90.000001", "0")]
    [InlineData("0", "180.000001")]
    [InlineData("0", "-180.000001")]
    [InlineData("0.0000001", "0")]
    [InlineData("1e-30", "0")]
    [InlineData("0", "1e-999999999999")]
    [InlineData("0.0000010000000000000000000000000001", "0")]
    [InlineData("41.00000000000000000000000000000001", "0")]
    [InlineData("0", "1e400")]
    [InlineData("NaN", "0")]
    [InlineData("1,5", "0")]
    [InlineData(" 1", "0")]
    [InlineData("", "")]
    public void RejectsPartialImpreciseOrOutOfRangeCoordinates(string? latitude, string? longitude) =>
        Assert.Throws<ArgumentException>(() => GeoPolicy.Coordinates(latitude, longitude));

    [Fact]
    public void MapContractIsSchematicAndBounded()
    {
        Assert.Equal("PlannedSchematic", RouteMapPolicy.RouteKind);
        Assert.Equal((500, 200, 200), (RouteMapPolicy.MaxPorts, RouteMapPolicy.MaxVoyages, RouteMapPolicy.MaxShipments));
    }

    // The map requires reference, voyage and shipment visibility together.
    [Theory]
    [InlineData(OrganizationRole.Analyst, true)]
    [InlineData(OrganizationRole.Manager, true)]
    [InlineData(OrganizationRole.Auditor, false)]
    [InlineData(OrganizationRole.Support, false)]
    [InlineData(OrganizationRole.Administrator, false)]
    public void MapAudienceIsTheIntersectionOfExistingPermissions(OrganizationRole role, bool expected) =>
        Assert.Equal(expected,
            OrganizationPolicy.Allows(role, OrganizationPermission.ViewReferenceData) &&
            OrganizationPolicy.Allows(role, OrganizationPermission.ViewVoyageData) &&
            OrganizationPolicy.Allows(role, OrganizationPermission.ViewShipmentData));
}
