# Baseline defect repair record (2026-12-24)

Defects present on `main` at `72251f53` that failed every later milestone's full campaign, their causes and their repairs, verified after merging `main` at `434484d4` (M18 integrated). This is a local technical record. No independent review, acceptance or signature is claimed.

## Causes and repairs

| Item | Cause | Repair |
| --- | --- | --- |
| npm advisories | `vite` 8.3.5 (critical) and `postcss-selector-parser` (moderate); the web runtime image also carried published critical advisories | Took the two M20 commits: `vite` 8.3.8, `postcss-selector-parser` 6.1.6, nginx 1.30.7 |
| Audit allowlist case depends on order | `analytics.grant_updated` writes the boolean `enabled`, which the case only saw when a grant case had run first | Resolved on `main` by M18, which permits that key for that event type and checks that it is a boolean. No further change here |
| M12 downgrade case fails alone | It relied on notification rows left by other cases. M18 added a newer migration whose guard answers first when incidents exist, a second order dependence | The case records its own notification intent and expects the M18 guard when incident evidence exists, otherwise the M15 index guard |
| KPI report refused in the third engine | `report_user_capacity_exceeded`: a live snapshot holds one of two per-user slots for ten minutes across sessions, and every specification signs in the same synthetic users. The traces of all engines carry this code | Test harness: disposable snapshots are removed before each specification run. Quota, lifetime and fail-closed behaviour are unchanged |
| Notification cases return 429 at sign-in | The runner did not prepare the M15 private sessions, so the form sign-in exceeded the identity limit | Test harness: the sessions are prepared and refreshed |
| Stale browser selectors | Added labels ("Origin port ID", "Origin port UUID"), translated field names ("vesselId" is now "Vessel"), localized dates and history wording, lower-case assignment labels and a second alert region | Specifications updated to the current intended text |
| "Active / Acknowledged" missing | Product defect from the locale layer: a key added to give Turkish a distinct wording showed verbatim in English as "Exception acknowledged" | Product fix: English shows "Acknowledged"; Turkish is unchanged |
| WebKit console error in the baseline journey | WebKit reports a refused stylesheet for any native `<select>` under the content security policy. A bare page with only a `<select>` reproduces it; Chromium does not | The journey requires its console errors to equal those of a bare `<select>` control under the served policy, and no `style` element or attribute |
| Localization journey signed out | The reload could abort the sign-in request | Waits for the workspace before reloading |
| Maritime container journey (intermittent) | The reference list above the tabs arrived during a tab click, the layout shifted and the click was lost. The trace shows the overlap | Waits for the reference list before clicking a tab |
| M15 delivery assertions (intermittent) | The dispatcher takes ten of the oldest due intents in the whole database; cases assumed their own was among them | Those cases defer unrelated pending intents first, as one existing case already did. Assertions are unchanged |
| M13 40k and 170k load cases (`report_timeout`, or no admitted build) | Both measure concurrent builds against a 25 second budget; the shared database then holds other large tenants | Each runs on a fresh database. No quota or timeout changed |
| Two M11 evaluator restart cases (intermittent) | They need the evaluator or the due-work walk to reach one shipment among all tenants; the shared database held over 85,000 active shipments | Each runs on a fresh database. Product evaluator behaviour is unchanged |

The intermittent items depend on case order, which differs between runs, or on random tenant identifiers. One passing run does not show that no further order dependence exists in the shared-database suite.

## Frozen run

- Commit: `ff65a5ba866452688142715dcbae301c77ac820b`, clean checkout.
- Command: `HARBOROPS_VERIFICATION_ROOT=E:/HarborOps-Verification/baseline-fix bash scripts/verify-baseline-local.sh`
- Result: exit 0, all 35 stages passed.
- Evidence: `E:\HarborOps-Verification\baseline-fix\evidence\ff65a5ba866452688142715dcbae301c77ac820b\` (read-only).

| Check | Result |
| --- | --- |
| .NET build with warnings as errors, NuGet advisories | passed |
| Web tests, production build | 46 of 46, passed |
| npm audit, web and browser tests | 0 vulnerabilities |
| Documentation checks | passed |
| Unit tests | 352 of 352 |
| Contract tests | 60 of 60 |
| Integration tests, shared database | 712 passed, 0 failed, 20 skipped of 732 |
| Isolated cases, fresh databases | 4 of 4 |
| Browser journeys (Chromium, Firefox, WebKit) | 109 of 109 in each, none skipped |
| M18 incident journeys, feature enabled | 10 of 10 in each engine |

Skipped integration cases, none counted as passed: 16 G13/G15 crash recovery, 1 M12 query plan probe, 1 M15 fanout load, 1 M15 scale load, and the M18 browser fixture writer (it runs in the incident stage). `M13ScaleLoadTests` is excluded by filter. Mutation controls were not part of this work.

## Earlier attempts

| Commit | Outcome |
| --- | --- |
| `8c80268a` | 1 integration failure (M11 missed checkpoint), 1 browser failure (maritime click) |
| `28e393bf` | 1 integration failure (M11 evaluator restart); all browser cases passed |
| `08918dac` | 2 integration failures (M15 outage case, M13 40k case); stopped before the browser stage when `main` moved |

## Hashes

| Artifact | SHA-256 |
| --- | --- |
| `base-08918dac0093fb7a080205b0454768b776d539c7-stopped.tar.gz` | `f079929b4f036744dfbb6396ef3b127036442221a8c532338d5cd4b34960f129` |
| `base-28e393bffee1996646fa22a11ae333738e83f5dc-20261224T162754Z.tar.gz` | `656ae6d640a0112a18ac342eb11bc80765985e22b5574b084b195da01905d216` |
| `base-8c80268a4ffd25936ab5df6cc15a0d54c72d4a44-20261224T151129Z.tar.gz` | `1b9f1e30ad7a42dddbf33507616e88e342ee1ea87394df5dfd6b6407a07c9597` |
| `base-ff65a5ba866452688142715dcbae301c77ac820b-20261224T190142Z.tar.gz` | `10d31a146006993a868e7730231f6fee216b24bfb7b21ceaf7e710c9150479a4` |
| `manifest.sha256` of the frozen run | `a21d11031e5bd195b1e50e0c0b90ed3c091e7952a83395d886106b6446c9a61d` |

## Open observations

- Signing out does not release a live KPI snapshot, so two sign-outs within ten minutes can leave a user refused until a snapshot expires. This follows the two-per-user quota; changing it is a product decision.
- In one run at `08918dac` the 40,000 shipment tenant had no report admitted on the shared database. Report builds of one organization can exhaust the fixed time budget of another; see the [G13 open conditions](G13_OPEN_CONDITIONS_20261225.md).
- After a restart on a large database the optional exception evaluator needs time proportional to the shipment count to reach a given shipment (25 per batch).
