using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

namespace HarborOps.ContractTests;

public sealed class RouteMapContractTests
{
    private static string Path(string organization) => "/api/v1/organizations/" + organization + "/route-map";

    [Theory]
    [InlineData("11111111-1111-1111-1111-111111111111")]
    [InlineData("not-an-id")]
    public async Task AnonymousCallersReceiveNoMapData(string organization)
    {
        using var factory = new ApiFactory();
        using var client = factory.CreateClient();
        using var response = await client.GetAsync(Path(organization));
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Contains("no-store", response.Headers.CacheControl?.ToString());
        var body = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("ports", body);
        Assert.DoesNotContain("routeKind", body);
        var json = JsonSerializer.Deserialize<JsonElement>(body);
        Assert.False(string.IsNullOrEmpty(json.GetProperty("correlationId").GetString()));
    }

    [Theory]
    [InlineData("POST")]
    [InlineData("PUT")]
    [InlineData("PATCH")]
    [InlineData("DELETE")]
    public async Task TheMapIsReadOnly(string method)
    {
        using var factory = new ApiFactory();
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(new HttpMethod(method),
            Path("11111111-1111-1111-1111-111111111111")) { Content = JsonContent.Create(new { }) };
        using var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, response.StatusCode);
    }
}
