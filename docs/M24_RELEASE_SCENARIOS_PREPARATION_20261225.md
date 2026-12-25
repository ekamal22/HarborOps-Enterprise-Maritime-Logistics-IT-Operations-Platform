# M24 release scenarios: preparation, 2026-12-25

This records the preparation of M24-01 (demonstration fixtures), M24-02 (scenario suite) and the automated part of M24-04 (accessibility). It is not a G24 result. G24 stays open: the final campaign runs on the combined branch after the earlier gates.

## What exists

| Part | Location |
| --- | --- |
| Dataset 1.0.0 with expected states and KPI values | `scripts/m24/dataset/v1.json` |
| Content hash, loader, disposable database guard, state comparison | `scripts/m24/lib/`, `scripts/m24/load-dataset.mjs`, `scripts/m24/verify-state.mjs` |
| Simulated event source | `scripts/m24/lib/simulator.mjs`, command line entry `scripts/m24/simulate-events.mjs` |
| Verification stack | `compose.m24.verify.yaml`, database marker in `scripts/m24/database/` |
| Scenarios D01 to D05, English and Turkish | `tests/browser/m24/scenarios.spec.mjs` |
| Signed-in accessibility checks and their negative controls | `tests/browser/m24/accessibility.spec.mjs`, `a11y-checks.mjs`, `checker-controls.spec.mjs` |
| Runner, including the D06 recovery stage | `scripts/m24/run-local.sh` |

Scenario wording and the reasons for it are in [Demonstration Scenarios](DEMO_SCENARIOS.md) and the [decision record](DECISIONS.md#m24-demonstration-scenario-wording-delegated-decision-2026-12-25).

## Guard

The loader stops before its first write unless all of these hold: an explicit opt-in variable, an `ho-m24` project, a loopback address published by that project, `harborops.m24=disposable` labels on the database container, API container and database volume, an API connected to the database of the same project, a marker that is written only while PostgreSQL initialises an empty volume, no earlier load, and no organizations, accounts or shipments.

## Differences from the product stack

- The incident feature is on. The web image is built from `web/Dockerfile` with one added build variable. The product default stays off.
- The API runs with the Development environment name, which only raises the incident request limit for one scripted responder.
- KPI snapshots are deleted between readings, because each holds one of two slots per user for ten minutes. The quota is unchanged.
- The simulated source and its credential digest are inserted with SQL.

## Limits of the accessibility checks

The checks are owned by the project and cover language, title, landmarks, heading order, identifiers, accessible names, announcements, lists, tables, text contrast, target size, reflow at 640 and 320 pixels, text spacing, keyboard reach, focus visibility and focus hidden behind other content. They do not cover contrast of control borders, state shown by color alone, the quality of names and messages, or browser zoom itself. The manual screen reader and zoom pass of M24-04 remains to be done.
