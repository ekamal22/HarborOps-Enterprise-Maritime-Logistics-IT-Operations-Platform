# M14 verification plan (gate G14)

Atomic assertions for FR-018, FR-002, NFR-001 and NFR-007. Layers: U unit, C contract, I PostgreSQL integration with the API connected as `harborops_api`, W web node tests, B Chromium, Firefox and WebKit in English and Turkish, S static or runner stage. Tests: `GeoPolicyTests`, `RouteMapContractTests`, `RouteMapHttpTests`, `web/tests/route-map.test.mjs`, `tests/browser/specs/route-map.spec.mjs`, `scripts/verify-m14-local.sh`.

| ID | Assertion | Layer |
| --- | --- | --- |
| A01 | Latitude and longitude are accepted only together | U, I, W, B |
| A02 | Values outside plus or minus 90 and 180, more than six decimals, and non-numbers are rejected | U, I, W |
| A03 | The database rejects a half or out-of-range pair written by the restricted role, which cannot drop the constraint | I |
| A04 | Upgrade leaves existing ports with unknown coordinates and unchanged version; downgrade refuses while coordinates exist | I |
| A05 | Only a Manager can write coordinates; an unrelated edit keeps them; nulls clear them; stale versions conflict; changes are audited and name the changed fields without values | I |
| A06 | An unknown position is null in the API, listed in the view and never drawn; zero is a valid position | I, W, B |
| A07 | A route with an unknown endpoint is listed as not drawn and has no line | W, B |
| A08 | Markers are placed at the recorded coordinates; antimeridian segments are split | W, B |
| A09 | The response and view are labelled planned schematic and simulated | U, I, B |
| A10 | The response carries no vessel position, actual time, transport status or arrival estimate (exact member sets) | I |
| A11 | Cancelled and archived voyages and shipments are excluded; an archived port referenced by a route is described | I |
| A12 | Caps are 500, 200 and 200, truncation is reported and referenced ports beyond the cap are included | U, I |
| A13 | No organization receives another organization's ports, voyages or shipments; foreign and unknown organizations give 404 | I |
| A14 | A foreign port cannot be edited or referenced | I |
| A15 | Manager and Analyst may read; Auditor, Support and Administrator get 403; anonymous and signed-out callers get 401; unselected gives 409; revoked membership gives 403 | U, C, I, B |
| A16 | The endpoint is read only, takes no query parameters and is not cached | C, I |
| A17 | Provenance (`sourceKind`) is passed through and shown | I, B |
| A18 | Loading, empty, error with retry, denied and lost-session states; errors clear shown data | B |
| A19 | Pan and zoom by buttons, keys, wheel and drag stay within bounds | W, B |
| A20 | Ports and routes are selectable by keyboard; a shipment opens with focus on its heading | B |
| A21 | All map text exists in English and Turkish | W, B |
| A22 | Geography is bundled, pinned and attributed; the browser requests only the application origin with no content security policy violation on an internal network without internet access | W, B, S |
| A23 | Schema matches the model, migration order is recorded, and existing suites still pass | I, S |

## Mutation controls

`scripts/run-m14-mutations.mjs` applies each change to a disposable copy and requires a successful build followed by failing tests. A build failure is not a kill. Controls: organization filter removed from ports, voyages and shipments; reference and voyage permission requirement removed; unknown placed at zero (server and browser); cancelled voyages drawn; simulated flag false; coordinate update dropped; latitude range and precision checks removed; antimeridian split disabled; line drawn for a partial route.

## Campaign

One clean frozen commit with `scripts/verify-m14-local.sh`, which is derived from `scripts/verify-baseline-local.sh`: .NET build with warnings as errors, NuGet advisories, web tests and build, npm audits, documentation checks, bundle host scan, unit, contract and integration suites, a repeated map integration run, order-dependent cases on fresh databases, mutation controls, every browser specification on three engines (disposable KPI snapshots removed before each specification), the map journeys again on a stack with no route outside, and the M18 incident journeys with that feature enabled.

The integration run enables the G12 and G13 role-mutating cases because its database is exclusive to the run. `M13ScaleLoadTests` (the G13 realistic-volume latency budget) is excluded as a dedicated-runner measurement. G15 scale and fanout, the query plan probe and the crash probe stay skipped for the same reason. Browser specifications that need M10 or M15 live fixtures skip and are counted as skipped.

## Neighbour baseline

The defects that failed the first M14 campaign on earlier specifications were repaired on `main` (`docs/BASELINE_DEFECT_REPAIR_20261224.md`), so no inherited failure is expected: every specification must pass with nothing skipped. WebKit raises its own `style-src-attr` report for native select elements on the unchanged application; the map specification sets aside only that report, only in WebKit, and separately asserts that the map carries no `style` attribute.
