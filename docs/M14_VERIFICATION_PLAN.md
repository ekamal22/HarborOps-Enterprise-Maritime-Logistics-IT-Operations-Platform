# M14 verification plan (gate G14)

Atomic assertions for FR-018, FR-002, NFR-001 and NFR-007. Layers: U unit, C contract, I PostgreSQL integration with the API connected as `harborops_api`, W web node tests, B Chromium, Firefox and WebKit in English and Turkish, S static or runner stage. Tests: `GeoPolicyTests`, `RouteMapContractTests`, `RouteMapHttpTests`, `web/tests/route-map.test.mjs`, `tests/browser/specs/route-map.spec.mjs`, `scripts/verify-m14-local.sh`.

| ID | Assertion | Layer |
| --- | --- | --- |
| A01 | Latitude and longitude are accepted only together | U, I, W, B |
| A02 | Values outside plus or minus 90 and 180, more than six decimals counted on the number as sent, and non-numbers are rejected | U, I, W |
| A03 | The database rejects a half or out-of-range pair written by the restricted role, which cannot drop the constraint | I |
| A04 | Upgrade leaves existing ports with unknown coordinates and unchanged version; upgrade changes only the port field list of the audit capture function and keeps its owner and grants, and stops on any other definition; downgrade refuses while coordinates exist, including one being written as it starts, and otherwise restores the definition exactly | I |
| A05 | Only a Manager can write coordinates; an unrelated edit keeps them; nulls clear them; stale versions conflict; changes are audited and name the changed fields without values | I |
| A06 | An unknown position is null in the API, listed in the view and never drawn; zero is a valid position | I, W, B |
| A07 | A route with an unknown endpoint is listed as not drawn and has no line | W, B |
| A08 | Markers are placed at the recorded coordinates; antimeridian segments are split | W, B |
| A09 | The response and view are labelled planned schematic and simulated | U, I, B |
| A10 | The response carries no vessel position, actual time, live transport status or arrival estimate (exact member sets); recorded voyage and shipment statuses are labelled as recorded values | I, W, B |
| A11 | Cancelled and archived voyages and shipments are excluded; an archived port referenced by a route is described | I |
| A12 | Caps are 500, 200 and 200, truncation is reported and referenced ports beyond the cap are included | U, I |
| A13 | No organization receives another organization's ports, voyages or shipments; foreign and unknown organizations give 404 | I |
| A14 | A foreign port cannot be edited or referenced | I |
| A15 | Manager and Analyst may read; Auditor, Support and Administrator get 403; anonymous and signed-out callers get 401; unselected gives 409; revoked membership gives 403 | U, C, I, B |
| A16 | The endpoint is read only, takes no query parameters and is not cached | C, I |
| A17 | Provenance (`sourceKind`) is passed through and shown | I, B |
| A18 | Loading, empty, error with retry, denied and lost-session states; errors clear shown data | B |
| A19 | Pan and zoom by buttons, keys, Ctrl with the wheel and drag stay within bounds; the plain wheel and vertical touch swipes scroll the page | W, B |
| A20 | Ports and routes are selectable by keyboard with one tab stop for the drawing and one per list; a shipment opens with focus on its heading | B |
| A21 | All map text exists in English and Turkish | W, B |
| A22 | Geography is bundled, pinned and attributed, and the bundle carries the package notices; the browser requests only the application origin with no content security policy violation on an internal network without internet access | W, B, S |
| A23 | Schema matches the model, migration order is recorded, and existing suites still pass | I, S |

## Mutation controls

`scripts/run-m14-mutations.mjs` first runs every test command on an unmodified copy and stops unless all pass. It then applies each change and requires a successful build followed by failing tests; a build failure is not a kill. These rules are in `scripts/m14-mutation-core.mjs`, with their own node tests. There are 23 controls: organization filter removed from ports, voyages and shipments; reference and voyage permission requirement removed; Analyst allowed to write coordinates; unknown placed at zero (server and browser); cancelled voyages drawn; simulated flag false; coordinate update dropped; latitude range and precision checks removed; voyage cap removed; database range constraint widened; downgrade guard or its lock removed; unexpected audit definition accepted; audit field list losing the coordinates or `status`; notice denying recorded status; plain wheel zooming; antimeridian split disabled; line drawn for a partial route.

## Campaign

One clean frozen commit with `scripts/verify-m14-local.sh`, which is derived from `scripts/verify-baseline-local.sh`: .NET build with warnings as errors, NuGet advisories, web tests and build, npm audits, documentation checks, bundle host scan, unit, contract and integration suites, a repeated map integration run, order-dependent cases on fresh databases, mutation controls, every browser specification on three engines (disposable KPI snapshots removed before each specification), the map journeys again on a stack with no route outside, and the M18 incident journeys with that feature enabled.

The integration run enables the G12 and G13 role-mutating cases because its database is exclusive to the run. `M13ScaleLoadTests` (the G13 realistic-volume latency budget) is excluded as a dedicated-runner measurement. G15 scale and fanout, the query plan probe and the crash probe stay skipped for the same reason. The runner prepares the M10 and M15 live fixtures, so no browser case is expected to skip; a skipped case fails the browser summary.

## Neighbour baseline

The defects that failed the first M14 campaign on earlier specifications were repaired on `main` (`docs/BASELINE_DEFECT_REPAIR_20261224.md`), so no inherited failure is expected: every specification must pass with nothing skipped. WebKit raises its own `style-src-attr` report for native select elements on the unchanged application; the map specification sets aside only that report, only in WebKit, and separately asserts that the map carries no `style` attribute.

## Required content of the combined campaign

G14 is to be served by the combined campaign of the integration branch, not by a separate M14 campaign. That campaign must run at one clean frozen commit, record stage exit codes, seal its evidence, and contain all of the following. The stage names are those of `scripts/verify-m14-local.sh`.

| Stage | M14 needs | Assertions |
| --- | --- | --- |
| `build`, `nuget-advisories` | warnings as errors, no vulnerable package | A23 |
| `web` | all node tests including `route-map.test.mjs`, `third-party-notices.test.mjs` and `i18n.test.mjs`; production build, which checks the notices | A01, A02, A06 to A08, A10, A19 to A22 |
| `runner-tests` | `node --test scripts/m14-mutation-core.test.mjs` | validity of the mutation controls |
| `npm-advisories-web`, `npm-advisories-browser`, `documentation` | no advisory, planning checks pass | A22 |
| `bundle-hosts` | built bundle names no tile, font or geography host | A22 |
| `tests-Unit`, `tests-Contract` | `GeoPolicyTests`, `RouteMapContractTests` | A01, A02, A09, A12, A15, A16 |
| `tests-Integration` | full suite on a database exclusive to the run with the G12 and G13 role cases enabled; `RouteMapHttpTests` 8 of 8 as `harborops_api`; `MigrationSnapshotTests`, `M18MigrationTests`, `AuditHardeningTests` and the upgrade and downgrade classes | A01 to A06, A09 to A17, A23 |
| isolated cases | the four order dependent cases on fresh databases | A23 |
| `mutation-baseline`, `mutations` | `scripts/run-m14-mutations.mjs`, green unmodified baseline, then 23 of 23 killed after successful builds | A01 to A13, A15, A19 |
| `browsers` | organizations `m14-map` and `m14-empty` bootstrapped for `m3-admin-a@example.test`; `scripts/prepare-m14-browser-fixtures.mjs` after an API restart; `HARBOROPS_M14_FIXTURES=1`; `route-map.spec.mjs` 6 of 6 in Chromium, Firefox and WebKit; every other specification with nothing failed or skipped | A01, A06 to A10, A15, A17 to A23 |
| `offline` | the stack with `compose.m14.offline.yaml` layered on, proof that an external host is unreachable, `route-map.spec.mjs` 6 of 6 per engine | A22 |
| `incidents` | M18 journeys 10 of 10 per engine (neighbour suite; the incident workspace shares the application shell) | A23 |

`scripts/run-m14-mutations.mjs` needs a running disposable PostgreSQL container and `web/node_modules`. `scripts/prepare-m10-browser-fixtures.mjs` accepts only the compose projects `ho-base`, `ho-m14` and `ho-verify-cg16-*`; another project name has to be added there.

Reconcile these when other milestones add migrations: the list in `MigrationSnapshotTests`; the applied migration count (21) in the upgrade classes and the pending count (8) in `M11M12UpgradeTests`; `M18MigrationTests`, which expects `20261224120000_M14PortCoordinates` to be last. The M14 migration edits the stored definition of `m16_audit_capture` and stops if its ports line differs, so a later migration that replaces that function must keep `latitude` and `longitude`.
