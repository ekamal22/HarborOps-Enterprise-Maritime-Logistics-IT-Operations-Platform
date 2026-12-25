# G17 P09 Overhead Reduction and Readiness Cancellation: Result

**Recorded:** 2026-12-25. Branch `perf/g17-overhead-20261225`, base `e69e0366`.
**P09 status:** unchanged, QUALIFIED PASS with the obligation to re-measure before G24. **The re-measurement has not been made.** Nothing in this document is a P09 result, and the f6 and m3 failures stay on record.
**Rules fixed beforehand:** [protocol](M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md), committed as `a2e9a630` before any diagnostic or product change, with amendment 1.

## 1. Where the memory overhead comes from

The five raw P09 records kept in the repository (f6, f7, r1c, r2, r3) show the same shape. The telemetry-off process peaks near 122 MiB and the telemetry-on process near 137 MiB. The gap is widest in the first half of a row and has shrunk to about 5 MiB at its end. A cost that grew with requests would do the opposite, so the gap is mostly a fixed start-up cost.

One attribution run on the base source (two rows per mode, in-process probe, figures at the end of the row) splits the fixed cost by kind:

| Kind | Off | On | Added by telemetry |
| --- | ---: | ---: | ---: |
| Large-object heap | 0.09 MiB | 3.93 MiB | **+3.84 MiB** |
| Mapped assemblies (4 more) | 64.98 MiB | 67.54 MiB | +2.56 MiB |
| Compiled code and loader (about 1,470 more methods) | 45.48 MiB | 47.47 MiB | +1.99 MiB |
| Generation 2 heap | 6.96 MiB | 8.00 MiB | +1.03 MiB |
| Native heap and other anonymous memory | 25.36 MiB | 25.73 MiB | +0.39 MiB |
| Allocated in total over the row | 616.6 MiB | 625.7 MiB | +9.1 MiB (+1.5 percent) |

The largest single item is storage nobody uses. The metrics SDK reserves room for 2,000 label sets for every metric stream when the stream is created. The largest stream here has 36 (six operation families times six status classes). The other items are the code of the telemetry libraries themselves.

**Limits of this finding.** The probe distorts the garbage collector, and the peaks of that run did not show the P09 gap (telemetry off peaked higher). The table explains about 9 MiB of fixed cost. It does not explain the whole difference of about 15 MiB at the peak, which also depends on when the server garbage collector returns memory.

## 2. What was changed

| Change | File | Effect |
| --- | --- | --- |
| Every metric stream reserves 100 label sets instead of 2,000 | `M17TelemetryRegistration.cs` | Removes most of the large-object storage. A label set beyond the limit is counted in the overflow series of the SDK, not lost |
| Status class from constants, route check without LINQ | `M17Telemetry.cs` | An observed request allocates nothing. Before, 88 bytes. This code also runs with telemetry off, so both modes gain equally |

Unchanged: every signal, label value, bucket bound, alert, dashboard series, the sampling rate, the privacy rules, the export intervals and the default-off behavior. The measurement scripts, limits and overlays have the blobs locked in the protocol.

Considered and not done:

- **Garbage collector settings.** They would move the telemetry-off figure as well, and a different denominator is not a smaller overhead.
- **Fewer exporters, longer intervals or less sampling.** That trades signals or freshness for the number.
- **The three serialization buffers of the exporter.** They are internal to the SDK and not configurable.
- **The tracking worker.** It has the same default reservation. P09 does not measure it, so it was left alone. The same one-line view would apply.

## 3. Comparison of base and candidate

@@COMPARE@@

## 4. Expected effect on the two limits

@@EXPECT@@

## 5. Readiness: provider cancellation timeout

@@CANCEL@@

## 6. Tests

@@TESTS@@

## 7. The measurement still to be made

Precondition: the integrated source is frozen, the worktree is clean and the machine is idle. Run in the worktree at that source:

```
node scripts/g17-overhead-session.mjs run --kind counted --run n1 --sha <sha> --out E:\HarborOps-Verification\g17-overhead\n1
node scripts/g17-overhead-session.mjs run --kind counted --run n2 --sha <sha> --out E:\HarborOps-Verification\g17-overhead\n2
node scripts/g17-overhead-session.mjs run --kind counted --run n3 --sha <sha> --out E:\HarborOps-Verification\g17-overhead\n3
node scripts/g17-overhead-session.mjs judge E:\HarborOps-Verification\g17-overhead\n1 E:\HarborOps-Verification\g17-overhead\n2 E:\HarborOps-Verification\g17-overhead\n3
```

At least 10 minutes between runs. All three are executed even if one fails. Exit code 3 means the preflight refused and nothing was started.

@@REHEARSAL@@

## 8. Evidence

@@EVIDENCE@@
