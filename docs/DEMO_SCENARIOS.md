# Reproducible Demonstration Scenarios

**G15 current disposition (2026-11-12):** G15/S25 **ACCEPTED** and merged into `main` via PR #44 (`49934d793542ef43cfe587c54b16cfd5cce8e2f4`). Tested source `ebb28d2332ab6e7eb4264265db3ae35e8fbcbc35` passed run 43178122017; reviewer-independence attestation remains a disclosed procedural exception. G13 is still conditionally integrated. P10 fail-closed capture, P12 no deletion and default-off delivery remain mandatory; production rollout and G24 release are not approved. [Final decision](G15_S25_FINAL_ACCEPTANCE_20261112.md), [post-merge reconciliation](G15_S25_POSTMERGE_ACCEPTANCE_RECONCILIATION_20261112.md).


## Demo dataset contract

The demonstration dataset is [`scripts/m24/dataset/v1.json`](../scripts/m24/dataset/v1.json), version 1.0.0. It holds two isolated organizations with one user per role, fictional ports, vessels, voyages, containers and shipments, simulated tracking events (one reversed pair, one replay, one linked correction, one parked transport event) and the expected states and KPI values. Its content hash is tracked in `scripts/m24/lib/dataset.mjs`. All instants are offsets from an anchor recorded when the load starts, because the delay rules and KPIs use the database clock.

[`scripts/m24/load-dataset.mjs`](../scripts/m24/load-dataset.mjs) loads it through the account and organization commands and the public API. Only the simulated event source is inserted with SQL, because its supported command shows a new secret only on an interactive terminal. The loader refuses every database that is not a freshly initialised, labelled `ho-m24` verification stack. The dataset holds no service incident: D05 creates its own.

No live customer or carrier data is required. The seed version and expected outputs must be tracked with the code.

## M1 authentication demonstration (executed in isolated verification)

G1 verification used a disposable synthetic account and executed the [M1 functional matrix](M1_VERIFICATION_PLAN.md), including: sign in, read protected session state, reload the browser, open a second session, log out the first, revoke all, disable the account, confirm old cookies are rejected, and demonstrate safe database-outage behavior. Verify that invalid credentials, CSRF and login-rate-limit negative cases fail without secrets appearing in responses or logs. Prove that key persistence survives API restart and browser origin remains same-origin.

This demonstration is separate from the later complete business scenarios D01-D06 and does not require two organization fixtures, external tracking data, retained Docker volume checks or M24 accessibility tests. The synthetic M1 account, real browser sign-in/logout, session restart, outage fail-closed behavior, global revocation and rejected-cookie replay passed in [M1 verification](M1_IMPLEMENTATION_VERIFICATION.md). G1 was accepted on 2026-10-31 and M1 merged into `main`. The design is in [M1 Authentication Design](M1_AUTHENTICATION_DESIGN.md).

## M2 organization authorization demonstration (verified in disposable fixtures)

G2 verified local organization bootstrap for two synthetic tenants, five fixed role permissions, an authenticated organization switch, denial of foreign organization and member IDs, last-administrator protection, suspension and revocation across browser sessions, and database outage/recovery with durable authorization denial. The [G2 executed record](M2_EXECUTED_VERIFICATION.md) identifies the tested revision and exact suites. These fixtures are not a permanent production tenant seed and do not imply that port, vessel or shipment reference data already exists.

## Known gaps between the original D01-D06 wording and the product, 2026-12-25

This comparison was made against the original wording, before the rewording described in [Scenario wording](#scenario-wording) below.

None of D01 to D06 has been executed as a full product demonstration. A comparison with the source found steps that the product cannot perform as written. They are **NOT MET** until the step is built, or reworded by a recorded decision before G24.

| Step | Gap |
| --- | --- |
| D01 step 3 | There is no event simulator in the repository, and transport events are parked for reconciliation because of the mandatory M9 hold |
| D02 step 2 | The product computes no arrival estimate; ETA is always empty |
| D05 steps 2 and 3 | The default stack starts no tracking worker (it needs `compose.m9.worker.yaml`), and M18 is off without its [opt-in override](OPERATIONS.md). An incident is opened by a person, not by monitoring |
| D05 step 7 | Incidents on `notifications` and `tracking_held` cannot be resolved or closed; see [Decisions](DECISIONS.md) |
| Dataset, D06 | The demonstration dataset (M24) and backup and restore (M19) were not on `main` when this comparison was made |

## Scenario wording

D01, D02 and D05 were reworded on 2026-12-25 to show what the product really does. The [decision record](DECISIONS.md#m24-demonstration-scenario-wording-delegated-decision-2026-12-25) quotes the original steps and names what is no longer demonstrated. The reworded scenarios do not meet the original wording. [M24 preparation](M24_RELEASE_SCENARIOS_PREPARATION_20261225.md) records how they are run and what has been observed.

## Scenario D01: Shipment from registration to arrival

**Preconditions:** An authorized analyst is logged into organization Alpha and the demonstration data is loaded.

1. Create shipment with origin Istanbul and destination Rotterdam.
2. Link container and voyage with an expected arrival window.
3. Submit gate, departure and transshipment events through the simulator. All are durably received. The gate events are processed; the departure and transshipment events wait visibly for reconciliation.
4. Inspect event provenance, timeline ordering, and current state of the gate events.
5. Record the departure, arrival and completion in the shipment workflow.
6. Confirm the active/completed shipment counts update with documented KPI rules.

**Pass condition:** API, persisted events, timeline, and dashboard agree. Transport events are neither lost nor shown as resolved.

## Scenario D02: Delayed milestone and alert

1. Start from a shipment inside the documented 60 minute tolerance. Evaluation raises no exception.
2. Let the tolerance end and record the arrival. No arrival estimate is entered or calculated.
3. Confirm one recorded late arrival exception is raised and carries an explanation.
4. Verify only appropriately authorized recipients see the notification.
5. Acknowledge and investigate the exception.
6. Repeat the evaluation and the same recorded transition; confirm no duplicate exception or alert.

**Pass condition:** Delay classification, recipient routing, and replay behavior are correct.

## Scenario D03: Ordering and correction

1. Deliver two events in reversed receipt order.
2. Verify the timeline uses documented occurrence/source ordering.
3. Deliver a linked correction to an earlier milestone.
4. Rebuild the shipment projection from accepted history.
5. Compare state and KPI values to expected fixtures.

**Pass condition:** History is preserved and recomputation is deterministic.

## Scenario D04: Cross-organization isolation

1. Create a shipment in organization Alpha.
2. Authenticate as a user limited to organization Beta.
3. Attempt direct lookup, list filtering, export, route map, and modification using Alpha identifiers.
4. Verify no sensitive data is returned and no changes are made.
5. Confirm audit behavior follows the security policy: the Alpha audit trail holds the change made by its own user and nothing by the Beta user, and the Beta user cannot read it. Denied shipment reads are not claimed to be audited.

**Pass condition:** All foreign-resource attempts are denied without leakage.

**M18/G18 planning dependency (2026-11-18):** The [M18 architecture](M18_ARCHITECTURE_DESIGN.md) and [controlled fault runbook](M18_OPERATIONS_RUNBOOK.md) specify **explicit authorized human confirmation** for opening an incident from a sanitized M17 observation. D05 remains a final M24 demonstration, not evidence of M18 implementation or permission to remove the M9 sustained transport hold. The worker interruption step must be performed only in an explicitly authorized disposable profile; M18 uses a separate controlled readiness fault for its own G18 journey. Any automated ticket creation or sustained worker activation requires separate policy and verification.

## Scenario D05: Infrastructure incident

1. Run the local stack with the incident feature switched on.
2. Stop the worker, then submit an event. The API records its receipt durably and the event waits.
3. Read the waiting event and its age from the tracking queue. An authorized Support user opens the incident by hand.
4. Record the processing lag and the receipt in the incident and inspect the worker log.
5. Restore the worker.
6. Verify the event is processed exactly once in business effects, also after a replay.
7. Record the root cause. Recovery of this service cannot be verified, so the product refuses it and the incident stays open in Monitoring.

**Pass condition:** No silent data loss, no duplicate business effect, and a complete incident trail that states why the incident is still open.

## Scenario D06: Recovery rehearsal

1. Seed a known dataset and compute reference checksums/counts.
2. Create a database backup.
3. Restore into a clean isolated instance.
4. Run migrations if required.
5. Verify reference records, event state, projections, API smoke tests, and totals.

**Pass condition:** Restored state passes the documented integrity checks.

## Recording template

For each scenario: scenario ID, run date, git SHA, seed version, environment, steps observed, screenshots or logs, expected versus actual, issues, and status.

The complete D01-D06 business and incident scenarios remain planned; none has been executed as a full product acceptance demonstration. Separately, the M0 technical baseline and its browser, migration and database-failure smoke scenarios were locally verified at code revision `4fb34eb` (see [M0 Verification](M0_VERIFICATION.md)). The hardened M0 implementation was reverified on `fec7429415fede121db8a4a34f0df72cd4fac609` by GitHub Actions run #2, and G0 was accepted on 2026-10-31. The later D01-D06 scenarios remain planned. Local demonstration fixtures, screenshots, logs and caches must follow [Local Storage Policy](LOCAL_STORAGE_POLICY.md).

## M9 demonstration boundary (G9 accepted, full product demo pending)

Accepted M9 provides processing infrastructure to claim committed M8 receipts, reconcile an active same-organization equipment identity and event-time-valid shipment assignment with a receipt-unique effect, or park unresolved references in `NeedsReconciliation`. A Manager may request bounded, attributed redrive. G9's source-locked technical, integration, security and browser verification was accepted on 2026-11-05; this does not mean the complete D01-D06 product demonstration has run. M10 projection timelines, delay exceptions, notifications and KPI screens remain later work. See [M9 evidence](M9_EXECUTED_VERIFICATION.md) and [G9 closure](M9_G9_GATE_CLOSURE.md).

**M9 decision and demonstration boundary:** The six [M9-01 contract decision](M9_LOCAL_CONTRACT_DECISION.md) choices were approved on 2026-11-05 with a mandatory transport-backlog operating condition. Passing technical and browser evidence does not make transport-event processing suitable for sustained deployment. Do not enable that traffic until M10 or another explicitly approved mechanism manages the parked `NeedsReconciliation` backlog. G9 independent review, acceptance and merge are complete; see [G9 closure](M9_G9_GATE_CLOSURE.md). M16/G16 was independently reviewed, accepted and merged on 2026-11-06. The planned G10 correction demonstration must now include an authorized Manager correction with exactly one atomic M16 audit event, and restricted SQL forgery denial. No new-source correction-security demonstration has yet executed or been accepted. See [G16 closure](M16_G16_GATE_CLOSURE.md) and [M10 implementation](M10_G10_CORRECTION_AUTHORITY_IMPLEMENTATION.md).
