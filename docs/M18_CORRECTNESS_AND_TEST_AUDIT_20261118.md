# M18 Independent Correctness and Test Audit

**Date:** 2026-11-18
**Scope:** M18-01 through M18-04 candidate source at `6a03d492142eb159c0da9468667b067da6df3e6c`, reviewed against the approved policy register M18-P01 to P20, the security and transaction contract and the 25-scenario G18 plan.
**Status:** Technical audit record. It is not an independent S25 review and not a gate acceptance.

## 1. Method

The candidate was read in full (domain policy, store, endpoints, migration, role provisioner, frontend, localization and its two unit-test files) and then exercised, not assumed. Every claim below that a behaviour is correct rests on a test that was executed against a real disposable PostgreSQL server, the real restricted `harborops_api` role, the real HTTP pipeline or a real browser. Where an earlier attempt failed, its log is retained next to the passing one.

## 2. Findings in the candidate

| ID | Severity | Finding | Root cause | Correction | Witness |
| --- | --- | --- | --- | --- | --- |
| F-M18-01 | Blocker | The candidate did not compile. `IncidentStore.More.cs` had an unbalanced `await using(` in the read-grant insert (CS1026). | Hand edit never built; the checkpoint said so. | Restructured the statement. | `build-01.log` (failure), `build-02.log` onward |
| F-M18-02 | High | The M16 audit taxonomy was the accepted generic capture function, which stores only `<table>.<operation>` and an empty changed-field list for tables it does not know. The contract requires a fixed event vocabulary and a changed-field allowlist, and one logical event per mutation. | Triggers were attached to new tables without a migration-owned taxonomy. | Added `m18_audit_capture()` in the migration: fixed event names, allowlisted column names only, no values, one event per logical mutation, request correlation id and actor context carried. The accepted M16 function is untouched. | `M18DatabaseTests.EachSensitiveMutationAppends...`, mutation `remove-required-audit`, `leak-note-into-audit` |
| F-M18-03 | High | Incident state, version, closure actors and the operation digest could be rewritten by any statement from the runtime role because table-level UPDATE was granted and only application code enforced the transition rules. | No database-side guard, broad grants. | Added `m18_incident_guard()` (immutable identity, version +1, legal state pairs, verified-recovery and distinct-confirmer rules) and column-level UPDATE grants through the central provisioner. | `M18DatabaseTests.ValidSignedScope...`, `RuntimeRoleHolds...`, mutation `drop-database-transition-guard` |
| F-M18-04 | High | Recovery verification ran `SELECT 1`, then inserted two "healthy" probe rows for any service, and the integrity probe only compared event counts. | Placeholder probe. | Recovery now requires the live readiness check, an event-chain and action-history continuity check, service-specific probe codes (`api_readiness_healthy`, `database_readiness_healthy`), a configurable freshness window (default five minutes) and refuses services with no verifiable probe with the explicit code `recovery_unsupported`. | `M18EvidenceTests.Recovery...`, `ForgedFlags...`, `RecoveryEvidenceExpires...`, mutation `skip-recovery-proof` |
| F-M18-05 | Medium | Replaying a Manager create key after the incident was assigned returned the assignee. Auditor list and detail summaries also carried it. | Redaction was applied on only some paths. | One `Redact` rule applied on every Manager and Auditor path. | `M18SecurityTests.ManagerSees...` |
| F-M18-06 | Medium | A note containing `Authorization: Bearer <token>` was accepted. | The marker needed eight characters directly after the colon. | Broader best-effort markers (bearer, basic, cloud key, token prefix, JWT shape). Residual risk stays disclosed under P09. | `M18IncidentPolicyTests`, `M18SecurityTests.ScriptTitles...` |
| F-M18-07 | Medium | Keyset paging used `updated_at_utc`, so an incident edited while a client was paging moved out of the snapshot window and never appeared on a later page. | Mutable sort key. | Paging orders by immutable creation time with a new index. | `M18WorkflowTests.ListAndHistoryPagination...` |
| F-M18-08 | Medium | Audit rows for incident mutations carried the correlation id `database`, not the request id. | The correlation parameter was never passed. | A scoped correlation carrier feeds the transaction-local actor context. | `M18DatabaseTests.EachSensitiveMutation...` |
| F-M18-09 | Medium | No server-issued M17 prefill existed, so the "alert to human confirmed incident" path (P05) was not implemented and `correlation_digest` was never populated. | Missing feature. | `GET .../m17-prefill` returns a finite, server-protected preview bound to organization, user and session; create accepts only that token; evidence digest is recomputable from stored fields. | `M18EvidenceTests.Prefill...`, `EvidenceDigestCanBeRecomputed...` |
| F-M18-10 | Medium | Browser retries of any command other than create drew a fresh operation key, so a lost response could apply the command twice. | Key generated inside each client call. | One key per identical command on an identical version, dropped only on a definitive refusal. | web test `retries reuse an operation key...`, `M18ResilienceTests.Ambiguous...` |
| F-M18-11 | Medium | Mitigation and monitoring gates accepted records from any earlier cycle; the approved `Mitigated -> Investigating` failed-mitigation path was absent. | Existence checks without a cycle boundary; table row not implemented. | Gates look only at records after entering the current state; failed mitigation needs a new note or observation. | `M18LifecycleTests.FailedMitigation...` |
| F-M18-12 | Low | Incidents for `notifications` and `tracking_held` could never reach Resolved and the API reported a generic conflict. | No verifiable probe exists for them. | Explicit `recovery_unsupported` error and localized message. The underlying policy gap is reported in section 5. | `M18EvidenceTests.Recovery...` |
| F-M18-13 | Low | No way to list or revoke Auditor read grants from the product. | Missing endpoint and UI. | Administrator list endpoint and a revoke control. | `M18ContractTests.AdministratorSees...`, browser roles test |
| F-M18-14 | Low | Turkish text was missing for evidence kinds and several error codes; service codes appeared as raw tokens; stale-cursor errors left a dead button. | Incomplete catalog. | Catalog and UI corrected; dedicated catalog tests added. | `incidents.i18n.test.mjs` |
| F-M18-15 | Low | Eleven accepted migration tests hardcoded the head migration count (19). | Adding a migration changes the count. | Updated to 20 (and the pending-migration count 6 to 7). No assertion was weakened. | neighbour regression, shard A |
| F-M18-16 | Low | `MigrationSnapshotTests.Migrations_AreDiscoveredInOrder` lists every migration by name and did not include the M18 migration. Found only by the full neighbour regression, not by the M18 suites. | Same coupling as F-M18-15, missed by the count fix. | Appended the M18 migration to the expected list. | neighbour regression, shard A |

### Second review, 2026-12-24

A further focused review of the M18 code found the following. F-M18-21 was reproduced by a failing test before the fix (HTTP 400 for a create with a +03:00 detection time). The others were found by reading the code, and their witnesses were written with the fix, so they were not observed failing first.

| ID | Severity | Finding | Correction | Witness |
| --- | --- | --- | --- | --- |
| F-M18-17 | High | The resolver of a SEV-1 or SEV-2 incident could lower the severity while it was Resolved and then close it alone, bypassing the independent closure rule (P16). The resolver column could also be rewritten by a direct statement. | Severity is fixed in Resolved and Closed, in the application and in the database guard; the resolver is immutable while Resolved or Closed; the form is hidden. | `M18ReviewTests.SeverityIsFixed...`, mutations `allow-severity-change-after-resolution` and `drop-database-severity-freeze` |
| F-M18-18 | Medium | Retrying a committed recovery or snapshot command could return a conflict instead of replaying it: the snapshot digest included the server sampled status and time, and the recovery route refused before looking for the committed key when the service had degraded again. | The snapshot digest covers only the caller input; an unhealthy probe returns the committed replay when one exists and still refuses new claims. | `M18ReviewTests.SnapshotRetry...`, `CommittedRecovery...` |
| F-M18-19 | Medium | History returned the oldest 100 notes, evidence rows and actions, so newer records and pending actions disappeared past the limit. | The newest records are returned in chronological order; pending actions are listed first. | `M18ReviewTests.BoundedHistory...` |
| F-M18-20 | Low | The API allowed cancelling a corrective action but the workspace offered no control, so an action recorded by mistake blocked closure from the UI. The snapshot button was also offered for services that cannot produce one. | Added a localized Cancel action control; the snapshot button shows only for `api` and `database`. | browser journey |
| F-M18-21 | Medium | A detection time or Auditor grant expiry with a non UTC offset was rejected. | Both are normalized to UTC before storage. | `M18ReviewTests.CallerTimeOffsets...` |
| F-M18-22 | Low (test) | `AuditHardeningTests` failed or passed depending on test order: the M13 event `analytics.grant_updated` (key `enabled`) and the M18 changed field names were not in its allowlist. | Added event specific allowlists, including a boolean check for `enabled`; no key became globally allowed. | `audit-order` stage, which runs the test after M13 and M18 events exist and asserts that they exist |

No defect was found in: seven-state transition enforcement, five-role permission matrix, tenant isolation (list, detail, child objects, cursors), signed-scope row-level security, composite tenant foreign keys, append-only history, optimistic concurrency, idempotent replay including ambiguous commits, audit atomicity and the revocation race at commit time. Those were verified, not assumed.

### Third review, changes required, 2026-12-24

A separate static review of `e50b71a4` returned "changes required". It read source and documents and ran nothing. It is not the S25 independent review. The dispositions below were made by the implementer.

| Id | Severity | Finding | Disposition | Witness |
| --- | --- | --- | --- | --- |
| F1 | High | Root cause was never returned and was destroyed on reopen. | Fixed: in the read model and workspace (English and Turkish), previous value kept in the event history. | `M18RemediationTests.RootCause...` |
| F2 | Medium | Assignment and impact changes kept no prior or new value. | Fixed: `prior_value` and `new_value` for assignment, impact, severity and root cause. | `...KeepPriorAndNewValuesAndRejectNoOps` |
| F3 | Medium | Some successful commands wrote no audit entry. | Fixed: no-op assignment, impact and root cause are refused; each recovery recording stamps a time so it is always audited. | `...EverySuccessfulRecoveryRecording...` |
| F4 | Medium | Records cited lost evidence and stale statements. | Records rewritten; earlier results are labelled unauthenticated. | verification record |
| F5 | Medium | The recovery limitation was understated and the workspace offered unusable controls. | Root cause can be tracked for every service; unusable controls removed; limitation restated. | browser spec, [decisions](DECISIONS.md) |
| F6 | Medium | Preconditions for regression, contradictory evidence and ineligible assignee were not implemented. | Fixed as described in the [as implemented record](M18_AS_IMPLEMENTED_20261118.md) section 4. | `M18RemediationTests` |
| F7 | Medium | One responder could lower severity and close alone. | Fixed: closure independence follows the highest severity ever recorded, in the application and the database. | `...LoweringSeverity...` |
| F8 | Medium | Closed incidents stayed mutable. | Fixed: no action, assignment, impact, severity or root cause change. Notes and observations stay appendable because they only add evidence and a regression observation is needed to reopen. | `...ClosedIncidentsTakeNo...` |
| F9 | Low | "Load older history" loaded newer entries; older notes and evidence were unreachable. | Fixed: newest page first with older cursors. | `...OlderEventsNotesAndEvidence...` |
| F10 | Low | The database guard was overstated. | Insert guard added; the remaining limit for a privileged writer is documented. | `...InsertsCannotCarryLifecycleFacts` |
| F11 | Low | The downgrade retention check depended on the migrator bypassing row security. | The downgrade lifts forced row security inside its transaction before counting. | migration downgrade test (superuser migrator; a non bypassing migrator is not exercised) |
| F12 | Low | A mutation counted as killed on any non zero exit; the default rate limit was not exercised; any profile could raise it. | A kill needs a failed test with assertion output; the default is exercised without an override; only Development may raise it. | mutation runner, `DefaultRateLimit...`, `OnlyADevelopmentProfile...` |
| F13 | Low | Approval evidence was only author text; titles were not checked for secrets; a late create retry failed. | Approval recorded as a delegated decision; titles checked; an expired preview token can only replay a committed create. | `...TitlesWithSecretMarkers...`, policy register |

### Fourth review, 2026-12-24

A second static review of `2b713193` found the following. It was an automated review, ran no product code, and is not a signed instrument. It judged G18 acceptance not ready. The dispositions below were made by the implementer and have not been re-reviewed.

| Id | Severity | Finding | Disposition | Witness |
| --- | --- | --- | --- | --- |
| N1 | Medium | The workspace could overwrite a recorded root cause with `undetermined` when verifying recovery, and a typed code carried over between incidents. | Fixed: the input shows the recorded cause and resets per incident; the server never lets the placeholder replace a recorded cause. | `...TheDefaultRootCauseNeverReplacesARecordedOne`, browser spec, two mutants |
| N2 | Medium | The privileged-writer limit was attributed to the migration role only. | Records corrected: the runtime role `harborops_api` can write the same columns. The grants are not tightened because legitimate commands need them. | [as implemented record](M18_AS_IMPLEMENTED_20261118.md) section 1 |
| N3 | Medium | The Q3 discovery record listed volumes that no longer exist. | Record corrected; cause unknown; nothing recreated. | [Q3 record](M18_Q3_SNAPSHOT_DISCOVERY_20261118.md) |
| N4 | Medium | G18-S01-A01 was recorded PASS although the decision is unsigned and dated after the code. | Recorded NOT_MET by the ledger generator; the source check is renamed and no longer implies approval. | ledger |
| N5 | Low | Only a degraded database snapshot could contradict a recovery; the refusal was generic; older history could merge out of order. | Responders can report `degraded` or `unavailable` on a manual observation; the refusal has its own code and text; merged history is ordered. | `...AResponderReportedProblemAfterRecoveryBlocksResolution`, `incidents.history.test.mjs`, one mutant |

A third automated, unsigned review of `5500a1dc` found no blocking defect and three low items.

| Id | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| N6 | Low | The observed status selection stays set after an observation is recorded. | **Open follow-up.** It fails safe and the selection is visible. |
| N7 | Low | Some status text was stale or inaccurate. | Corrected in the records. |
| N8 | Low | The timing of the volume loss rests on an account, not on captured output. | The source is now cited as the program coordinator's session transcript. |

## 3. Test audit

| Observation | Action |
| --- | --- |
| The candidate had two unit-test files and no PostgreSQL, HTTP or browser test. | Added PostgreSQL and HTTP integration tests (99 cases in the M18 stage, including parameterised ones), a browser campaign of 10 tests per engine in English and Turkish across 3 engines (30 runs), 4 web catalog and retry tests, a 9-step fault journey against a real API process, 28 controlled faults, and source and boundary checks. |
| Status-code-only assertions are weak: a 403 could come from the wrong layer. | Matrix tests also assert unchanged version, event count and audit count, and compare foreign versus unknown bodies. |
| Concurrency tests must really compete. | Parallel requests with one `expectedVersion`; the revocation race holds a real row lock and proves the write is waiting on it before commit. |
| Ambiguous-commit claims need a real lost reply. | A TCP proxy cuts the connection after the server commit and before it. |
| A green test may pass for the wrong reason. | Twenty-eight controlled faults were applied to a frozen worktree; results in the verification record. |
| Fixtures must not make negatives trivial. | Every negative is paired with a positive on the same path. |
| Browser witnesses must inspect rendered state. | Specs assert visible text, absent data, request counts and layout, in both locales, in three engines. |

Test and harness defects found and fixed during the work (all logs retained): login helper used another suite's password; response bodies read twice; non-unique titles across reruns; brittle exact accessible names; stale-view race after an action click; stray evidence directory from an unescaped variable; source checks that matched their own pattern text; a journey script whose digest check was silently left unfixed; a mutation patch that did not compile; a journey that probed readiness through the static web proxy; and a memory-backed PostgreSQL data directory that filled up under the heavy M13 load classes and produced false failures (the heavy shard now uses a disk-backed volume).

## 4. Observations outside M18

- At 375 px width the account page above the incident workspace overflowed by three pixels in WebKit with or without M18. Fixed in `e50b71a4` by wrapping the signed-in account name and email; the browser specification requires no page overflow at 375 px and passed in three engines in the current campaign.
- `scripts/check-planning-docs.mjs` passes on this source.

## 5. Release limitation

Services `notifications` and `tracking_held` have no server-executable recovery probe, so their incidents stay open. The fail closed behaviour is kept as a release limitation in [decisions](DECISIONS.md); closing them needs a verifiable probe or a new decision.
