using HarborOps.Api.Observability;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace HarborOps.Api.Reporting;

// Performs bounded maintenance independently of report traffic. This process
// never opens notification, replay, audit or source-history cleanup paths.
public sealed class OperationalKpiCleanupService(
    IServiceScopeFactory scopes, IConfiguration configuration,
    ILogger<OperationalKpiCleanupService> logger)
    : BackgroundService
{
    // The approved maintenance interval is at most five minutes. A shorter
    // interval may be configured; a longer or invalid value is ignored.
    private TimeSpan PollInterval => TimeSpan.FromSeconds(
        configuration.GetValue<int?>("M13:IdleCleanupPollSeconds") is { } seconds
            && seconds is >= 1 and <= 300 ? seconds : 300);
    private const int BatchSize = 16;
    private const int MaximumBatchesPerPoll = 8;
    // A sweep that ended at its bound continues soon, so a backlog is worked off well
    // inside the approved 30 minutes while each sweep stays bounded.
    private static readonly TimeSpan BacklogDelay = TimeSpan.FromSeconds(15);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        M17Telemetry.ReportCleanupStarted();
        var backlog = false;
        while (!stoppingToken.IsCancellationRequested)
        {
            // Wait before the first pass. Starting a TestServer or new API
            // instance must not immediately prune a fixture prepared by a
            // separate transaction. Subsequent polls remain bounded.
            var delay = backlog && BacklogDelay < PollInterval ? BacklogDelay : PollInterval;
            backlog = false;
            try { await Task.Delay(delay, stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            { break; }
            try
            {
                backlog = await SweepAsync(stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception error)
            {
                // Do not include database error messages or connection secrets.
                logger.LogWarning("M13 snapshot cleanup failed ({FailureType})",
                    error.GetType().Name);
            }

        }
    }

    private async Task<bool> SweepAsync(CancellationToken ct)
    {
        await using var scope = scopes.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<HarborOpsDbContext>();
        await database.Database.OpenConnectionAsync(ct);
        try
        {
            var connection = (NpgsqlConnection)database.Database.GetDbConnection();
            var removed = 0;
            var saturated = false;
            for (var attempt = 0; attempt < MaximumBatchesPerPoll; attempt++)
            {
                await using var command = new NpgsqlCommand(
                    "SELECT m13_prune_expired_idle(@limit)", connection)
                    { CommandTimeout = 15 };
                command.Parameters.AddWithValue("limit", BatchSize);
                var count = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
                removed += count;
                saturated = count == BatchSize;
                if (!saturated) break;
            }
            if (saturated)
                logger.LogWarning("M13 expired snapshot backlog exceeds one bounded sweep");
            if (removed > 0)
                logger.LogInformation("M13 expired reporting snapshots removed: {Count}",
                    removed);
            // What the sweep left behind: over the bound, or locked by a reader.
            await using var remaining = new NpgsqlCommand(
                "SELECT expired,oldest_seconds FROM m13_expired_backlog()", connection)
                { CommandTimeout = 15 };
            await using var totals = await remaining.ExecuteReaderAsync(ct);
            if (await totals.ReadAsync(ct))
                M17Telemetry.ObserveReportCleanup(totals.GetInt64(0), totals.GetInt64(1));
            return saturated;
        }
        finally
        {
            await database.Database.CloseConnectionAsync();
        }
    }
}
