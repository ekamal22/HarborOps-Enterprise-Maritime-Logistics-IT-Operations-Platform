# G16 Continuing Limits: Disposition

**Status:** Reviewed against the source on 2026-12-25 under the delegated program authorization. This updates the continuing limits of the [G16 closure](M16_G16_GATE_CLOSURE.md). It is not a new gate decision, an external review or a signature. No automatic deletion of audit data was added.

| Limit | Result |
|---|---|
| Audit cursor | Behaviour confirmed and pinned by a test. Accepted as a documented limit |
| Privileged migrator | Runtime roles hardened. The migrator itself stays outside the tamper-resistance claim |
| 365-day retention and archival | Online retention holds because nothing deletes entries. Archival is **NOT IMPLEMENTED** |
| Supplemental source attestation | Original files stay unattested. Their checks now exist as tests tied to a source revision |
| Firefox observation | Cause remains **NOT PROVEN**. Not seen again in the recorded later runs |

## Audit cursor

Entries are ordered by `(occurred_at_utc, id)`, newest first, and `occurred_at_utc` is the statement time. A transaction that commits after a reader has passed its position is missing from the rest of that walk. The entry is stored, and any new walk from the first page returns it. `AuditResidualLimitTests.RowCommittedBehindTheCursorIsMissingOnlyFromTheWalkInProgress` shows both facts.

No small and safe fix exists. A stable walk needs a commit-order position or a snapshot horizon. The first changes the accepted immutable table; the second hides recent entries for as long as any transaction is open.

**Residual risk:** an Auditor who reads page by page during writes can miss an entry in that one walk. **Rule for use:** a walk is a complete record only for a period in which all writing transactions have ended. For a review or an incident, repeat the walk from the first page after the period of interest and compare.

## Privileged migrator

The migrator connects as the database administrator because it creates roles, functions and triggers. An administrator can disable any trigger, so entries are tamper-resistant against `harborops_api` and `harborops_worker` only.

Fixed in this change: provisioning now also sets `NOBYPASSRLS` on both runtime roles, and fails if either role belongs to another role or owns any database object. Before this, a runtime role that had been given such a right by hand kept it without notice.

**Residual risk:** whoever holds the migrator secret can rewrite or remove audit entries without leaving a trace in the database. Compensating controls are operational: the secret is given only to the one-shot migration process, never to the API or worker, and backups are kept separately. External anchoring stays deferred. The hosting environment must name who holds the secret.

## Retention and archival

- No product code deletes, updates or truncates `audit_entries` or disables its guards. `scripts/check-m9-reconciliation.test.mjs` enforces this for all C# and SQL sources.
- The table guard refuses UPDATE, DELETE and TRUNCATE for every login while its triggers are enabled, and the M16 downgrade refuses to drop a table with entries.
- The 365-day online target is therefore met as a minimum: entries stay online without limit.
- Controlled archival after 365 days is **NOT IMPLEMENTED**. M16 dates from November 2026, so no entry can reach that age before November 2027.

**Residual risk:** the table grows without bound, and with it query cost and the personal data held. A backup is not an archive: it has no manifest per organization, no hold handling and no verified read path. Archival needs its own design, integrity test and authorization before November 2027. Deletion stays prohibited until then.

## Supplemental source attestation

The S07, S08 and S28 supplement (`supplement-s07-s08-s28.log`, `supplement-s07-s08-s28-results.json`) does not state the source revision it ran against. That cannot be repaired later, and the files are not edited. Instead the same checks now run as integration tests, whose results carry the revision under test:

| Original check | Test in `AuditResidualLimitTests` |
|---|---|
| S07: rejected changes write no audit row | `RejectedOrganizationChangesCreateNoAuditRow`; also covers a member with the wrong role, which the original did not |
| S08: ten rounds of eight parallel same-version changes; one audit row per committed version | `ParallelSameVersionChangesAndInterruptedCommitsKeepOneAuditRowPerCommittedVersion` |
| S08: API process killed during writes | Same test, by cutting the connection before and after the server processes COMMIT. The container kill itself is not repeated |
| S28: operator commands recorded as `OperatorCli` without a human identity | `OperatorCommandsAreAuditedAsOperatorCliWithoutAHumanIdentity` |

**Residual risk:** the historic supplement remains evidence without a proven revision. New claims should cite the tests.

## Firefox observation

Combined campaign `final-02` had four unexpected Firefox results in three specifications, with `Browser.removeBrowserContext ... _maybeDontRestoreTabs` during teardown and one timeout after a graphics error. G8 showed the same signature. The recorded later runs passed in Firefox: `final-03` 61 of 61 on the same source, and the M10, M11/M12, M17, M18 and baseline repair runs.

This points to the browser environment but does not prove it. No product change was made. Browser retries stay at zero, so a recurrence fails its run; keep the artifacts, record the image digest and free memory, and do not relabel the failure as a pass.
