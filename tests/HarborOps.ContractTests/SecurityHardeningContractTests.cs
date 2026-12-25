using System.Net;
using System.Text;
using HarborOps.Api.Audit;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Xunit;

namespace HarborOps.ContractTests;

// Regression tests for the M20 security review findings F03 and F07.
public sealed class SecurityHardeningContractTests
{
    [Theory]
    [InlineData(1024 * 1024 + 1, HttpStatusCode.RequestEntityTooLarge)]
    // Below the limit the body is read and the request reaches the antiforgery check.
    [InlineData(512 * 1024, HttpStatusCode.Forbidden)]
    public async Task AnonymousRequestBodiesAreBoundedByTheServer(int bytes, HttpStatusCode expected)
    {
        using var factory = new ApiFactory();
        factory.UseKestrel(0); // TestServer does not apply Kestrel limits.
        using var client = factory.CreateClient();
        const string frame = "{\"email\":\"\",\"password\":\"\"}";
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/auth/login")
        {
            Content = new StringContent(frame.Insert(10, new string('a', bytes - frame.Length)),
                Encoding.UTF8, "application/json")
        };
        request.Headers.ExpectContinue = true;
        using var response = await client.SendAsync(request);
        Assert.Equal(expected, response.StatusCode);
    }

    [Theory]
    [InlineData("owner-secret", "replace-with-a-distinct-api-password", "worker-secret")]
    [InlineData("owner-secret", "api-secret", "replace-with-a-distinct-worker-password")]
    [InlineData("replace-with-a-unique-local-password", "api-secret", "worker-secret")]
    public async Task ExampleDatabasePasswordsAreRefusedBeforeAnyRoleIsProvisioned(
        string owner, string api, string worker)
    {
        var options = new DbContextOptionsBuilder<HarborOpsDbContext>().UseNpgsql(
            "Host=127.0.0.1;Port=1;Database=harborops_test;Username=owner;Timeout=2;Password=" + owner)
            .Options;
        await using var database = new HarborOpsDbContext(options);
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?>
            {
                ["AuditRoles:ApiPassword"] = api, ["AuditRoles:WorkerPassword"] = worker
            }).Build();
        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            AuditRoleProvisioner.ProvisionAsync(database, configuration, CancellationToken.None));
        Assert.Equal("Replace the example database passwords before migrating", refused.Message);
    }
}
