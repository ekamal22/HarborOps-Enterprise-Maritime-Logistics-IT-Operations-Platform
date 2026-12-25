using System.Diagnostics.Metrics;
using HarborOps.Api.Observability;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using OpenTelemetry;
using OpenTelemetry.Metrics;
using Xunit;

namespace HarborOps.IntegrationTests;

// The cost limits of the instrumentation that can be asserted without a clock: what a request allocates, how much
// storage a metric stream reserves, and that neither saving changes an exported series.
public sealed class M17TelemetryOverheadTests
{
    private static readonly string[] Routes =
    [
        "/api/v1/auth/login", "/api/v1/organizations/{organizationId:guid}/ports", "/integrations/v1/tracking-events",
        "/health/ready", "/api/v1/system/baseline"
    ];

    private static readonly int[] Codes = [101, 200, 302, 404, 503, 700];

    private static HttpContext Request(string? route, int status)
    {
        var context = new DefaultHttpContext();
        context.Response.StatusCode = status;
        if (route is not null)
            context.SetEndpoint(new RouteEndpoint(_ => Task.CompletedTask, RoutePatternFactory.Parse(route), 0, null, route));
        return context;
    }

    private sealed record Point(string Metric, string Labels, long Count, double[] Bounds);

    private sealed class Capture(List<Point> points) : BaseExporter<Metric>
    {
        public override ExportResult Export(in Batch<Metric> batch)
        {
            points.Clear();
            foreach (var metric in batch)
                foreach (ref readonly var point in metric.GetMetricPoints())
                {
                    var labels = new List<string>();
                    foreach (var tag in point.Tags) labels.Add(tag.Key + "=" + tag.Value);
                    labels.Sort(StringComparer.Ordinal);
                    var bounds = new List<double>();
                    if (metric.MetricType == MetricType.Histogram)
                        foreach (var bucket in point.GetHistogramBuckets()) bounds.Add(bucket.ExplicitBound);
                    points.Add(new Point(metric.Name, string.Join(",", labels),
                        metric.MetricType == MetricType.Histogram ? point.GetHistogramCount() : 0, bounds.ToArray()));
                }
            return ExportResult.Success;
        }
    }

    private static List<Point> Export(string meter, Action record)
    {
        var points = new List<Point>();
        using var reader = new BaseExportingMetricReader(new Capture(points));
        using var provider = Sdk.CreateMeterProviderBuilder()
            .AddMeter(meter)
            .AddView(M17TelemetryRegistration.MetricStream)
            .AddReader(reader)
            .Build();
        record();
        Assert.True(provider.ForceFlush());
        return [.. points];
    }

    [Fact]
    public void ObservingASuccessfulRequestAllocatesNothing()
    {
        using var listener = new MeterListener();
        long seen = 0;
        listener.InstrumentPublished = (instrument, observer) =>
        {
            if (instrument.Meter.Name == M17Telemetry.MeterName) observer.EnableMeasurementEvents(instrument);
        };
        listener.SetMeasurementEventCallback<double>((_, _, _, _) => Interlocked.Increment(ref seen));
        listener.Start();
        var context = Request(Routes[1], 200);
        var routed = context.GetEndpoint();
        void Observe(int times)
        {
            for (var i = 0; i < times; i++) M17Telemetry.ObserveRequest(context, TimeSpan.FromMilliseconds(5), routed);
        }
        Observe(200);

        var before = GC.GetAllocatedBytesForCurrentThread();
        Observe(1000);
        var allocated = GC.GetAllocatedBytesForCurrentThread() - before;

        Assert.True(Interlocked.Read(ref seen) >= 1200, "the measurements must really have been recorded");
        Assert.True(allocated < 1000, $"1000 observed requests allocated {allocated} bytes");
    }

    [Fact]
    public void EveryOperationAndStatusClassStillHasItsOwnExportedSeries()
    {
        var points = Export(M17Telemetry.MeterName, () =>
        {
            foreach (var route in Routes.Append(null))
                foreach (var code in Codes)
                    M17Telemetry.ObserveRequest(Request(route, code), TimeSpan.FromMilliseconds(7));
            M17Telemetry.ObserveBaselineRead(true, TimeSpan.FromMilliseconds(3));
            M17Telemetry.Heartbeat();
        });

        var durations = points.Where(p => p.Metric == "harborops.request.duration").ToArray();
        string[] operations = ["auth", "organization", "tracking", "health", "business", "other"];
        string[] classes = ["1xx", "2xx", "3xx", "4xx", "5xx", "other"];
        var expected = operations.SelectMany(o => classes.Select(c => $"operation={o},status_class={c}")).Order().ToArray();
        Assert.Equal(expected, durations.Select(p => p.Labels).Order().ToArray());
        Assert.All(durations, p => Assert.True(p.Count >= 1));
        Assert.All(durations, p => Assert.Equal(
            [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.8, 1.0, 2.0, 5.0, 10.0, double.PositiveInfinity], p.Bounds));

        var database = points.Where(p => p.Metric == "harborops.db.operation.duration").ToArray();
        Assert.Contains(database, p => p.Labels == "operation=baseline_read,outcome=success");
        Assert.All(database, p => Assert.Equal([0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, double.PositiveInfinity], p.Bounds));

        // All instruments of the meter are exported once, and no label set reached the overflow series.
        foreach (var name in new[]
                 {
                     "harborops.request.failures", "harborops.telemetry.dropped", "harborops.telemetry.heartbeat",
                     "harborops.db.readiness", "harborops.db.readiness_sample_unix_seconds",
                     "harborops.telemetry.collector_reachable", "harborops.service.running"
                 })
            Assert.Contains(points, p => p.Metric == name);
        Assert.Equal(points.Count, points.Select(p => (p.Metric, p.Labels)).Distinct().Count());
        Assert.DoesNotContain(points, p => p.Labels.Contains("overflow", StringComparison.Ordinal));
        Assert.InRange(expected.Length, 1, M17TelemetryRegistration.MetricCardinalityLimit - 1);
    }

    [Fact]
    public void ALabelSetBeyondTheLimitIsCountedInTheOverflowSeriesAndNotLost()
    {
        using var meter = new Meter("HarborOps.OverflowControl." + Guid.NewGuid().ToString("N"));
        var histogram = meter.CreateHistogram<double>("control.duration", "s");
        const int labelSets = M17TelemetryRegistration.MetricCardinalityLimit * 3;
        var points = Export(meter.Name, () =>
        {
            for (var i = 0; i < labelSets; i++)
                histogram.Record(1, new KeyValuePair<string, object?>("operation", "unbounded-" + i));
        });
        Assert.Equal(labelSets, points.Sum(p => p.Count));
        var overflow = Assert.Single(points, p => p.Labels.Contains("otel.metric.overflow", StringComparison.Ordinal));
        Assert.True(overflow.Count >= labelSets - M17TelemetryRegistration.MetricCardinalityLimit);
        Assert.True(points.Count <= M17TelemetryRegistration.MetricCardinalityLimit + 1);
    }
}
