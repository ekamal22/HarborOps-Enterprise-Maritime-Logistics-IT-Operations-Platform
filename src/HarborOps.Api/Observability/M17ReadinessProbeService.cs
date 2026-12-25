using Microsoft.Extensions.Diagnostics.HealthChecks;

namespace HarborOps.Api.Observability;

// Separate from /health/ready. Measurements do not alter endpoint contracts
// or make the collector a required dependency.
public sealed class M17ReadinessProbeService(HealthCheckService health) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await ProbeAsync(stoppingToken);
        // The first probe ends the start-up work of telemetry (provider, exporters, first database model). Collect what
        // it left behind once, before load arrives. Measured: when the first full collection happens only under load,
        // the collector settles on a heap about 13 MiB larger and keeps it for the first half minute. This runs once
        // per process, only with telemetry on.
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Forced, blocking: true);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
        while (await timer.WaitForNextTickAsync(stoppingToken))
            await ProbeAsync(stoppingToken);
    }

    private async Task ProbeAsync(CancellationToken cancellationToken)
    {
        try
        {
            // DatabaseReadinessCheck already records the result and duration.
            // Filtering by the ready tag excludes any optional monitoring service.
            await health.CheckHealthAsync(
                registration => registration.Tags.Contains("ready"), cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // Graceful stop does not mean database failure.
        }
        catch (Exception)
        {
            // Never emit provider exception text or credentials.
            M17Telemetry.ObserveDatabaseReadiness(false, TimeSpan.Zero);
        }
    }
}
