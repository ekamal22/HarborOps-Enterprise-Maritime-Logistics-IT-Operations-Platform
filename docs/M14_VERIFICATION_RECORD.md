# M14 verification record (gate G14)

Status: one full local campaign was run. The map checks passed; the campaign as a whole did not. G14 is not accepted and no independent review is claimed.

## Frozen run

- Commit: `60aab6217e3deadeb8b93dfed44b670b114eb5ca`, clean checkout, 2026-12-24 08:36 to 10:21 (+03:00).
- Command: `HARBOROPS_VERIFICATION_ROOT=E:/HarborOps-Verification/g14 bash scripts/verify-m14-local.sh`
- Runner exit code: 1.
- Evidence: `E:\HarborOps-Verification\g14\evidence\60aab6217e3deadeb8b93dfed44b670b114eb5ca\` (stage exit codes in `stages.tsv`).
- Archive: `E:\HarborOps-Verification\g14\archives\m14-60aab6217e3deadeb8b93dfed44b670b114eb5ca-20261224T072119Z.tar.gz`
- Archive SHA-256: `fe8fc4f445602ceb7bf3425434e0a580933c62f1cbe05bc5e0fce84266126d40`
- Manifest SHA-256: `5e1ed39a5fd6c68729520d2f807bc426ace9f51abe2cfb5cbc551589e0f775c2`

## Results

| Check | Result |
| --- | --- |
| .NET build, warnings as errors | passed |
| NuGet advisories | passed, none reported |
| Web tests | 50 passed, 0 failed, 0 skipped |
| Web production build and bundle host scan | passed |
| npm audit, web | failed: 1 critical (`vite`), 1 moderate (`postcss-selector-parser`) |
| npm audit, browser tests | passed |
| Documentation checks | passed |
| Unit tests | 343 passed of 343 |
| Contract tests | 66 passed of 66 |
| Integration tests | 623 passed, 2 failed, 19 skipped of 644 |
| Map integration tests, repeated alone | 8 passed of 8 |
| Mutation controls | 13 of 13 killed, each after a successful build |
| Offline check | the stack ran on an internal network and an external host was unreachable |
| Browser journeys, Chromium | 97 passed, 13 failed, 5 skipped |
| Browser journeys, Firefox | 97 passed, 13 failed, 5 skipped |
| Browser journeys, WebKit | 96 passed, 14 failed, 5 skipped |
| Map journeys within the above | 18 passed of 18 (two languages, three engines) |

Skipped integration tests: 16 G13/G15 crash recovery, 1 M12 query plan probe, 1 M15 fanout load, 1 M15 scale load. `M13ScaleLoadTests` was excluded by filter. None of these counts as a pass.

## Failures and their comparison with unchanged `main` (`72251f53`)

| Failure | On `main` |
| --- | --- |
| npm advisory for `vite` 8.3.x and `postcss-selector-parser` | same two advisories from the lockfile of `main` |
| `AuditHardeningTests.AuditMetadataKeysAndFieldNamesStayWithinTheFixedAllowlist`: `analytics.grant_updated` writes the key `enabled` | reproduced by running an M13 grant test first, then this test, on one database |
| `M13ConcurrentAcceptanceTests.RealisticSkewed170kShipmentTenantIsRefusedAsOverCapacityWithoutTimeouts`: `report_timeout` where 413 was expected | passed when run alone on `main` (see below) |
| 13 browser cases on Chromium, 12 on Firefox, 13 on WebKit (assignment, localization, maritime, notifications, reference races, shipment, shipment exceptions, operational KPIs on Chromium, WebKit regression) | same cases fail |
| `operational-kpis` on Firefox and WebKit: `Real KPI reporting must be admitted` | passed on `main`; fails there on Chromium with the same message |

Baseline evidence is under `E:\HarborOps-Verification\g14\baseline\g14\` (`run-01` browsers, `run-02` integration reruns).

## Reruns after the frozen run

These ran at the same commit with a modified record file only, as rehearsals. They explain the frozen results and do not replace them.

| Rerun alone | Result | Evidence |
| --- | --- | --- |
| M13 170k concurrent load case | 1 passed of 1 (4 m 8 s) | `g14\rehearsal-10-isolated\` |
| `operational-kpis`, three engines in one run | Chromium 9 of 9, Firefox 9 of 9, WebKit 8 of 9 (`Real KPI reporting must be admitted`) | `g14\rehearsal-10-isolated\` |
| `operational-kpis`, WebKit only | 9 of 9 (the runner exits 1 because a run without the map specification cannot pass its summary) | `g14\rehearsal-11-kpi-webkit\` |

The likely cause of the KPI failures is that the report admission limit accumulates across cases and engines in one stack; this is an inference and was not traced in the server. The load case most likely exceeded its 25 second budget because of the size of the shared database or host contention at that point of the full suite; that was not isolated further.

After the frozen run the runner was changed in two places: the seal stage now stops its containers before making evidence read-only (in the frozen run the final cleanup could not write its log), and the lock poll interval was restored to 30 seconds from 5.

## Defects found while verifying

Fixed before the freeze:

- Projected map positions and view box values carried floating point noise (for example `7.199999999999999`); both are now rounded to six decimals, with a unit test.

Open and outside this milestone's changes (also present on `main`):

- The `vite` development server advisory GHSA-p4f5-76q4-ffq7.
- Several earlier browser specifications no longer match the application, for example `getByLabel('Origin port')` matching two controls.
- The audit allowlist test depends on test order.
- `M12ResidualBoundaryTests` export downgrade case fails when run alone (`m15_notification_outbox` does not exist).

Open limitation of this milestone:

- A change to port coordinates is audited with its actor and resource, but the database audit trigger lists only name, code and status for ports, so `changedFields` does not name latitude or longitude.

## Integration notes

- Migration `20261224120000_M14PortCoordinates` is dated after `20261118190000_M18IncidentLifecycle` on the M18 branch. After both are merged, the migration counts asserted by the upgrade tests and the list in `MigrationSnapshotTests` must be reconciled.

## Supplementary evidence

`E:\HarborOps-Verification\g14\archives\m14-supplement-baseline-reruns-20261224.tar.gz` holds the baseline runs, the isolated reruns and their logs.

SHA-256: `6f6eb30013efa2d2dfc9e9d576597e9e9882af5550df6872dab14f34c97a0dc7`
