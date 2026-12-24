# M9 Transport Backlog Resolution

**Status:** Implemented on a feature branch, 2026-12-25. Selected under the delegated program authorization. This is not a gate acceptance and does not lift the M9 hold on sustained transport processing.

## Problem

M9 parks every transport event (ARRI, DEPA) and every unresolvable equipment event in `NeedsReconciliation`. Parked items count toward the ceiling of 10,000 unresolved items per organization. The only way out was a redrive, which parks a transport event again and is limited to three generations. An item at generation three could never leave the backlog, so a steady stream of transport events would eventually stop all intake for that organization. The accepted documents require an approved mechanism but do not describe one, and M10 did not add one.

## Decision

A Manager may explicitly close parked items. Closing moves the item to the existing `DeadLetter` state with the reserved code `reconciliation_closed` and writes one immutable record that names the Manager and the reason.

| Property | How it is met |
|---|---|
| Explicit and authorized | One request names 1 to 100 receipts and a reason. It needs the existing Manager-only `TrackingWorkRedrive` permission, CSRF protection and an allowed transport. Session, security version, membership and role are checked again after the organization lock is held |
| Audited | A `ReconciliationClosed` row in `tracking_work_attempt_events` holds actor, reason, generation and time. This follows decision G16-I01: M9 attempt history is the audit record for work transitions |
| Nothing discarded | Receipt, accepted event, raw payload, attempt history and the work row stay. Closed work is visible in the queue and can be redriven through the existing path, within the same three generations and subject to free capacity |
| Admission unchanged | The ceiling stays 10,000 and the admission query is not touched. Only `Processed` and `DeadLetter` free capacity, as accepted in M9 contract decision 3 |
| Idempotent | The caller states the redrive generation it saw. A repeat for an item already closed at that generation adds nothing and is reported as `alreadyClosed`. A request with an old generation is refused |
| Concurrency-safe | The organization row is locked first, as in intake, claim and redrive; items are then locked in receipt order. A unique index allows one closing record per receipt and generation |
| Organization-scoped | A batch with an unknown or foreign receipt returns 404 and closes nothing |
| Not available to the worker | PostgreSQL refuses the transition for `harborops_worker` and refuses the reserved code on every other transition. `harborops_api` can close only with a matching record from an active Manager in the same transaction |

Nothing closes automatically. There is no timer, bulk filter, worker outcome or age rule.

### Rejected alternatives

- Raising or bypassing the ceiling, or not counting parked items: weakens accepted admission control.
- Automatic closure by age or by backlog size: discards events without anyone deciding.
- Mapping opaque transport references to voyages: there is no approved identity rule, so it would guess.
- A new terminal state: changes the accepted state list and every consumer of it, with no added safety.

## Interface

| Method | Path under `/api/v1/organizations/{organizationId}/tracking-work` | Permission |
|---|---|---|
| POST | `/reconciliation-closures` with `{ "items": [{ "receiptId", "redriveGeneration" }], "reason" }` | `TrackingWorkRedrive` (Manager) |
| GET | `/backlog` returns `unresolved`, `needsReconciliation`, `limit` | `TrackingWorkRead` |
| GET | `?state=NeedsReconciliation` filter on the existing list; items now include `eventFamily` | `TrackingWorkRead` |

Responses to the closure: 200 with `closed` and `alreadyClosed`; 400 invalid request; 403 denied; 404 any receipt not found in the organization; 409 `work_state_conflict` when any item is not parked at the stated generation. Only 200 changes anything.

## Migration

`20261225120000_M9ReconciliationClosure` widens two check constraints on `tracking_work_attempt_events`, adds the unique index `UQ_m9_closure_generation` and replaces three M9 trigger functions. A source test proves that the replaced functions equal the accepted M9 text apart from the marked closure fragments. No table or row is changed. The downgrade restores the original definitions and refuses to run while a closing record exists. The role provisioner extends its two API scope guards by exactly this transition and grants nothing new.

## Operator procedure

1. Read `/backlog`. Act well before `unresolved` reaches `limit`; at the limit intake answers 503 `intake_capacity_exceeded` and the source must retry.
2. List `?state=NeedsReconciliation`. Redrive items whose reference data was corrected.
3. Close the rest in batches of up to 100, with the reason. After a lost response, send the same request again.

## Residual limits

- The mechanism manages the backlog; it does not prevent exhaustion by itself. If no Manager acts, the ceiling still stops intake for that organization. This is the intended fail-closed behaviour.
- One request closes at most 100 items, so a full backlog needs at least 100 requests. No alert on backlog pressure and no screen in the web application exist yet.
- An item closed at generation three stays closed. A later approved transport mapping must define how closed receipts are read again; the source data for that is retained.
- **Sustained transport processing remains disabled.** Enabling it needs its own authorization, a named person responsible for the backlog, an alert below the ceiling and a measured arrival rate that the procedure can keep up with.

## Verification

See the [verification record](M9_M16_RESIDUAL_VERIFICATION_20261225.md).
