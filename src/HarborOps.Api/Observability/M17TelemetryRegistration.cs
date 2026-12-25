using System.Diagnostics;
using System.Diagnostics.Metrics;
using OpenTelemetry;
using OpenTelemetry.Context.Propagation;
using OpenTelemetry.Exporter;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace HarborOps.Api.Observability;

public static class M17TelemetryRegistration
{
    // The SDK reserves storage for 2,000 label sets for EVERY metric stream when the stream is created (measurement
    // slots, an index array and a dictionary), whatever is recorded later. All label values here come from closed sets:
    // the largest stream is the request duration with 6 operation families times 6 status classes, 36 label sets. One
    // hundred leaves room above that. A label set beyond the limit is not lost: the SDK adds it to its overflow series.
    public const int MetricCardinalityLimit = 100;

    // One view for all instruments. Two views that match one instrument would export it twice.
    public static MetricStreamConfiguration MetricStream(Instrument instrument) => instrument.Name switch
    {
        "harborops.request.duration" => new ExplicitBucketHistogramConfiguration
        {
            Boundaries = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25,
                0.5, 0.8, 1.0, 2.0, 5.0, 10.0],
            CardinalityLimit = MetricCardinalityLimit
        },
        "harborops.db.operation.duration" => new ExplicitBucketHistogramConfiguration
        {
            Boundaries = [0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
            CardinalityLimit = MetricCardinalityLimit
        },
        _ => new MetricStreamConfiguration { CardinalityLimit = MetricCardinalityLimit }
    };

    public static bool AddM17Telemetry(this WebApplicationBuilder builder)
    {
        var options = M17TelemetryOptions.FromConfiguration(builder.Configuration);
        if (!options.Enabled) return false;

        // Parse W3C trace context only; never propagate arbitrary caller baggage.
        Sdk.SetDefaultTextMapPropagator(new TraceContextPropagator());
        builder.Services.AddSingleton(options);
        builder.Services.AddHostedService<M17HeartbeatService>();
        builder.Services.AddHostedService<M17ReadinessProbeService>();

        builder.Services.AddOpenTelemetry()
            .ConfigureResource(resource => resource.AddService("harborops-api"))
            .WithMetrics(metrics => metrics
                // Custom bounded operation/status categories prevent hostile HTTP
                // method/Host/path values from multiplying native time-series.
                .AddMeter(M17Telemetry.MeterName)
                .AddMeter("otel.sdk.experimental")
                .AddView(MetricStream)
                .AddOtlpExporter(exporter =>
                {
                    exporter.Endpoint = options.Endpoint;
                    exporter.Protocol = OtlpExportProtocol.Grpc;
                    exporter.TimeoutMilliseconds = 1000;
                }))
            .WithTracing(traces => traces
                .SetSampler(new M17BoundedSampler())
                .AddSource(M17Telemetry.TraceSourceName)
                .AddAspNetCoreInstrumentation(instrumentation =>
                {
                    instrumentation.RecordException = false;
                    instrumentation.Filter = context =>
                        !context.Request.Path.StartsWithSegments("/health");
                })
                .AddProcessor(new M17TraceSanitizer())
                .AddProcessor(new BatchActivityExportProcessor(
                    new M17CountingTraceExporter(new OtlpExporterOptions
                    {
                        Endpoint = options.Endpoint,
                        Protocol = OtlpExportProtocol.Grpc,
                        TimeoutMilliseconds = 1000
                    }),
                    maxQueueSize: 2048,
                    scheduledDelayMilliseconds: 1000,
                    exporterTimeoutMilliseconds: 1000,
                    maxExportBatchSize: 256)));
        return true;
    }
}
