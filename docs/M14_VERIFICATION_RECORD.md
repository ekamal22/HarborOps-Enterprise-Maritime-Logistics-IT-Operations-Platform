# M14 verification record (gate G14)

Status: G14 is not accepted and no independent review is claimed. No campaign has passed. The branch has since been merged with `main` at `e69e0366` (M18 and the baseline repair), and only targeted checks and a rehearsal have run on the merged code. Gate evidence is to come from the combined campaign of the integration branch; its required content is in the [verification plan](M14_VERIFICATION_PLAN.md).

## Merged branch checks

All of these were rehearsals (`HARBOROPS_M14_REHEARSAL=1`). They are not gate evidence. Evidence is under `E:\HarborOps-Verification\g14\`.

| Check | Source | Result | Folder |
| --- | --- | --- | --- |
| .NET build with warnings as errors, NuGet advisories | `ee329985` | passed | `rehearsal-13` |
| Web tests, production build, bundle host scan, documentation, npm audits | `ff5b7145` | 55 of 55, passed, 0 vulnerabilities | `rehearsal-12` |
| Unit and contract tests | `ff5b7145` | 376 of 376, 66 of 66 | `rehearsal-12` |
| Integration tests, shared database | `ff5b7145` | 720 passed, 0 failed, 20 skipped of 740 | `rehearsal-12` |
| Of which: `RouteMapHttpTests` (includes the coordinate audit case) | `ff5b7145` | 8 of 8, and 8 of 8 again alone | `rehearsal-12` |
| Of which: migration snapshot, M18 migration, audit hardening, M12 downgrade boundary | `ff5b7145` | 2 of 2, 3 of 3, 4 of 4, 23 of 23 | `rehearsal-12` |
| Order dependent cases on fresh databases | `ff5b7145` | 4 of 4 | `rehearsal-12` |
| Mutation controls, including removal of the coordinate audit names | `ff5b7145` | 14 of 14 killed | `rehearsal-12` |
| Map journeys on the internal-only network | `ff5b7145` | 6 of 6 per engine, external host unreachable | `rehearsal-12` |
| Every browser specification, including map and notifications | `ee329985` | 115 of 115 per engine, none skipped | `rehearsal-13` |
| M18 incident journeys | `ee329985` | 10 of 10 per engine | `rehearsal-13` |
| M18 incident journeys after the wait fix below | `50016406` | 10 of 10 per engine, runner exit 0 | `rehearsal-14-incidents` |

`rehearsal-12` was started from `ff5b7145` while documents, one fixture guard and one runner label were being edited; the `src` and `tests` trees did not differ from `ee329985`. The 20 skipped integration cases are not passes: 16 G13/G15 crash recovery, 1 M12 query plan probe, 1 M15 fanout load, 1 M15 scale load and the M18 browser fixture writer, which runs in the incident stage. `M13ScaleLoadTests` is excluded by filter.

Failures met in these rehearsals, both resolved:

- The M10 browser fixture refused the `ho-m14` compose project, so the browser stage of `rehearsal-12` did not run its specifications. The project name is now accepted.
- One M18 journey (Turkish paging, Chromium) failed once in `rehearsal-12`, 9 of 10, and passed in `rehearsal-13`. The failure snapshot shows the refreshed first page followed by rows continuing from the earlier list: the journey waited for 25 rows, which the list shown before the refresh can already hold, and pressed "Load more" too early. It now waits for a newly created row first. This was read from the snapshot, not reproduced on purpose.

These three folders are sealed and read-only in `archives\m14-merged-branch-targeted-20261225.tar.gz`.

- Archive SHA-256: `074c855ed353004b50368fdb59532228aca50b6f204d20de62762b89eed6f414`
- Manifest (`manifest-m14-merged.sha256`) SHA-256: `86a12cb1d2305b3c31736e3cdf5316baa2d525b00a837bd7f5be2e145cb47755`

## Changes made for the merge

- Migration order is M18 `20261118190000`, then M14 `20261224120000`; upgrade tests expect 21 migrations, and the M18 upgrade case stops at the M18 head.
- The M14 migration adds `latitude` and `longitude` to the port field list of the audit capture function, closing the limitation recorded for the first run.
- `scripts/verify-m14-local.sh` is derived from `scripts/verify-baseline-local.sh`, with M14 mutation, offline and map repeat stages.

## Product observation outside M14

`web/src/incidents` (M18): pressing "Load more incidents" while a refresh is still loading uses the previous cursor, so the list can show a new first page followed by an old second page with rows missing between them. No M18 product code was changed here.

## Review fixes

A fresh-context AI review of `78d1807d`, delegated by the user, found nothing blocking and nine findings (`E:\HarborOps-Verification\program\reviews\M14_REVIEW.md`). It is not an external or signed review and not an acceptance of G14.

| Finding | Disposition | Shown by |
| --- | --- | --- |
| F1 package notices missing from the bundle | Fixed. `third-party-notices.txt` ships with the ISC texts and the production build fails without them | `third-party-notices.test.mjs`, map journey |
| F2 notice denied showing transport status | Fixed. Notice, route detail and API contract say the statuses are recorded values, not live status, in English and Turkish | web test, `notice-denies-status` mutation, map journey with an `Underway` voyage |
| F3 audit function rewrite barely tested | Fixed. The upgrade test compares the whole definition, owner and grants, both ways, and the stop on an unexpected definition | `RouteMapHttpTests`, `audit-drops-status` and `unexpected-definition-accepted` mutations |
| F4 precision limit bypassed by rounding | Fixed. Decimal places are counted on the number as sent | `GeoPolicyTests`, `precision-check-removed` mutation |
| F5 no green baseline, controls missing | Fixed. The run stops unless the unmodified copy passes; nine controls added | `m14-mutation-core.test.mjs` |
| F6 weak assertions | Fixed. Voyage cap exercised, foreign port reference expects 404, lost session case first sees a marker, coordinate audit names allowed for port updates only | `RouteMapHttpTests`, `AuditHardeningTests`, map journey, `voyage-cap-removed` mutation |
| F7 downgrade guard could race a write | Fixed with an exclusive table lock before the check | concurrent write case, `downgrade-lock-removed` mutation |
| F8 too many tab stops, page scrolling blocked | Fixed. One tab stop for the drawing and one per list; plain wheel and vertical touch scroll the page | web tests, map journey |
| F9 document statements | Corrected. A change of organization in another tab still leaves an error with Retry until reload; that behaviour is described, not changed. `rehearsal-14-incidents` also ran with two M14 documents modified | as implemented document, this record |

Not changed: the React licence notice is also absent from the bundle; that predates M14 and is outside its scope.

Targeted results, all rehearsals:

| Check | Source | Result |
| --- | --- | --- |
| Web tests, production build with the notice check, mutation rule tests | `7c7acc13` | 60 of 60, passed, 2 of 2 |
| `RouteMapHttpTests`, `AuditHardeningTests`, `MigrationSnapshotTests`, `M18MigrationTests` | `7c7acc13` | 17 of 17 |
| `GeoPolicyTests`, as the mutation baseline | `7c7acc13` | 30 of 30 |
| Mutation controls | `7c7acc13` | 22 of 23 killed; `analyst-may-write` survived because it changed a policy that reference writes do not consult |
| `analyst-may-write`, aimed at the reference store | `2286e615` | killed: the Analyst write was accepted and the coordinate case failed. All 23 controls have been killed |
| Map journeys, internal-only network | `2286e615` | 6 of 6 per engine |
| Map journeys with the previous interaction code put back, Chromium | `2286e615` | 4 of 6, as required: tab stops, arrow keys, plain wheel and the touch class failed. The touch swipe check passed although it should not have |

The swipe check was faulty, not the map. It did not let a fling from its own control swipe end, so it took momentum for the effect of the next swipe. A probe on a static page also showed that the synthesized scroll gesture used at first moves nothing in this headless browser. The check now lets the finger rest, waits for the page to stop, and requires that the same swipe on a drawing set to take touch gestures does not move the page. Its results:

| Check, 2026-12-25 | Source | Result |
| --- | --- | --- |
| Map journeys, internal-only network, first touch check | `7c7acc13` | failed: 4 of 6 in Chromium at the first, faulty touch check (`review-offline-1`) |
| Map journeys, internal-only network | `656bbb11`, which differs from `adf22ed3` only in this record | 6 of 6 per engine, nothing skipped |
| Map journeys with the previous interaction code put back, Chromium | `adf22ed3` | 4 of 6, as required. Both Manager journeys failed on tab stops, arrow keys, plain wheel, the touch class and now also the touch swipe ("a touch swipe on the drawing scrolls the page", moved 0) |

The swipe itself runs in Chromium only. Firefox and WebKit check the touch class of the drawing, not a swipe. Evidence: `E:\HarborOps-Verification\g14\review-offline-3` and `review-old-interaction-2`.

All `review-*` folders and their logs are archived as `E:\HarborOps-Verification\g14\archives\m14-review-20261225T152956Z.tar.gz`, SHA-256 `ba27c85cf152a9aba7d9519f3859030b79b8e300d47500200b710d4c5b855b62`, manifest SHA-256 `edaa225452f0571780ba243c2f1403708ff6786a770cdd31d11f2e1cd9506de7`. No log was kept for the web tests, the production build with the notice check and the mutation rule tests at `7c7acc13`; the combined campaign must provide that evidence.

# First campaign, before the merge

The rest of this document records the only full campaign, run on `main` at `72251f53` plus M14. It is history, not evidence for the merged code.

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

Open limitation at that time, since fixed:

- A change to port coordinates is audited with its actor and resource, but the database audit trigger lists only name, code and status for ports, so `changedFields` does not name latitude or longitude.

## Integration notes at that time

- Migration `20261224120000_M14PortCoordinates` is dated after `20261118190000_M18IncidentLifecycle` on the M18 branch. After both are merged, the migration counts asserted by the upgrade tests and the list in `MigrationSnapshotTests` must be reconciled.

## Supplementary evidence

`E:\HarborOps-Verification\g14\archives\m14-supplement-baseline-reruns-20261224.tar.gz` holds the baseline runs, the isolated reruns and their logs.

SHA-256: `6f6eb30013efa2d2dfc9e9d576597e9e9882af5550df6872dab14f34c97a0dc7`
