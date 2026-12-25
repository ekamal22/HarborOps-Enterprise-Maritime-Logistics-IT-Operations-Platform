# G17 P09 Overhead Reduction: Pre-registered Protocol

**Recorded:** 2026-12-25, before any diagnostic run, any product change and any P09 measurement of this work.
**Base source:** `e69e0366` (`main`), branch `perf/g17-overhead-20261225`.
**Obligation:** [P09 decision](M17_G17_P09_QUALIFIED_PASS_DECISION_20261116.md), binding items 2 and 4: optimize observability overhead and re-measure it before G24 under unchanged limits.
**Status of P09 until the counted runs below exist:** QUALIFIED PASS, unchanged. The f6 and m3 failures stay on record, unedited.

This file is committed first so that the design, the run count and the decision rule cannot be adjusted after seeing data. Later changes are allowed only as dated amendments made before the first counted run.

## 1. What stays fixed

| Item | Value |
| --- | --- |
| Limits | Pooled p95 over three matched pairs at most +10 percent for **each** of the two routes; mean paired peak memory at most +15 percent |
| Measurement code | `scripts/check-g17-performance.mjs`, git blob `a8d0aad3c3c832306697a39825dc57d6345ded6e` |
| Verifier | `scripts/g17-p09-review.mjs`, blob `ef29f048d04ca30c6db2465cd68d7c84996c1055`; `scripts/check-g17-p09-review.mjs`, blob `5e9d4a712e6f2c999531b9971ac52ca8cb9e0e58` |
| Preceding stage | `scripts/check-g17-cardinality-memory.mjs`, blob `b5f8d522b5ec70c1f0902e3418c978fab208a054` |
| Telemetry-off overlay | `compose.m17.telemetry-off.override.yaml`, blob `6abae8042938ff8fb2a1d6f17a5977a933f34c10`; the only difference between the modes is `M17__Enabled` |
| Per run | Three rounds, off then on, on then off, off then on; 160 warm-up requests per mode; concurrency 8; 1,200 samples per route per mode per round; peak memory from `docker stats` |

The first two blobs are identical at the sources of f6 and f7 (`5b1dcc41`), m3 and m4 (`634053c4`) and the integrated tree. The harness refuses to start if any of these blobs differs.

## 2. Diagnostic work allowed before the measurement

Diagnostics locate cost. They are not P09 results and are never quoted as one.

1. **Counted quantities** that do not depend on machine load: bytes allocated per call, allocation and retained size of provider structures, number of methods and IL bytes compiled, assemblies loaded.
2. **Memory attribution** of one API process with telemetry on and off after a fixed request sequence: managed heap, compiled code, native heap and mapped files. No request latency is recorded or printed.
3. The comparison of candidate changes uses these quantities only. `scripts/check-g17-performance.mjs` is not used to choose between candidates.

Rules for the change itself: every required signal, label value, alert, dashboard series, sampling rate, privacy rule and default-off behavior stays. No setting is changed that would raise the telemetry-off figure, because a larger denominator would improve the ratio without reducing the cost. A change that affects both modes is allowed only if it is justified on its own, and it is disclosed with its effect on both modes.

## 3. The harness

`scripts/g17-overhead-session.mjs` builds one fresh disposable stack from the exact clean SHA with the same compose files as the G17 campaign, waits for readiness, runs the cardinality and memory stage, then the unmodified P09 stage, then the unmodified recalculation. It writes the evidence, a SHA-256 manifest and the stage list, and removes only its own project.

**Disclosed difference from the full campaign:** the earlier fault, browser and retention stages do not run before P09. Both modes of every pair share that context, the preceding stage is kept, and the API process is recreated for each of the six rows as before.

**Rehearsal.** The harness is rehearsed for function while other work runs on the machine. A rehearsal is labelled `rehearsal` in its evidence, is retained, and is never counted, whatever it shows. Its figures are not used to accept or reject a product change.

## 4. Counted runs

1. **Exactly three counted runs, `n1`, `n2`, `n3`,** on one frozen integrated SHA, on an idle machine, one after another, with at least 10 minutes between runs. All three are executed even if an earlier one fails. There is no early stop and no fourth run.
2. **A run counts** when `m17-performance-raw.json` holds six rows, three pairs and a result of PASS or FAIL. A counted run is never replaced or repeated.
3. **An aborted attempt** stopped before that file was complete (Docker stopped, sleep, build failure). It is retained and labelled `aborted`. At most two replacements exist in total.
4. The preflight `docs/m17-s25-p09-controlled-protocol-20261115/preflight.ps1` must pass before each run with its committed thresholds. A failed preflight is recorded and is not an attempt.
5. No row, pair, round or run is excluded, trimmed or reweighted.
6. If the combined campaign for the wave also executes the G17 P09 stage, its result is reported next to the three runs under the name `c0` and is held to the same limits.

## 5. Decision rule

| Outcome | Record |
| --- | --- |
| `n1`, `n2`, `n3` (and `c0` if it exists) each PASS on their own | The pre-G24 re-measurement obligation is met at that SHA. All pair outliers are listed. f6 and m3 remain recorded failures of earlier sources |
| Any counted run fails either limit | The obligation is **NOT MET** at that SHA. The failing run is reported with its rows. A new measurement needs a new source change and a new dated protocol amendment |
| Fewer than three counted runs after the permitted replacements | **NOT ESTABLISHED** |

This rule is stricter than the earlier reading, in which four of five runs passed: here one failure is enough.

The cardinality and memory stage keeps its own limit (at most 15 percent per pair). Its result is reported separately. A failure there is a G17 finding even when P09 passes.

Characterization that is reported and is not a gate: per-pair increases, medians, the worst 100-sample window of each row, and the memory samples over time for each mode.

## Amendments

**Amendment 1, 2026-12-25, before any counted run and before any candidate was compared.** The first attribution run (base source only) showed that the in-process probe distorts what it measures: it allocates every second and shifts the garbage collector, and with it the telemetry-off process peaked higher than the telemetry-on process, the reverse of all five preserved P09 records. Section 2 item 2 therefore also allows rows without the probe, in which only the total memory of the container is read from outside after the same fixed request sequence. Still no latency is recorded, no limit is applied, and no such figure is quoted as a P09 result. Sections 1, 3, 4 and 5 are unchanged.

**Amendment 2, 2026-12-25, before any counted run.** Eight probe-free rows, four per image, reproduced the telemetry-off curve of the preserved P09 records and showed no lower peak for the first candidate (bounded metric storage). To find what makes up the peak, probe-free rows may also read the memory map that the kernel keeps for the process, from outside, after each total. The conditions of amendment 1 apply. Sections 1, 3, 4 and 5 are unchanged.

**Amendment 3, 2026-12-25, before any counted run and before the second candidate was run.** The probe may also run in a quiet variant that only notes garbage collections. It showed that the peak depends on the first full collection: during start-up it leaves about 45 MiB committed, under load about 59 MiB. The second and last candidate adds one full collection after the start-up of telemetry. Its rule is fixed here: two telemetry-off rows and six telemetry-on rows, probe-free. **All six on-rows below 130 MiB:** both changes stay. **Otherwise** the collection and the bounded metric storage are both removed, because neither lowers the peak, and the memory overhead is reported as not reduced. No third candidate is tried. Sections 1, 3, 4 and 5 are unchanged.
