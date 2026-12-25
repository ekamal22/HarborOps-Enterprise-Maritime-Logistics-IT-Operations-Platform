# M21 benchmark protocol and capacity limits

**Status, 2026-12-25:** the workload, harness and index fix exist. The measurement has not run, so G21 has no result yet. Rehearsals check that the harness works; their numbers are not performance results.

Everything below was fixed before any measurement. `scripts/g21/workload.json` is the source of truth. Any change to it needs a new version string.

## Reference workload `g21-ref-v2`

| Part | Full run |
| --- | --- |
| Shipments | 120,000 in tenant T1, 40,000 in T2, 10,000 in T3, 40 in each of 17 event tenants (170,680 in all) |
| References | 40 ports per tenant, 150 voyages per large tenant, 102,000 voyage assignments, 880 containers |
| Settled event history | 40,000 processed events with receipts, effects and attempts |
| Accounts | 36 distinct Managers, members of T1, T2 and T3. For the search rounds 28 work in T1, 4 in T2 and 4 in T3 |
| Search | 18 filter classes, 20 variants each, concurrency 8, 20 warm-up requests per class, then 5 rounds of 200 per class |
| Concurrency ladder | 1, 8, 16 and 32 sessions, 1,400 requests each |
| Search beside events | 900 requests while the worker processes 600 events of the same tenant |
| Exports | 8 users, 45 ticks, 6.7 s apart: 5,000 rows, a medium file, and an oversize request |
| Event drains | 640 events at the default 2 s poll, 6,400 at the shortest permitted poll of 100 ms |
| Deep backlog | 9,500 events in one tenant, then the 10,000 cap |
| Crash | 960 events, worker killed while it holds leases |
| Intake | 440 new events and 110 redeliveries over HTTP at 110 per minute |
| Projection | every shipment touched by the stages above |

The generator uses no clock and no random source. The same definition gives byte-identical load streams, and the runner records their SHA-256 as the fixture hash, checks the row counts in the database, then runs `VACUUM ANALYZE` before the first request. All data is synthetic. Credentials and passwords are random per run, stay outside the fixture hash, and the runner refuses to seal evidence that contains one of them.

## Environment record

The runner writes the commit, tree, clean state, host CPU, memory, power state, Docker engine, image IDs with their source revision, PostgreSQL settings, index definitions and the hash of every harness file. The full run starts only from a clean worktree with images built from HEAD and an idle machine: no other container, less than 10% CPU over one minute, 2 GiB free, and not on battery. It samples container memory and CPU and host CPU every five seconds. If another container appears during the run, the run cannot pass.

## How a result is judged

Expected search pages, export files, event outcomes and projections are computed from the generated rows, never read back from the product. Each response is compared after the timed request, so checking does not slow it. Every raw sample is kept. Percentiles use the nearest rank over all measured samples. Nothing is interpolated or dropped.

Any missing sample, unexpected status, wrong content, missing audit record, duplicate effect or missing resource sample fails the run, whatever the latency.

| ID | Check | Limit | Source |
| --- | --- | --- | --- |
| S1-S4 | Search samples complete, no error, every page equal to the expected page | none missing, 0 wrong | FR-011, protocol |
| S8 | No request of any stage answered 429 | 0 | protocol |
| S5, S6, S7 | Search p95: all requests, each round, each filter class | below 500 ms | NFR-010 |
| L1 | Ladder pages correct at every level. The highest level with p95 below 500 ms and no refusal is recorded as the ceiling | 0 wrong | protocol |
| M1 | Search beside event processing: complete, correct, events still pending at the end | 0 errors | protocol |
| X1, X2, X5 | Exports complete, byte-identical, oversize refused, one audit record each | 0 wrong | FR-013, FR-014 |
| X3, X4 | 5,000-row export p95, and slowest export | 5 s, 25 s | engineering target, M12 budget |
| E-* | Per batch: each event in its one correct state, one effect | 0 wrong | FR-008, NFR-004 |
| E1-E3, E5 | Claim to finish p95; default pace; fastest pace; claim interval at 9,500 pending | 1 s; 0.4/s per tenant; 16/s; 1 s | engineering targets |
| E4, E6, E7, E8 | Oldest first; cap refused then released; leases recovered after a kill; no dead letter | exact | NFR-004, D-006 |
| I1-I3 | Intake accepted, redelivery returns the first receipt, p95 | 0 wrong, 1 s | FR-008, engineering target |
| P1, P2 | Projections correct, pace | 0 wrong, 2.5/s | FR-009, engineering target |
| Q1 | The claim walks the M21 index without a sort and reads fewer buffers than without it, same rows | ordered scan, fewer | NFR-010 |
| R* | Resource samples cover each stage; peak memory of API, worker, PostgreSQL; no crash | 1, 0.5, 3 GiB | engineering targets |

Only the search p95 limit comes from an accepted requirement. The engineering targets were chosen for this milestone and are recorded as a delegated decision in [DECISIONS](DECISIONS.md). Missing one fails the run. It stays a recorded FAIL and is not adjusted after the measurement.

## Working within the product limits

No limit is raised, disabled or bypassed. The product allows each user 180 search requests and 300 API requests per minute. The runner uses 36 distinct users, one session each, and sends at most 170 search requests per user in any 61 seconds. It reserves that budget before each round, ladder level and mixed block, so waiting never falls inside a timed block. A user never has two requests open, because the product serializes requests of one session. Any 429 answer fails the run. The runner signs in at most 18 times in five minutes, below the limit of 20, so opening 36 sessions takes about five minutes. Each export user sends one request every 6.7 seconds, below the limit of 10 per minute and one at a time. Intake stays at 110 per minute, below 120 per peer, and at 7 per minute per source, below 60. The worker keeps its approved lease, attempt, batch and concurrency settings. The fast drain uses 100 ms, the shortest poll its validation permits, and is reported apart from the default.

Event backlogs are loaded with SQL, because the intake limits would need hours to build them. These rows pass the same database constraints and completeness triggers as real intake. The HTTP path is measured on its own.

## Running it

```
node scripts/g21/run.mjs --profile full --evidence E:/HarborOps-Verification/g21/<new-directory>
```

Allow about 60 minutes on an idle machine. The exit code is 0 only for a pass. `status.json` in the evidence directory names the current stage. The run writes the raw samples, plans, logs, `verdict.json` and `report.md`, hashes and archives them, marks them read-only and removes its own containers and volumes. Recompute the verdict from the raw files with `node scripts/g21/evaluate.mjs <evidence-directory>`. Use `--profile rehearsal` for a functional check of about six minutes.

## Bottleneck fixed before the measurement

The worker claims the oldest due event of a tenant while it holds that tenant's lock. No index matched that order, so every claim read and sorted the tenant's whole backlog. The query that looks for tenants with due work also read every due row of every tenant on each poll.

Migration `20261225130000_M21TrackingClaimOrder` adds the partial index `ix_m21_work_claim_order` on (organization, creation time, receipt). The tenant query now asks whether a due row exists instead of removing duplicates from all of them. Both return the same rows as before, and `M21TrackingClaimOrderTests` checks order, delayed retries, expired leases and paging.

Plans on 40,000 settled and 15,900 due events (9,500 in one tenant), PostgreSQL 16.15. Buffers are the evidence. The machine was shared, so times are only indicative:

| Statement | Before | After |
| --- | --- | --- |
| Claim one event | 284 buffers, sorts 9,500 rows | 5 buffers, ordered index scan, no sort |
| Find tenants with due work | 1,156 buffers, full table scan | 61 buffers, one index probe per tenant |

Two details matter for later changes. PostgreSQL does not use the index order when the index predicate lists the claimable states, because it cannot derive that list from the claim's OR condition. The predicate therefore excludes the settled states. And the new tenant query needs the index: without it, it read 18,874 buffers. The runner repeats the claim comparison at a backlog of 9,500 and also stores the real plans of the search statements after the last timed stage.

## Known limits, from the source

These follow from approved settings and are not defects to tune away here. The measurement will put numbers on them.

- **One event per tenant and poll.** Each sweep takes at most one event of each tenant, then waits. At the default 2 s poll a tenant drains about 0.5 events per second (30 per minute), while one source may submit 60 per minute. A tenant with sustained intake above 30 per minute builds a backlog until the 10,000 cap refuses new events. Claiming several events per tenant and sweep, or a shorter default poll, would change the accepted M9 decision and needs its own approval.
- **At most 16 tenants per sweep.** With more than 16 tenants waiting, a tenant is served every second or later sweep, and its rate falls in proportion.
- **Projection pace.** The projector handles 16 shipments every 5 seconds, about 3.2 per second, and verifies each projection again after 5 minutes. Beyond about 960 tracked shipments the verification round takes longer than 5 minutes, and new changes wait for their place in the round.
- **Free-text search reads the whole tenant** when few or no rows match, in parallel workers. Its cost grows with the tenant's shipment count, and concurrent misses compete for CPU. A trigram index is the known remedy, but it adds an extension and write cost, so it waits until the measured text classes need it.
- **Exports stop at 5,000 rows, 10 MiB or 25 seconds.** Larger result sets are refused, not truncated.
- **The default intake check counts unresolved rows** of the tenant for each new event, at most 10,000 index entries.

## Checks before the measurement, 2026-12-25

These prove function only. The machine was shared with other work.

| Check | Result |
| --- | --- |
| Rehearsal 1 at `f0f60b4a` | FAILED on R1 alone: blocking steps of the runner starved the resource sampler. The sampler now runs in its own process. Archive SHA-256 `015d37922a11c11813252a1bbfac7eceaf88af036c7a690ee2eaec0893b8a41f` |
| Rehearsal 2 at `5556164a` | REHEARSAL_FUNCTIONAL_PASS, 44 of 44 checks, 5.1 minutes. Archive SHA-256 `8c83f62ce32d6a516d02c6682e233371ffae0353fc7f05281dcbb8457c51229c` |
| Affected PostgreSQL test classes at `f0f60b4a` | 70 of 75 passed. Three needed a runner setting, one held an old migration count, one was an error in the new test |
| The three classes with those failures and the migration list, at `5556164a` | 8 of 8 passed, none skipped. Only test code changed between the two commits under `src` and `tests` |
| Harness tests, `node --test scripts/g21/g21.test.mjs` | 51 of 51 passed |

Plan probes, test results and logs: archive SHA-256 `9d8c74e0bcbd5985dada5167c64a43961b2306655539131179b58263edb9357b`. The rehearsals ran before the per-user request limits of M20-04 were on this branch, so the harness has not yet met those limits on a running product.
