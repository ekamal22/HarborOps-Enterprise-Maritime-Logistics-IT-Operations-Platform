# Architecture Decisions

**G17 integration status (2026-11-17): ACCEPTED AND MERGED.** Protected `main` includes M17 via [PR #53](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/53), merge commit `1a35838acf2d96d561c6d0288e972c33f3a5d2c5`. Authenticated Campaign 01 source tree `6d6cc5969bad94bb68c99025799b7deb716fb332` passed 51/51 stages and supported 72/72 technical assertions across 25 scenarios. Formal integration and report sign-off are recorded; the distinct signed S25-A03/F06 reviewer instrument remains outstanding. P09 remains QUALIFIED PASS with original f6/m3 failures preserved and optimization plus remeasurement required before G24. The M9 hold, opt-in controls and no-deployment boundary remain intact. See [G17 acceptance decision](M17_G17_S25_ACCEPTANCE_DECISION_20261117.md).

**Current G17 policy checkpoint (2026-11-16):** P09 is **QUALIFIED PASS** under unchanged 10% pooled p95 latency and 15% mean paired peak-memory limits. Four of five complete runs passed; f6 FAIL and its unexplained burst remain preserved. Optimize just before G24 release readiness or earlier if source-locked verification fails, with remediation jointly agreed. [P09 decision](M17_G17_P09_QUALIFIED_PASS_DECISION_20261116.md). **G17 NOT ACCEPTED:** final source-locked candidate verification and separate S25-A01/A02/A03 signed review are pending.

**Historical G17-S25 status, November 14, 2026 (superseded):** [Hosted run #43589790235](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589790235) finished **FAILED** at executable SHA `e238a48013948f28c8ab5042583e6e6bfaaa4553`. Exact-source preflight, 319 unit, 60 contract, 55 M17 integration and 34 accepted regression tests passed without required skips. Prometheus exposed a firing `HarborOpsDatabaseUnavailable` alert, but the browser did not render its label in the local Grafana alert table. The feature-branch correction sets the panel target to table format, narrows the browser witness to the actual alert panel, and adds fail-closed configuration and raw-evidence negative checks. This new candidate has **not** passed a complete hosted verification. The earlier green run #43541279851 is evidence for its own older source only. All S25-F01 through F08 remain open until new raw evidence is reviewed, and F06 requires a separate signed reviewer decision. Protected `main`, the M9 transport hold and accepted data protections are unchanged. **G17 NOT ACCEPTED; acceptance pending.**

**G17-S25 rerun checkpoint (November 14, 2026):** [#43589790235](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589790235) at exact executable SHA `e238a48013948f28c8ab5042583e6e6bfaaa4553` passed the no-skip source and assertion preflight and entered its full disposable campaign. This was the in-progress checkpoint; the run later completed FAILED, as recorded above. The preceding [#43589093044](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589093044) failed only the newly added S15 lease-restart integration fixture due to missing zero event/link export limits; that fixture and the uppercase S22 shipment-code fixture were corrected. Eight S25 findings are tracked; seven have implemented candidate controls awaiting exact-source runtime proof, and F06 still requires a separate signed review. Historical evidence is retained, protected `main` unchanged, **G17 NOT ACCEPTED; acceptance pending**.

**G17-S25 remediation candidate, November 14, 2026:** The S25 second-pass findings F01-F05 and F07-F08 now have source changes and expanded negative tests staged for a new exact-SHA disposable campaign. Changes include three-engine API no-data rendering evidence, one page-originated and trace/log/alert-linked fault, retained worker logs, original hidden browser metadata uploads, raw P09 recalculation, positive leased-receipt restart testing, and nonempty protected M8/M11/M15/M16 storage evidence. **These fixes are NOT YET runtime verified.** F06 still requires a genuinely separate reviewer and signed decision. The earlier technically green run #43541279851 remains historical, not a pass for this candidate. **G17 NOT ACCEPTED; acceptance pending.** [Remediation and reviewer packet](M17_G17_S25_CANDIDATE_AND_REVIEW_PACKET_20261114.md).

**Latest G17-S25 evidence review (2026-11-14):** The source-locked GitHub Actions technical campaign #43541279851 remains GREEN at `f174eae6b2077937c7d43a8b1f7c34ecdab9b663`. The subsequent S25 evidence review recommends **NOT PASS**: low-sample API panels lack rendered three-engine assertions (S18), the complete browser-to-telemetry fault is not tied to one page-originated correlation (S20), and participating worker log privacy has no retained log witness (S05/S13). Two optional Playwright metadata entries were not uploaded, though their 45-byte success-record hashes are reproducible; one +22.69% individual p95 pair is disclosed under the approved pooled rule. Distinct reviewer sign-off remains outstanding. **G17 NOT ACCEPTED; acceptance pending.** [S25 review record](M17_G17_S25_INDEPENDENT_EVIDENCE_REVIEW_20261114.md).

**Current G17 technical verification (2026-11-14):** [GitHub Actions #43541279851](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43541279851) completed **SUCCESS** on executable source `f174eae6b2077937c7d43a8b1f7c34ecdab9b663`. The downloaded evidence reports 47/47 campaign stages passed, 25 scenario IDs, 72/72 source-bound technical assertions passed, and three independent S25 review assertions still pending. No required test was skipped. The raw suite files show 319 unit, 60 contract, 54 M17 integration and 34 regression passes. The 45-entry manifest has no missing expected artifacts, although the GitHub download omits two hidden Playwright `.last-run.json` metadata files listed in that manifest. All earlier failures and the separate c7 archive remain historical. **Technical verification GREEN; G17 NOT ACCEPTED; independent S25 acceptance pending.** [Technical evidence checkpoint](M17_G17_TECHNICAL_VERIFICATION_GREEN_20261114.md).

**Historical G17-S25 checkpoint (2026-11-14, prior to hosted remediation):** Local campaign c7 at `085fc666` completed 72 technical witnesses, but independent S25 returned NOT PASS because several passing tests did not fully demonstrate their required behaviors. The source candidate now contains additional retained telemetry witnesses, a dedicated malformed-context export probe, rendered-state browser tests, browser correlation verification, and a stricter non-loopback negative control. **These corrections are not yet source-locked runtime verified. G17 NOT ACCEPTED; acceptance pending.** [Remediation register](M17_G17_S25_REMEDIATION_20261114.md).

**Historical G17 checkpoint (2026-11-13, superseded):** The G17 coverage register has 72 authored technical assertions and three pending independent S25 clauses. [Run #43462771279](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43462771279) failed scoped integration with 52 passed, one failed and zero skipped: its process-wide worker span listener and shared database could include unrelated queued work. The strict two-span, single receipt and durable generation assertions remain in the corrected test. [Run #43470770246](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43470770246) was launched on source `a5c3af3829517ec10aed19861dc49ba936b63f97`; its final status is pending at this documentation checkpoint. All historical failed evidence is preserved. **G17 NOT ACCEPTED; acceptance pending.** [S25 readiness](M17_G17_S25_TEST_READINESS_20261113.md) | [Source-locked verification recovery](M17_G17_VERIFICATION_RECOVERY_20261113.md).

## M17-P09 evidence aggregation decision, 2026-11-14

The original provisional acceptance budgets remain unchanged: p95 request-latency increase at most 10 percent and peak process working-set increase at most 15 percent for a matched local reference workload. To reduce noisy per-pair p95 estimates, the recorded evaluation rule pools the raw latency samples across three matched rounds for each route, and evaluates memory using the mean of the three matched-pair percentage increases. Every original per-pair measurement, variance value and raw latency sample must remain available; a pooled pass does not erase a failed historical attempt. This rule was confirmed during the local c7 verification campaign and is subject to explicit independent S25 review. The recorded c7 mean memory increase is close to the provisional budget. No production service objective or deployment approval follows from this decision.

**M17 local policies approved (2026-11-12):** [M17 approved design register](M17_POLICY_PROPOSAL_20261112.md) records P01-P09 as the implementation design baseline. P02/P04/P09 numerical reference values remain provisional until measured against the chosen instrumentation; P05 alert rules are initial local verification thresholds requiring calibration. This is a design decision, not a passing G17 test, final numeric certification, external telemetry authorization, policy override for M9/M10/M13/M15/M16, production deployment or G17 acceptance.

**Turkish localization source integrated, 2026-11-12:** [PR #48](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/48) merged at `c81e54bfef25a0ff957f27b488ab7bd420551244` following 41 passing frontend and 99 passing browser executions in [run #43199664246](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43199664246). All server-facing rules and default-off operational controls remain unchanged. [Verification and acceptance](TURKISH_G15_S25_POSTMERGE_ACCEPTANCE_20261112.md).

**G15 current disposition (2026-11-12):** G15/S25 **ACCEPTED** and merged into `main` via PR #44 (`49934d793542ef43cfe587c54b16cfd5cce8e2f4`). Tested source `ebb28d2332ab6e7eb4264265db3ae35e8fbcbc35` passed run 43178122017; reviewer-independence attestation remains a disclosed procedural exception. G13 is still conditionally integrated. P10 fail-closed capture, P12 no deletion and default-off delivery remain mandatory; production rollout and G24 release are not approved. [Final decision](G15_S25_FINAL_ACCEPTANCE_20261112.md), [post-merge reconciliation](G15_S25_POSTMERGE_ACCEPTANCE_RECONCILIATION_20261112.md).


**Turkish presentation integration decision (2026-11-12):** The English/Turkish locale layer was accepted for source integration after the 99-case three-engine campaign and merged through PR #48. Explicit language preference, browser-language fallback, cross-tab update, visible text translation and locale formatting remain client-side. Stable API values, audit, tenant access and G15/P10/P12 boundaries remain authoritative. This is not G24 release authorization.

This document records accepted architecture decisions and outstanding choices. D-003 was explicitly accepted on 2026-11-01 alongside G4 after independent evidence review. D-002 Option A and M7/G7 were accepted on 2026-11-03; see [G7 closure](M7_G7_GATE_CLOSURE.md). D-006 Option A and M8/G8 were explicitly accepted on 2026-11-04 after independently reviewed source-locked evidence. See [gate closure](M8_G8_GATE_CLOSURE.md).

## Local storage constraint

The mandatory [Local Storage Policy](LOCAL_STORAGE_POLICY.md) requires E-drive storage for all controllable persistent project files, caches, Docker/WSL state, database data and evidence. C-drive use is limited to unavoidable short-lived Windows temporary activity. This does not grant permission for cleanup, package migration or changes to global tool installations.

The accepted M0 baseline uses the hardened rootless PostgreSQL container and .NET 10. The prior upstream `gosu` findings were closed in the immutable-image high/critical scan performed during GitHub Actions run #2. G0 was accepted on 2026-10-31; future image changes require scanning.

## Approved M10-local policy decisions, 2026-11-07

M10-L01 through M10-L14 are approved, with modifications to L07 and L14 and a condition on L06. L07 mandates atomic M16 audit evidence for every successful correction, without duplication on replay. L14 removes unrestricted direct SQL correction INSERT by the API identity and requires nonforgeable, session-bound authority at the database boundary. L06 Manager-only correction semantics depend on verification of L14. The decision details are recorded under [M10 local policy selection for G10](#m10-local-policy-selection-for-g10-2026-11-07).

The revised L07/L14 and conditional L06 implementations are accepted after executed security verification. S01 and S25 closed on 2026-11-07, and the remediation merged through [PR #28](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/28). See [G10 closure](M10_G10_GATE_CLOSURE_20261107.md) for source and evidence boundaries.

**Final merge-readiness update (2026-11-07):** Two review findings are closed in source and verified on `e3002bd9ea38a20bd4c6b12027c6ecdcdf5fb343` ([record](M10_G10_FINAL_MERGE_READINESS_20261107.md)): the accepted twelfth migration is restored unchanged and the NULL-safe projector scope function now arrives through the thirteenth migration, and the default `compose.yaml` requires `HARBOROPS_M10_CORRECTION_PROOF_KEY` for the migrator and API only. Targeted results: unit 239/239, contract 39/39, projector scope tests 3/3, change-impact integration set 126/126, default-stack correction flow 11/11, six projector mutants killed. The full integration suite, real-stack check and browser run were not repeated on this source. At this intermediate source-review checkpoint, G10-S25 and S01 were not yet executed. Both were subsequently reconciled and G10 accepted on 2026-11-07; the G10 gate closure is authoritative.

## Accepted baseline decisions

### ADR-001: Modular monolith with separate tracking worker
**Status:** Accepted for initial architecture.

Use one ASP.NET Core application with explicit modules and a separate .NET event worker. Do not introduce microservices solely for architectural appearance. Reconsider only if measured scaling or deployment independence justifies them.

### ADR-002: PostgreSQL as transactional source of truth
**Status:** Accepted.

Store operational records and event inbox/outbox state in PostgreSQL. Derived dashboards may use read models, but projections must be rebuildable from retained accepted events.

### ADR-003: Local-first execution
**Status:** Accepted.

Essential features must work locally without paid services or cloud credentials. Hosted infrastructure is optional, budget-controlled, and disposable.

### ADR-004: Synthetic-data baseline
**Status:** Accepted.

Use deterministic generated datasets. No proprietary company data or private shipping integrations are needed to complete core milestones. Simulated states are clearly labeled.

### ADR-005: Secure organization boundaries
**Status:** Accepted.

Every business-data path must verify an authenticated principal and explicit organization permission. Global platform roles do not imply broad access to customer records.

### ADR-006: Inbound event history is immutable
**Status:** Accepted.

Never silently replace historical accepted events. Correct data with linked correction records and rebuild projections.

The [granular roadmap](ROADMAP.md) assigns earlier decision deadlines to narrower milestone entry points. These dates denote prerequisite boundaries, not new approvals. The original ADR-001 through ADR-006 architecture decisions remain intact.

### D-001: Human browser authentication and server-side session authority
**Status:** Accepted architecture; M1 implemented, verified and accepted on 2026-10-31, integrated into `main` via PR #4 (`8f9fc0d506a9e1dc1d4f5acab936622df988f413`).

Human browser login uses ASP.NET Core 10 cookie authentication with protected tickets, PostgreSQL-backed authoritative session validation on every authenticated request, Argon2id password hashes, antiforgery protection, same-origin React/API routing and persistent Data Protection keys. Account disablement or password reset invalidates sessions immediately. Integration-scoped tokens were implemented and accepted in M7, while organization roles/isolation begin in M2. The approved detailed record is [D-001](ADR_D001_BROWSER_SESSIONS.md), with [M1 design](M1_AUTHENTICATION_DESIGN.md) and [G1 test plan](M1_VERIFICATION_PLAN.md). This decision approval is distinct from the [executed M1 runtime verification](M1_IMPLEMENTATION_VERIFICATION.md) and from G1 acceptance, which was explicitly recorded on 2026-10-31.

## M2 implementation choices (verified locally; not a new global decision)

[ADR-005](#adr-005-secure-organization-boundaries) requires scoped access. The [M2 architecture](M2_ARCHITECTURE_DESIGN.md) implements one role per organization membership, a fixed typed permission matrix, server-stored selection in `auth_sessions`, live authorization checks, controlled local bootstrap and transactional last-Administrator protection. These implementation-level choices are now integrated into `main` via PR #5 and do not create a new global ADR. The full G2 matrix passed locally on disposable resources ([executed record](M2_EXECUTED_VERIFICATION.md)); no retained workstation database was changed. G2 accepted on 2026-10-31.

## Decision deadlines under parallel delivery

Each D-number belongs to the first applicable implementing work package and must be resolved before that package, even when another milestone proceeds independently. D-003 (accepted for M4), D-002 (accepted for M7), D-006 (accepted for M8), D-005 for M13, D-004 for M14, D-008 for M19, and D-007 for M22 remain milestone-specific; parallel execution does not permit bypassing these decisions. See [Parallel Delivery Policy](PARALLEL_DELIVERY_POLICY.md) and [Execution Graph](EXECUTION_GRAPH.md). Accepted M0-M3 decisions are unchanged.

## M3 reference-data design choices (implemented and accepted)

The [M3 architecture](M3_ARCHITECTURE_DESIGN.md) implements organization-owned port/vessel references with immutable UUID and tenant-local code, optional external identifiers, optimistic versions, and soft archive. Analysts may read; Managers may manage; Support, Administrator and Auditor do not receive implicit business permissions. These M3 implementation decisions follow ADR-002/003/004/005 without changing their scope. All 25 G3 scenarios passed locally on `b72025d35d62d0a8a45b466986a0b3bd89eebadb`; G3 was explicitly accepted on 2026-10-31 ([executed verification](M3_EXECUTED_VERIFICATION.md)). D-003 container identifiers was subsequently accepted for M4 on 2026-11-01.

## D-003: Container identifier format

**Status:** Accepted
**Decision date:** 2026-11-01
**Identifier policy:** Option B, tagged ISO6346 and Synthetic identifier kinds with disjoint validation
**Standard edition:** ISO 6346:2022
**Category scope:** U freight containers only. J and Z equipment are excluded from M4.
**Implementation:** M4-01 to M4-04, accepted after independently reviewed G4 evidence.

The [D-003 decision record](M4_D003_CONTAINER_IDENTIFIER_PROPOSAL.md) compares the alternatives and records the approved rules. ISO-formatted identifiers normalize documented presentation spaces and case, require `[A-Z]{3}U[0-9]{7}`, and must pass the weighted ISO check digit. This checks syntax, not registration, equipment ownership, or physical existence. Synthetic identifiers require `SYN-BOX-[A-Z0-9]{4,16}` and are distinctly labeled; no silent conversion between identifier kinds is permitted.

Approved equipment types: `Dry20`, `Dry40`, `HighCube40`, `Reefer20`, `Reefer40`, `Other`. Container UUID, tenant-local reference code, external/synthetic identifier, identifier kind, equipment type and source classification are immutable after creation. Identifiers remain reserved across archival within an organization; the same identifier may exist in different organizations. No BIC or other external registry validation is claimed or required.

D-003 approval and G4 acceptance were explicitly provided on 2026-11-01 following [independent G4 evidence review](M4_EXECUTED_VERIFICATION.md). The final source tested on E: was `600d7c787da9f9cd4a70225cb3e3c38c093c0dc6`. The evidence index's policy-only G4-S01 incompleteness at execution time is closed by this explicit decision; executable checksum and validation tests had already passed. No software functionality was modified to close the decision.

See the accepted [M5 local contract decision](M5_LOCAL_CONTRACT_DECISION.md) for the shipment lifecycle/permissions contract approved alongside G5 on 2026-11-02. This M5-local decision is not an additional global D-number and does not change the execution graph.

**M18 decision refinement (proposed):** [transaction and security](M18_SECURITY_AND_TRANSACTION_CONTRACT.md), [decision-to-evidence crosswalk](M18_DECISION_TO_EVIDENCE_CROSSWALK.md), [API and UI examples](M18_API_AND_UI_CONTRACT_EXAMPLES.md). No P01-P20 choices were approved when this refinement was written; the approval recorded below came later.

## M18-local incident policies, delegated decision 2026-12-24

[M18-P01 through M18-P20](M18_POLICY_PROPOSAL_20261118.md) are not additions to the global D-001 through D-008 decision ledger. They cover scoped permissions, seven-state transitions and reopen, severity, manual alert capture, M16 audit atomicity, note privacy, retention, version and idempotency, the Q3 snapshot and default-off rollout. An earlier entry recorded them as approved on 2026-11-18; no signature or review record supports that, so it is withdrawn. They are adopted as a decision under delegated program authorization dated 2026-12-24, as relayed by the program coordinator, after checking that each choice is conservative. This index authorizes no G18 acceptance, merge or production activation.

The closure preconditions follow the policy conservatively: returning to investigation from monitoring or reopening needs a new observation; a later degraded or unavailable observation blocks resolution and closure until recovery is verified again; an ineligible assignee blocks progress until reassignment; independent closure follows the highest severity ever recorded; a closed incident takes no new action, assignment or classification.

## M18 release limitation: no verified recovery for notifications and tracking_held, 2026-12-24

Decided by the program coordinator under delegated program authorization dated 2026-12-24. This is not an independent review or a G18 acceptance.

Incidents whose service is `notifications` or `tracking_held` have no verifiable recovery probe. A recovery request for them is refused with `recovery_unsupported`, so they cannot reach Resolved and therefore cannot be Closed. They can be recorded, triaged, investigated, mitigated and monitored, with notes, corrective actions and a tracked root cause. They stay open in incident lists and counts indefinitely, and the runbook recovery and closure steps cannot be completed for them. The interface offers neither recovery verification nor resolution for these services and says why. No manual override is added: resolution is never claimed without a server verified observation.

FR-020 (root cause and remediation actions) is met for these services for tracking, not for verified resolution. A later demonstration that must close a tracking worker incident (D05) needs either a verifiable probe for that service or a new decision. There is no signed record of the delegation itself in this repository.

## Release records and authorization matrix, delegated decision 2026-12-25

**Status:** Decided under the delegated authority for remaining policy choices. There is no signed record and no gate acceptance in this entry.

- **Auditor export stays denied.** The Requirements matrix listed a scoped export for the Auditor, but the source denies it. The accepted G12 contract ([M12-P08](M12_LOCAL_CONTRACT_DECISION_20261108.md)) requires the denial and no accepted gate requires the right. Least privilege applies, so the matrix was corrected and the source was not changed.
- **M18 gets a local opt-in.** `compose.m18.incidents.override.yaml` enables the incident API and workspace together. `compose.yaml` is unchanged and the feature stays off by default.
- **Older entries in this file.** The G17 checkpoints dated 2026-11-14 and 2026-11-16 at the top are history, including those headed "Current" or "Latest"; G17 was accepted for integration on 2026-11-17. The M10 policy source `S01_PROPOSED_M10_LOCAL_POLICY_DECISIONS.md`, cited below, is not in this repository, so that citation cannot be checked here.

## M18 / G18 acceptance, 2026-12-24

The user accepted M18 (G18) in chat, as relayed by the program coordinator: G18-S01-A01 stays NOT MET as a disclosed deviation with P01-P20 approved under the delegated authority, an unsigned automated review stands in place of the signed independent review, and the release limitation above is accepted. Integrated afterwards by PR #58, merge commit `8b344426`; default off. See the [gate closure](M18_G18_GATE_CLOSURE_20261224.md).

## D-008: Backup retention and recovery objectives

**Status:** Accepted 2026-12-24 under delegated program authorization, for the demonstration environment only.
**Applies to:** M19-01 to M19-04.

| Objective | Value |
| --- | --- |
| Recovery point objective (RPO) | 24 hours, met by one logical backup per day |
| Recovery time objective (RTO) | 30 minutes, from decision to restore until the restored database passes verification |
| Retention | Newest backup of each of the 7 most recent days, plus newest of each of the 4 most recent ISO weeks |
| Restore target | Only a newly created isolated target (or an empty, labelled restore target left by a failed attempt); never over an existing database |

**Rationale.** The environment holds synthetic demonstration data, has one PostgreSQL 16 instance and no replica, and carries no hosting budget (D-007: local only). A daily `pg_dump` custom-format backup is portable, can be verified table by table and needs no WAL archive or extra service. Losing up to one day of synthetic activity is acceptable; 30 minutes leaves room for an operator to notice, choose a backup, restore and verify. Point-in-time recovery, streaming replicas and managed backup services would add operating cost without a demonstration need.

**Boundaries.**

- **Roles and globals.** A database dump does not contain cluster roles. Each backup stores DDL for the `harborops_*` runtime roles without passwords. Passwords and grants are re-established by the migration entry point from the configuration secrets; the `harborops_projector` password, where that role exists, is set separately. Database owner, privileges and settings are recorded and compared after restore, not restored from the dump: provisioning re-creates the privileges. Tablespaces, server configuration and `pg_hba.conf` are not captured.
- **Verifier keys.** Rows of the `*_proof_keys` tables are excluded from dumps. The M10 and M12 proof keys are kept with the deployment secrets and re-provisioned after restore; without them the dependent features fail closed.
- **Data Protection key ring.** Not part of the database backup. Recovery starts with a new key ring, so every browser session cookie issued before the recovery is rejected and users sign in again. This also neutralizes sessions that were revoked after the backup was taken. Reusing an old ring requires revoking all `auth_sessions` rows first.
- **Other secrets and artifacts.** `.env` values, TLS material, container images and source are not covered; images are rebuilt from a recorded source revision.
- **State that moves backwards.** Anything revoked, disabled or changed after the backup (integration credentials, account status, memberships, password resets) returns to its earlier state and must be re-applied from the operator's records before the restored system is exposed. Events acknowledged after the backup are lost unless the source sends them again.
- **Backup identity.** The backup runs as a superuser or `BYPASSRLS` role; an ordinary owner cannot export tables that force row level security.
- **Confidentiality.** Backups contain password hashes, session and credential digests and tenant data. They are not encrypted by the scripts and must stay on access-restricted E-drive or equivalent storage.
- **Not covered.** Host or disk loss (no off-host copy is made), monitoring data (Prometheus, Tempo, Grafana), production deployment, high availability and point-in-time recovery. No scheduler is installed; meeting the RPO requires the daily backup to be scheduled by whoever operates the stack.

## D-005 amendment 1 and final G13 limits, delegated decision 2026-12-25

Made by the implementer under advance authority to decide conservatively; not an independent review or a G13 acceptance, and open to reversal at the gate decision. D-005 was approved on 2026-11-08, Option A, as `m13-kpi-v1` ([approval](M13_D005_POLICY_APPROVAL_20261108.md)); the table below predates that record's return to this tree.

- **Item 8, consistency:** a report is computed by one statement of a READ COMMITTED transaction, with its evaluation instant taken after the admission wait. See [amendment 1](M13_D005_AMENDMENT_1_20261225.md).
- **Limits:** at most 1,000,000 live report members per tenant (four live reports of at most 250,000). Idle cleanup stays off by default. The targets for idle removal and for a backlog alert are recorded as NOT MET. See the [open conditions record](G13_OPEN_CONDITIONS_20261225.md).

## M21 benchmark targets and limits, delegated decision 2026-12-25

Decided under the delegated program authorization, before any measurement. It accepts no gate. The [M21 protocol](M21_BENCHMARK_PROTOCOL.md) holds the details.

1. The reference dataset for NFR-010 is workload `g21-ref-v1`. The 500 ms p95 limit applies to all search requests together, to each round and to each filter class, including text searches that match nothing.
2. The other numeric limits are engineering targets chosen for this milestone, not accepted requirements. They are not changed after the measurement. A miss stays recorded as FAIL.
3. No quota, rate limit, worker setting or durability setting is changed to improve a number.
4. The worker keeps its accepted M9 pace of one event per tenant and poll. Its consequence, about 30 events per minute and tenant against a permitted intake of 60 per source, is recorded as a limit. Changing it needs a separate decision.
5. No trigram index is added before the measured text-search classes show the need.

## M24 demonstration scenario wording, delegated decision 2026-12-25

Decided under the delegated program authorization dated 2026-12-25. This is not an independent review or a G24 acceptance, and it does not state that the original wording was met. The accepted decisions below stay in force; the scenarios change instead.

| Scenario | Original wording | Accepted decision it meets | No longer demonstrated |
| --- | --- | --- | --- |
| D01 | "Submit departure and transshipment events through simulator." and "Complete arrival milestone." | M9 local contract and transport-backlog condition: transport events are parked in `NeedsReconciliation` | A departure or transshipment event in the shipment timeline, and a workflow status driven by an event. Departure and arrival are recorded by a person |
| D02 | "Start from a known on-time shipment.", "Inject a late arrival estimate that meets the documented delay rule." and "Replay the same event; confirm no duplicate exception or alert." | M10 and M11 rules: an ETA is never inferred or stored | Any reaction to an arrival estimate. The delay is a recorded late arrival, and the replay is a repeated evaluation and a repeated transition |
| D05 | "Run the fully instrumented local stack.", "Interrupt the worker after it records an event inbox receipt.", "Verify monitoring detects the condition and an incident is opened." and "Complete root-cause analysis and close the incident with evidence." | M8 receipt design (the API records receipts, not the worker), M18 human confirmation for opening an incident, and the M18 release limitation for `tracking_held` | Alert detection of a stopped worker, automatic incident creation, resolution and closure. The worker backlog alert needs a running worker, so it does not cover this case. The metrics and tracing stack is not part of this scenario |

**Simulator:** `scripts/m24/lib/simulator.mjs` supplies the versioned simulated event source that the product scope asks for. It is a finite client of the ordinary ingestion interface with at most 12 events and 4 transport events per run, sends only to a loopback address and labels every event `SIM-`. It has no loop or schedule. Sustained transport ingestion or processing stays disabled.

D03, D04 and D06 keep their steps. The audit step of D04 now states what the M16 policy covers.

## Milestone decisions (accepted and open)

| ID | Decision required | Default hypothesis | Required before |
| --- | --- | --- | --- |
| D-002 | DCSA reference release/subset | Accepted 2026-11-03, Option A: DCSA Track & Trace 2.2.0 as the reference baseline for the deliberately narrower, HarborOps-specific, non-conformant profile `tnt-2.2-harborops-v1`, pinned by SHA-256 as local snapshots (not official immutable releases); the supported subset is unchanged. See the [decision record](M7_D002_TRACKING_REFERENCE_PROPOSAL.md) and [reference snapshots](../third_party/dcsa-track-and-trace/README.md) | M7 |
| D-004 | Map tile provider/license | Decided 2026-12-24 under delegated program authorization: no tile provider or paid service; bundled public-domain Natural Earth geography rendered locally. See [D-004](#d-004-route-map-geography-and-licence) | M14 |
| D-005 | Exact operational KPI tolerances | Versioned business rules and deterministic fixtures | M13 |
| D-006 | Transactional inbox, source-key replay, collision, pending cap, retention and future worker/dead-letter durability | **Accepted 2026-11-04, Option A.** PostgreSQL transactional receipt/event/Pending work with permanent source event identity and a 10,000 Pending cap, followed by M9 worker/retry/dead-letter transitions. See [D-006 decision](M8_D006_DURABILITY_PROPOSAL.md), [independent evidence](M8_G8_INDEPENDENT_EVIDENCE_REVIEW.md) and [gate closure](M8_G8_GATE_CLOSURE.md). | M8-01 and M9 |
| D-007 | Hosting account and budget ceiling | Local only until credit and spending restrictions checked | M22 |
| D-008 | Backup retention and recovery objectives | **Accepted 2026-12-24** for the demonstration environment: RPO 24 hours, RTO 30 minutes, 7 daily and 4 weekly backups, isolated-target restore only. See [D-008](#d-008-backup-retention-and-recovery-objectives). | M19 |

## D-004: Route map geography and licence

**Status:** Accepted 2026-12-24 under delegated program authorization. M14 implementation and G14 are not accepted by this record.

The M14 route map uses no external tile provider, geocoder or paid service. Land outlines come from the public-domain Natural Earth data set, bundled with the application and rendered by the browser as SVG. The map therefore works without internet access and keeps the existing `default-src 'self'` content security policy. Every view carries visible geography attribution and a notice that routes are schematic and simulated.

Licence review (performed 2026-12-24 against the published terms and the installed package files):

| Component | Pinned version | Licence | Use |
| --- | --- | --- | --- |
| Natural Earth raster and vector data | 4.1.0, as packaged by world-atlas | Public domain; attribution not required. The publisher gives no accuracy warranty. See [terms of use](https://www.naturalearthdata.com/about/terms-of-use/) | Land outlines (`land-50m.json`) |
| `world-atlas` | 2.0.2 | ISC, Copyright 2013-2019 Michael Bostock | TopoJSON packaging of the data |
| `topojson-client` | 3.1.0 | ISC, Copyright 2012-2019 Michael Bostock | Converts TopoJSON to rings in the browser |
| `commander` (dependency of `topojson-client`) | 2.20.3 | MIT | Command line tools only; not part of the browser bundle |

Both ISC licences require their copyright and permission notice in every copy, so the web application serves them as `third-party-notices.txt` and the production build fails without it.

The versions and integrity hashes are recorded in `web/package-lock.json`. Alternatives rejected: a hosted tile service (external request, terms and quota exposure, offline failure), a self-hosted tile server (additional service and storage for a schematic view), and hand-drawn geography (no provenance).

Consequences: the map is not a navigational chart. Coastline detail is limited to the 1:50,000,000 generalization, no borders or place names are drawn, and lines between ports are straight segments in the projection rather than sea routes.

## D-006: Durable inbox and future worker handoff

**Status:** Accepted 2026-11-04, Option A.
**Decision reference:** [Explicit D-006 acceptance](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/14#issuecomment-6633731945).
**Review source:** `537af9c2af99751aa2fbedf1a2115b7715e7b9e6`, [independent evidence](M8_G8_INDEPENDENT_EVIDENCE_REVIEW.md).

PostgreSQL atomically persists one immutable receipt, accepted event and separate Pending work row. The scoped replay key is permanently reserved by a PostgreSQL unique index, with canonical digest, deterministic duplicate identity and bounded 409 collision metadata. The original bearer is reauthorized under organization/source/credential transaction locks before post-commit-only 202. The configurable 10,000 Pending per-organization default is accepted for the demonstrator, not certified production throughput. No immutable accepted-history deletion is authorized. M9 must add a separately reviewed migration permitting lease/retry/Processed/DeadLetter work-state transitions and preserve receipt/event immutability. See [D-006 contract](M8_D006_DURABILITY_PROPOSAL.md) and [M8/G8 closure](M8_G8_GATE_CLOSURE.md).

## D-007: Hosting account and budget ceiling

**Status:** Accepted 2026-12-25 under delegated program authorization. G22 is not accepted by this record.
**Applies to:** M22-01 to M22-04.

| Question | Decision |
| --- | --- |
| Deployment profile | Profile L only: the complete system on one computer, started from `deploy/local/compose.yaml` by `deploy/local/deploy.sh` |
| Budget ceiling | 0, in any currency. No account, trial, credit, payment method or paid service is used |
| Hosting account | None. No cloud resource, public endpoint, registry push, tunnel or domain |
| Public demonstration (Profile S) | Disabled and not deployed. `deploy/demo-policy.json` records the state and `deploy/check-demo-policy.mjs` checks it |
| Hosted full stack (Profile H) | Not permitted by this decision |

**Terms reviewed 2026-12-25.** Local operation needs none of these. They are recorded because they decide whether a demonstration could ever run without a charge.

| Candidate | Quota and egress | At the limit | Assessment |
| --- | --- | --- | --- |
| [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) | Site up to 1 GB, soft limit of 100 GB traffic a month and 10 builds an hour; static files only; not for sensitive transactions such as passwords | Site may not be served, or requests are rate limited; the page describes no charge | The only reviewed candidate that fits a static synthetic demonstration at a zero ceiling. Not authorized |
| [Azure for Students](https://learn.microsoft.com/en-us/azure/cost-management-billing/manage/azurestudents-subscription-disabled) | 100 USD credit and limited free services for 12 months | Services and subscription are disabled; continuing requires conversion to pay-as-you-go | Unsuitable as a dependency: it expires, and its continuation path is paid |

Other providers were not reviewed, so nothing is assumed about them. Terms change; the check must be repeated for any later authorization.

**Egress.** The deployed system makes no outbound request in operation: the database, API and worker are on a network without an outbound route. Building images downloads base images, operating system packages, NuGet packages and npm packages, which costs only the local connection.

**What a public demonstration would need first.** A new decision that replaces this one and records all eight items in `authorizationMustRecord` of the policy file: written approval naming the public address, the provider and plan, dated review of its terms, confirmation that no payment method exists and that service stops at the limit, the synthetic-data label, a security review of the exact build, an expiry date, and the person and steps for removal. Even then only a static site with synthetic data, no live API and no sign-in is within the allowed shape.

**Shutdown.** `deploy.sh stop` ends all use of processor and memory; `deploy.sh teardown` removes the containers and networks and, when each is named, the data volumes. There is nothing remote to shut down or bill.

**Consequences.** The product cannot be shown by link, only on the computer that runs it. HTTPS, hosted secret storage and certificate-protected key rings stay unverified in a hosted setting and remain preconditions for any hosted profile.

## M9 local contract (not a new D-number)

**Accepted 2026-11-05 with mandatory operating condition.** G9 was accepted following the [evidence inspection](M9_G9_INDEPENDENT_EVIDENCE_REVIEW.md). Planning PR #16 merged to `main` at `43fe326`, then implementation PR #18 at `4684352`. [Gate closure](M9_G9_GATE_CLOSURE.md) records the limitations. No production deployment is implied. All six implementation choices in [M9-01 local decision](M9_LOCAL_CONTRACT_DECISION.md) are approved as implemented: work-state leasing and immutable effects, bounded retry and redrive settings, expanded 10,000 unresolved-work admission accounting, conservative reference reconciliation, Manager-only redrive permissions, and a separate least-privilege worker. This intentionally tightens the accepted M8 admission predicate without revising or deleting D-006 historical evidence.

**Transport-backlog condition:** Do not enable sustained transport-event ingestion or processing in a deployment until M10 or a separately approved mechanism manages transport events parked in NeedsReconciliation and prevents the 10,000-item unresolved backlog from being exhausted. Controlled verification remains permitted.

The earlier [proposal](M9_LOCAL_CONTRACT_PROPOSAL.md) and [G9 acceptance package](M9_G9_ACCEPTANCE_PACKAGE.md) preserve the pre-acceptance state as history. Independent G9-S25 review and explicit gate acceptance are complete; see [G9 closure](M9_G9_GATE_CLOSURE.md). M9 merged into `main` on 2026-11-05, but no production deployment is authorized.

## M9 parked-work closure, delegated decision 2026-12-25

**Status:** Selected 2026-12-25 under delegated program authorization. Not a gate acceptance and not an independent review.

A Manager may explicitly close work parked in `NeedsReconciliation`. It moves to `DeadLetter` with the reserved code `reconciliation_closed` and one immutable attributed record. The 10,000 ceiling, admission rule, evidence and state list are unchanged, and nothing closes automatically. The hold on sustained transport processing stays in force. [Design and limits](M9_TRANSPORT_BACKLOG_RESOLUTION_20261225.md).

## M16 local audit policy and integration choices

Five M16-local policy choices were approved on 2026-11-04: only a current selected-organization Auditor may read audit entries; retain entries online for 365 days before separately verified archival; fail closed with transactional audit persistence for sensitive successful mutations; separate least-privilege migration, API and worker PostgreSQL identities; and defer external cryptographic anchoring. The [M16 feature-branch policy](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/blob/feat/m16-audit-access-hardening/docs/M16_POLICY_DECISIONS.md) records the approved contract. These decisions are separate from G16 acceptance.

The [M16 technical report](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/blob/verify/g16-local-evidence/docs/verification/g16-corrective/04-final-report.md) records standalone verification on `e571157`. The separate [G16 main-evidence review](M16_G16_INDEPENDENT_EVIDENCE_REVIEW.md) verified 162/162 file hashes and the principal raw results, but the S07/S08/S28 supplement was subsequently [reviewed](M16_G16_SUPPLEMENT_EVIDENCE_REVIEW.md), with 6/6 consistent checks and a source-provenance caveat, and the combined accepted-M9 verification has since passed. The standalone review alone did not grant acceptance; subsequent independent combined evidence review, four approved Option A decisions, and the [G16 gate closure](M16_G16_GATE_CLOSURE.md) established acceptance on 2026-11-06. Do not alter accepted M9 behavior, D-006 or historical evidence without an approved change.

## G16 integration decision and acceptance (2026-11-06)

The combined M9/M16 runtime at `79318c6b6126362a0b26a1452aad6d2b48fdf4b4` passed the reviewed technical gate through a preserved initial Firefox failure followed by a complete same-source browser and mutation supplement. The [G16 gate closure](M16_G16_GATE_CLOSURE.md) records explicit acceptance and four approved Option A choices: M9 immutable worker history as audit of record; the migration-time role provisioner as the sole combined authority; privileged migrator retained within its stated threat model; and F001 provisioner-installed guards accepted. Accepted M9 sustained-processing restrictions and the 10,000-item unresolved limit remain mandatory. Final source-diff review found and corrected the generation-zero F001 issue. The correction `8ba7727` passed 17/17 focused and 286/286 full integration tests plus an effective regression mutation. PR #25 was separately authorized and merged on 2026-11-06 at `47ba55e2c88556bc5ca0da7d50335ffc8c5ca56d`. No public deployment or full-product release is approved.

## M10 local policy selection for G10, 2026-11-07

M10-L01 through M10-L14 were approved with modifications to **L07** and **L14**, and **L06** conditioned on the L14 authorization boundary being implemented and verified. L01-L05 and L08-L13 retain the exact proposed contracts in `S01_PROPOSED_M10_LOCAL_POLICY_DECISIONS.md` from the submitted decision package. L06 retains its append-only, Manager-only, idempotent and same-shipment behavior, subject to the new database boundary.

**L07:** A successful tracking correction must write an M16 audit event atomically with the immutable M10 correction and dependent effects; audit persistence failure rolls back the transaction. The original correction ledger remains authoritative specialized evidence, and an idempotent replay must not duplicate an audit event.

**L14:** Ordinary API-role direct correction INSERT is no longer authorized as the target contract. The replacement constrained database operation must validate live authority and nonforgeable request provenance, even against a database-credential-only attacker who can read session IDs. Worker and projector rights stay restricted. Existing M16 audit and M9 operational boundaries remain unchanged.

The [targeted remediation plan](M10_G10_L07_L14_REMEDIATION_PLAN.md) specified executable safeguards. [Final remediation evidence](M10_G10_FINAL_MERGE_READINESS_20261107.md) and [G10 closure](M10_G10_GATE_CLOSURE_20261107.md) establish S01 and S25 conformance and accepted integration in PR #28. The policy selection alone was not test proof; its implemented controls were separately verified. No deployment or release is authorized.

## M20-04 security dispositions, delegated decisions 2026-12-25

Taken under delegated program authorization to choose conservatively, and recorded in the [M20 security record](M20_SECURITY_BASELINE.md): signed-in users are limited to 300 API requests per minute, search and tracking reads to 180, and password reconfirmation to five per five minutes; request bodies are limited to 1 MiB; the web image runs unprivileged and keeps port 80; the sign-in throttle key (F04), denial audit entries (F06), report snapshots at sign-out, and unfixed Ubuntu Medium image findings are accepted as they are; base image digest and action pins stay open. None of this accepts G20 or approves a hosted deployment.

## M23 interface policies, delegated decision 2026-12-25

Recorded under the delegated program authorization dated 2026-12-24. These are presentation rules, not additions to the D-001 through D-008 ledger, and they change no API contract, quota or authorization. This is not an independent review or a G23 acceptance. Details are in the [interface system](M23_INTERFACE_SYSTEM.md).

- **M23-P01 navigation:** the modules of an organization stay on one page behind a section list. No router was added, because drafts and open records then survive navigation.
- **M23-P02 failure text:** the interface shows server wording only if both languages have it. Otherwise the error code or status decides the text.
- **M23-P03 unanswered requests:** a transport failure, 502, 503 or 504 proves nothing about access, so a background check that meets one keeps the open workspace. Every 401, 403, changed role and other failure still closes it.
- **M23-P04 no automatic repetition:** an error never causes a repeated request. When the service answers again after a lost connection, the open organization is checked once.
- **M23-P05 support reference:** the `X-Correlation-ID` of a 5xx answer is shown until dismissed (NFR-005). It is a random value that contains no user or tenant data.
- **M23-P06 drafts:** text and codes entered for one incident are cleared when another is opened, and the observed status is cleared after each recorded observation.
