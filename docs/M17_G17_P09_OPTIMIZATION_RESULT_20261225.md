# G17 P09 Overhead Reduction and Readiness Cancellation: Result

**Recorded:** 2026-12-25. Branch `perf/g17-overhead-20261225`, base `e69e0366`.
**P09 status:** unchanged, QUALIFIED PASS with the obligation to re-measure before G24. **The re-measurement has not been made.** Nothing in this document is a P09 result, and the f6 and m3 failures stay on record.
**Rules fixed beforehand:** [protocol](M17_G17_P09_OPTIMIZATION_PROTOCOL_20261225.md), committed as `a2e9a630` before any diagnostic or product change, with amendments 1 to 3. The tested product source is `cd9b807f`.

**In one paragraph:** the memory peak of telemetry was mostly a matter of when the garbage collector makes its first full collection. The change moves that collection to the start-up. **It does not make telemetry lighter:** its code, assemblies and data are the same size apart from about 1.6 MiB of unused metric storage. No steady latency cost per request was found, so nothing in this work can be expected to change p95.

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

That is about 9 MiB of fixed cost. It does not explain the peak. Rows without a probe in the process, with the memory map read from outside, do: at the peak every kind except the managed heap differs by at most 3 MiB, and a telemetry-on process is in one of two states.

| First full (generation 2) collection | Heap committed | Container peak | Seen in |
| --- | ---: | ---: | --- |
| During start-up, at about 30 MiB allocated | 45 to 48 MiB | 122 to 125 MiB | Every row with telemetry off, some with telemetry on |
| Only under load, at about 73 MiB allocated | 58 to 61 MiB | 137 to 139 MiB (131 to 140 where only the peak was read) | Telemetry on |

In the second state the collector settles on a larger heap and keeps it for the first half minute, which is where the P09 peak is taken. The collection times were recorded for two rows of each kind; for the other rows the state is inferred from the peak.

**Latency.** The preserved raw samples were compared by quantile. In the three controlled runs (r1c, r2, r3) the median of the authorized route moves by 0 to 2 percent and the pooled p95 of both routes by -8 to +4 percent. The f6 failure is a tail burst in the first third of its rows: there the authorized p95 is 67 percent higher while the median is 15 percent lower. The cause of the burst is still unknown. For m3 the [record](M17_G17_CONSOLIDATED_FINAL_REMEDIATION_20261117.md) describes a tail disturbance through one whole row with equal medians. Its raw samples no longer exist and could not be examined again.

## 2. What was changed

| Change | File | Effect |
| --- | --- | --- |
| One full collection after the first readiness probe, once per process, only with telemetry on | `M17ReadinessProbeService.cs` | Moves the first full collection from the load phase to the start-up |
| Every metric stream reserves 100 label sets instead of 2,000 | `M17TelemetryRegistration.cs` | Large-object storage at the end of a row falls from 3.98 to 2.38 MiB. **On its own it did not lower the peak.** A label set beyond the limit is counted in the overflow series of the SDK, not lost |
| Status class from constants, route check without LINQ | `M17Telemetry.cs` | An observed request allocates nothing. Before, 88 bytes, which is not measurable in latency. This code also runs with telemetry off, so both modes gain equally |

Unchanged: every signal, label value, bucket bound, alert, dashboard series, the sampling rate, the privacy rules, the export intervals and the default-off behavior. The measurement scripts, limits and overlays have the blobs locked in the protocol.

Considered and not done:

- **Garbage collector settings.** They would move the telemetry-off figure as well, and a different denominator is not a smaller overhead.
- **Fewer exporters, longer intervals or less sampling.** That trades signals or freshness for the number.
- **The three serialization buffers of the exporter.** They are internal to the SDK and not configurable.
- **The tracking worker.** It has the same default reservation. P09 does not measure it, so it was left alone. The same one-line view would apply.

## 3. Comparison of base and candidate

Peak container memory after the fixed request sequence, probe-free or with the collection-only probe. Other work ran on the machine. These are diagnostic figures, not P09 results.

| Source | Telemetry | Rows | Peaks in MiB | Mean |
| --- | --- | ---: | --- | ---: |
| Base | on | 7 | 125.8, 139.6, 137.8, 139.3, 124.3, 124.1, 124.3 | 130.7 |
| Bounded metric storage only | on | 7 | 130.8, 138.2, 138.4, 134.1, 137.3, 138.5, 138.3 | 136.5 |
| Bounded storage and start-up collection | on | 6 | 124.7, 123.5, 123.1, 123.5, 123.5, 124.2 | 123.8 |
| All three sources | off | 14 | 120.3 to 123.7 | 121.8 |

The first candidate was worse than the base: with less memory in use at start-up the early collection did not happen, and every row peaked above 130 MiB. The rule for the second candidate was committed before it ran (amendment 3): all six rows below 130 MiB, or both changes are removed. All six were at or below 124.7 MiB, so both stay.

## 4. Expected effect on the two limits

| Limit | Expectation | Basis |
| --- | --- | --- |
| Mean paired peak memory, at most +15 percent | Should pass with more room than before (+5.9 to +13.8 percent in the five preserved runs) | Section 3. An on-process that still misses the early collection would return to about +13 percent |
| Pooled p95 per route, at most +10 percent | **Unchanged by this work.** Two of the nine complete runs from f6 to m4 (f6, m3) failed it | No steady cost was found to remove. A tail disturbance like those of f6 and m3 can fail a run again |

Both limits can be met with every required signal in place: seven of those nine runs did so. It is not certain that three runs in a row will. The protocol asks for that, and one failure is reported as NOT MET.

## 5. Readiness: provider cancellation timeout

Follow-up from the G17 post-merge list: "optional database provider cancellation-timeout edge case". The check lowers the connect, command and cancellation limits of the provider for its own connection. Two values of `Cancellation Timeout` were handled wrongly:

| Configured | Before | Now |
| --- | --- | --- |
| `0` (no limit of its own) | Kept. When the command timed out at 3 seconds and the server never answered the cancel request, Npgsql 10.0.3 waited a second full command timeout. The check answered only at its hard limit of 4.5 seconds and its connection was still open half a second later | Replaced by 300 ms. The provider gives up first and the connection is closed when the check answers |
| `-1` (skip the wait, the tightest setting) | Raised to 300 ms, against the rule that a limit is never raised | Kept |

**Severity: low.** The default (2,000 ms) was always lowered to 300 ms, the approved five second bound held in every case, and the wait ended by itself, so connections could not pile up without limit. Business connections are not affected.

The first two versions of the test passed on the old code and proved nothing: the test server closed the connection during the encryption request, the cancel request failed, and the provider gave up at once. The final test answers that request and requires that exactly one real cancel request was delivered.

## 6. Tests

| Check | Result |
| --- | --- |
| `M17ReadinessCancellationTests` on the previous product files | 30 run, 27 passed, **3 failed** as intended (limits for `0` and `-1`, open connection for `0`) |
| `M17ReadinessCancellationTests` on the new files | 30 of 30 passed |
| `M17TelemetryOverheadTests` on the previous `M17Telemetry.cs` | 3 run, **1 failed** as intended (88,000 bytes for 1,000 requests) |
| All M17 integration classes at `cd9b807f` | 118 of 118 passed, none skipped |
| M17 contract tests at `cd9b807f` | 8 of 8 passed, none skipped |
| Node tests of the G17 runner list plus `g17-overhead-protocol.test.mjs` | 499 of 499 passed |

No test covers the start-up collection itself. Its evidence is section 3.

## 7. The measurement still to be made

Precondition: the integrated source is frozen, the worktree is clean and the machine is idle. Run in the worktree at that source:

```
node scripts/g17-overhead-session.mjs run --kind counted --run n1 --sha <sha> --out E:\HarborOps-Verification\g17-overhead\n1
node scripts/g17-overhead-session.mjs run --kind counted --run n2 --sha <sha> --out E:\HarborOps-Verification\g17-overhead\n2
node scripts/g17-overhead-session.mjs run --kind counted --run n3 --sha <sha> --out E:\HarborOps-Verification\g17-overhead\n3
node scripts/g17-overhead-session.mjs judge E:\HarborOps-Verification\g17-overhead\n1 E:\HarborOps-Verification\g17-overhead\n2 E:\HarborOps-Verification\g17-overhead\n3
```

At least 10 minutes between runs. All three are executed even if one fails. Exit code 3 means the preflight refused and nothing was started.

Exit code 4 means the result is complete but the stack was not removed; remove it before the next run.

**Rehearsal `rehearsal-a`** (2026-12-25, source `cd9b807f`, other work on the machine): every measurement stage ran and all six rows were recorded in 6.5 minutes with cached image layers. It is not counted and its figures decide nothing. Its removal step failed because the PowerShell 7 folder on the evidence drive had lost its libraries. The stack was removed afterwards with the same script under Windows PowerShell (9 containers, 4 networks). The harness now uses that shell, tries it before it starts, and reports a failed removal. The corrected harness has not been run from start to end.

**Expected duration:** 8 to 12 minutes per run with the preflight and an uncached build, so about 45 to 60 minutes for three runs with their pauses.

## 8. Evidence

Folder `E:\HarborOps-Verification\g17-overhead` (diagnostic rows, test results, rehearsal, scripts), archived as `E:\HarborOps-Verification\g17-overhead-archive\g17-overhead-diagnostics-20261225.tar.gz`.

- Archive SHA-256: `b1978b23f726b683a5cf3d649a563a80dd46ddde315a389f3925a7e2a6ba57fc`
- Manifest `SHA256SUMS.all` SHA-256: `5504bec1b9deb1a41dbd6301c25d8ab2342bcf519bc21fca95a17ebb5149db5e`
