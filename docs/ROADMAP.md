# HarborOps Delivery Roadmap

**Accepted gates on `main` (2026-12-25):** G0-G12, G15 and G16 are accepted and merged. G13 is conditionally accepted. G17 is accepted for integration; its separate signed S25-A03/F06 record is outstanding and the P09 overhead must be optimized and remeasured before G24. G18 is accepted with disclosed deviations. G14 and G19-G24 are not accepted.

**M18 progress checkpoint, 2026-12-24:** M18-01..04 are implemented and default-off. **G18 Accepted on 2026-12-24 with disclosed deviations; Integrated** into `main` (PR #58, merge commit `8b344426`) ([gate closure](M18_G18_GATE_CLOSURE_20261224.md)). G18-S01-A01 stays NOT MET, and an unsigned automated review stands in place of the signed independent review. P01-P20 rest on delegated authority with no signed record. Incidents for `notifications` and `tracking_held` cannot be resolved (release limitation in [decisions](DECISIONS.md)). Earlier 2026-11-18 results cannot be authenticated because their raw evidence was deleted. See the [verification record](M18_G18_LOCAL_VERIFICATION_20261118.md). The canonical execution graph is unchanged.

**G17 integration status (2026-11-17): ACCEPTED AND MERGED.** M17 observability is integrated into protected `main` through [PR #53](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/53), merge commit `1a35838acf2d96d561c6d0288e972c33f3a5d2c5`. The integration candidate reproduces the authenticated Campaign 01 source tree `6d6cc5969bad94bb68c99025799b7deb716fb332`. The reported source-locked campaign passed 51/51 stages with 72/72 technical assertions supported across 25 scenarios; the technical S25 assessment recommends PASS. Formal integration acceptance and the report sign-off are recorded, while a separately signed S25-A03/F06 reviewer instrument remains outstanding. P09 stays QUALIFIED PASS under unchanged 10% pooled p95 and 15% mean peak-memory limits. Original f6/m3 failures, the M9 transport hold, default-off safeguards and pre-G24 performance optimization remain binding. No production deployment or release is authorized. See [G17 acceptance decision](M17_G17_S25_ACCEPTANCE_DECISION_20261117.md).

**Historical G17 policy checkpoint (2026-11-16; superseded by the integration decision above):** P09 is **QUALIFIED PASS** under unchanged 10% pooled p95 latency and 15% mean paired peak-memory limits. Four of five complete runs passed; f6 FAIL and its unexplained burst remain preserved. Optimize just before G24 release readiness or earlier if source-locked verification fails, with remediation jointly agreed. [P09 decision](M17_G17_P09_QUALIFIED_PASS_DECISION_20261116.md). **G17 NOT ACCEPTED:** final source-locked candidate verification and separate S25-A01/A02/A03 signed review are pending.

**Historical G17 status (2026-11-15, superseded by the 2026-11-16 policy checkpoint):** An independent review of source `5b1dcc41d5b19dcbacd66de38193dc5020964647` supported the technical evidence and left two issues, both now answered without changing any product code, verifier, budget or method. (1) The [P09 variance assessment](M17_G17_S25_P09_VARIANCE_ASSESSMENT_20261115.md) compares f6 and f7, which ran identical source: the f6 failure comes from one telemetry-on row with a transient latency tail (without that row the pooled authorized increase would be -17.1 percent, a sensitivity figure only and not a result), the f7 pass at +9.30 percent has a 95 percent block-bootstrap interval of +3.05 to +14.89, so the margin is thin and both runs stay on record; the recommended three additional complete measurements were then run (2026-11-15) and all passed (authorized pooled p95 +0.76, -0.67 and +2.55 percent; memory +12.53, +13.35 and +13.51 percent), so P09 passed in 4 of 5 complete runs of record and f6 stays on record; the f6 burst is not explained and memory, not latency, is now the thin margin (see the [controlled P09 results](M17_G17_S25_P09_CONTROLLED_VERIFICATION_RESULTS_20261115.md)). (2) The [mutation survivor classification](M17_G17_S25_MUTATION_SURVIVOR_CLASSIFICATION_20261115.md) shows that the 69 reported survivors came from a campaign whose manifest sample was drawn in a worktree carrying a leaked mutation, and that 168 manifest mutations had never been tried; the final strict exhaustive campaign tried all 805 candidates (790 killed, 4 killed at module load, 11 survived, 0 invalid). Of 120 distinct survivors seen in any campaign, 108 were material and are corrected by new negative tests, 2 are equivalent, 1 unreachable, 8 redundant and 1 is a retired identity mutant; none of the 11 that remain can change a verifier decision. Verification: the 21-file G17 Node suite passes (357 cases, none skipped), the f7 ledger re-derives byte for byte and the f7 manifest verifies in place. The f7 evidence remains evidence for source `5b1dcc41`. Later commits changed tests, fixtures, the runner's test list and documentation, plus one verification-stage fix: the Tempo search window of `check-g17-malformed-export.mjs`, found when a controlled-run attempt aborted on a quiet host (the stage could collapse to a zero-width window and Tempo answered 400). The three controlled runs are complete 49-stage campaigns at source `8d5e2413` (`5b1dcc41` plus that fix). The unlisted archive found in the f7 evidence directory was created outside the campaign runner and was moved, not deleted. No hosted workflow was used. **G17 remains NOT ACCEPTED:** S25-F06 and the independent S25 A01, A02 and A03 still require a genuinely separate reviewer and a signed PASS or NOT PASS.

**Historical G17 f7 campaign status (2026-11-14, local-only; still accurate for source `5b1dcc41`, extended by the 2026-11-15 status above):** The complete no-skip G17 campaign **PASSED technically on attempt f7** at exact source `5b1dcc41d5b19dcbacd66de38193dc5020964647`: 49 of 49 stages, 72 of 72 technical witnesses, 3 independent S25 clauses pending, a 54-file hash-verified manifest, unit 319, contract 60, M17 integration 55, accepted regressions 34 and 24 plus 1 Playwright cases, no skips. It followed six failed attempts (f1 to f6), all preserved; f6 on the same source failed the P09 overhead gate at +12.7 percent authorized pooled p95, and f7 passed it at +9.3 percent with a pair-3 individual outlier of +17.54 percent disclosed, so the margin is thin. All eight S25 findings and sixteen newly found gaps are registered in the [gap closure and test audit](M17_G17_S25_GAP_CLOSURE_AND_TEST_AUDIT_20261114.md); the evidence is in the [local verification result](M17_G17_S25_LOCAL_VERIFICATION_RESULT_20261114.md). No hosted workflow was used and nothing was pushed. **G17 NOT ACCEPTED:** S25-F06 and the independent S25 A01, A02 and A03 still require a genuinely separate reviewer and a signed PASS or NOT PASS.

**Historical G17 local-only correction checkpoint, 2026-11-14 (superseded by the f7 campaign):** [Run #43593741977](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43593741977) FAILED at exact source `ba117f41519768008434b34464c6b2cca249649f`. The no-skip preflight passed, and the disposable PostgreSQL outage produced firing Prometheus database and 5xx alerts, but the actual Grafana browser alert-panel witness failed a second time. Retained Grafana logs show only five panel datasource queries for a fifteen-panel dashboard. The active alert table at grid row 24 was below the initial browser viewport and the observer did not scroll to it before waiting. The isolated local-review candidate explicitly scrolls the alert panel into view before inspecting its contained text, preserves the same strict alert-name assertion, and adds a source-regression control. This correction has **not** been run against a live disposable dashboard. Further S25 test correctness and complete local runtime verification are required; no hosted run is authorized for this branch. All F01-F08 remain open pending exact-source evidence and independent signed review. G17 NOT ACCEPTED; acceptance pending.

**Historical G17-S25 status, November 14, 2026 (hosted run #43589790235, superseded):** [Hosted run #43589790235](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589790235) finished **FAILED** at executable SHA `e238a48013948f28c8ab5042583e6e6bfaaa4553`. Exact-source preflight, 319 unit, 60 contract, 55 M17 integration and 34 accepted regression tests passed without required skips. Prometheus exposed a firing `HarborOpsDatabaseUnavailable` alert, but the browser did not render its label in the local Grafana alert table. The feature-branch correction sets the panel target to table format, narrows the browser witness to the actual alert panel, and adds fail-closed configuration and raw-evidence negative checks. This new candidate has **not** passed a complete hosted verification. The earlier green run #43541279851 is evidence for its own older source only. All S25-F01 through F08 remain open until new raw evidence is reviewed, and F06 requires a separate signed reviewer decision. Protected `main`, the M9 transport hold and accepted data protections are unchanged. **G17 NOT ACCEPTED; acceptance pending.**

**Historical G17-S25 rerun checkpoint (November 14, 2026, superseded by the 2026-11-17 integration decision):** [#43589790235](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589790235) at exact executable SHA `e238a48013948f28c8ab5042583e6e6bfaaa4553` passed the no-skip source and assertion preflight and entered its full disposable campaign. This was the in-progress checkpoint; the run later completed FAILED, as recorded above. The preceding [#43589093044](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589093044) failed only the newly added S15 lease-restart integration fixture due to missing zero event/link export limits; that fixture and the uppercase S22 shipment-code fixture were corrected. Eight S25 findings are tracked; seven have implemented candidate controls awaiting exact-source runtime proof, and F06 still requires a separate signed review. Historical evidence is retained, protected `main` unchanged, **G17 NOT ACCEPTED; acceptance pending**.

**Historical M17 remediation verification checkpoint (November 14, 2026, superseded by the 2026-11-17 integration decision):** [#43589093044](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43589093044) FAILED the new positive S15 lease-restart integration test after 319 unit, 60 contract and 54 other integration tests passed without skips. The new test launched opted-in telemetry without the required zero span-event and link limits; the existing privacy guard correctly rejected the host. Source corrections now set and restore both limits within the isolated test and use an uppercase-only synthetic shipment reference for the S22 database fixture. These changes need a fresh full campaign. Historical failure artifact `g17-raw-evidence-43589093044-1` is retained. **G17 NOT ACCEPTED; separate S25 sign-off remains pending.**

**Historical G17-S25 remediation candidate, November 14, 2026 (superseded):** The S25 second-pass findings F01-F05 and F07-F08 now have source changes and expanded negative tests staged for a new exact-SHA disposable campaign. Changes include three-engine API no-data rendering evidence, one page-originated and trace/log/alert-linked fault, retained worker logs, original hidden browser metadata uploads, raw P09 recalculation, positive leased-receipt restart testing, and nonempty protected M8/M11/M15/M16 storage evidence. **These fixes are NOT YET runtime verified.** F06 still requires a genuinely separate reviewer and signed decision. The earlier technically green run #43541279851 remains historical, not a pass for this candidate. **G17 NOT ACCEPTED; acceptance pending.** [Remediation and reviewer packet](M17_G17_S25_CANDIDATE_AND_REVIEW_PACKET_20261114.md).

**Historical G17-S25 findings tracking (2026-11-14):** All eight open technical, evidence, performance and procedural items after the second-pass review are recorded in the [S25 open-findings register](M17_G17_S25_OPEN_FINDINGS_REGISTER_20261114.md). This is an issue log, not a correction or verified rerun. The G17 technical campaign is green, but **G17 NOT ACCEPTED**; review and acceptance pending.

**Historical G17-S25 evidence review (2026-11-14, superseded):** The source-locked GitHub Actions technical campaign #43541279851 remains GREEN at `f174eae6b2077937c7d43a8b1f7c34ecdab9b663`. The subsequent S25 evidence review recommends **NOT PASS**: low-sample API panels lack rendered three-engine assertions (S18), the complete browser-to-telemetry fault is not tied to one page-originated correlation (S20), and participating worker log privacy has no retained log witness (S05/S13). Two optional Playwright metadata entries were not uploaded, though their 45-byte success-record hashes are reproducible; one +22.69% individual p95 pair is disclosed under the approved pooled rule. Distinct reviewer sign-off remains outstanding. **G17 NOT ACCEPTED; acceptance pending.** [S25 review record](M17_G17_S25_INDEPENDENT_EVIDENCE_REVIEW_20261114.md).

**Historical G17 technical verification (2026-11-14, hosted #43541279851, superseded):** [GitHub Actions #43541279851](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43541279851) completed **SUCCESS** on executable source `f174eae6b2077937c7d43a8b1f7c34ecdab9b663`. The downloaded evidence reports 47/47 campaign stages passed, 25 scenario IDs, 72/72 source-bound technical assertions passed, and three independent S25 review assertions still pending. No required test was skipped. The raw suite files show 319 unit, 60 contract, 54 M17 integration and 34 regression passes. The 45-entry manifest has no missing expected artifacts, although the GitHub download omits two hidden Playwright `.last-run.json` metadata files listed in that manifest. All earlier failures and the separate c7 archive remain historical. **Technical verification GREEN; G17 NOT ACCEPTED; independent S25 acceptance pending.** [Technical evidence checkpoint](M17_G17_TECHNICAL_VERIFICATION_GREEN_20261114.md).

**Historical G17-S25 checkpoint (2026-11-14, prior to hosted remediation):** Local campaign c7 at `085fc666` completed 72 technical witnesses, but independent S25 returned NOT PASS because several passing tests did not fully demonstrate their required behaviors. The source candidate now contains additional retained telemetry witnesses, a dedicated malformed-context export probe, rendered-state browser tests, browser correlation verification, and a stricter non-loopback negative control. **These corrections are not yet source-locked runtime verified. G17 NOT ACCEPTED; acceptance pending.** [Remediation register](M17_G17_S25_REMEDIATION_20261114.md).

**Historical M17/G17 local technical verification (2026-11-14, superseded by the 2026-11-17 integration decision):** campaign c7 on source `085fc666448962ec4d133bd01bf3992f7d360191` completed locally (no hosted workflow was used): 40 of 40 stages passed, 72 of 72 technical assertions are individually witnessed by raw evidence, and the 35-file evidence manifest verified. The three G17-S25 assertions are **not** reviewed and G17 is **not accepted**; the local c7 source was subsequently published on `verify/g17-local-evidence-20261114` without changing the original M17 feature branch. Six earlier local campaigns failed and are preserved with their causes. [Result, evidence hashes, attempt history and reviewer procedure](M17_G17_LOCAL_VERIFICATION_RESULT_20261114.md).

**Historical M17/G17 earlier hosted checkpoint (2026-11-13, superseded by the local result above):** [#43470770246](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43470770246) passed 53/53 scoped integration tests, with zero skips, then FAILED during collector network verification because the collector was not observed running. The source did not preserve its exit reason. After a 21-check source audit, three passing local negative tests and mocked network verification, the corrected source `7f439b95f09467150027fb8635e15e1abb743ac0` introduced collector config validation, recorded process-exit evidence, and strengthened fail-closed host access checks without relaxing G17. [#43477790029](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43477790029) passed no-skip source preflight and was in progress at this checkpoint. The coverage register has 72 authored technical assertions and three pending independent S25 clauses. **G17 NOT ACCEPTED; acceptance pending.** [Readiness](M17_G17_S25_TEST_READINESS_20261113.md) | [Recovery evidence](M17_G17_VERIFICATION_RECOVERY_20261113.md).

**Turkish interface integration (2026-11-12):** Accepted and merged via [PR #48](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/48) at `c81e54bfef25a0ff957f27b488ab7bd420551244`. Source-locked [run #43199664246](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43199664246) passed 41/41 frontend and 99/99 three-browser checks. G13 conditional and G15 accepted gate dispositions remain unchanged; no G24 release or production rollout is authorized. [Integration acceptance](TURKISH_G15_S25_POSTMERGE_ACCEPTANCE_20261112.md).

**Current G15 state (2026-11-12):** G15 and G15-S25 are **ACCEPTED** and merged into `main` through [PR #44](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/44) at `49934d793542ef43cfe587c54b16cfd5cce8e2f4`. Tested executable SHA `ebb28d2332ab6e7eb4264265db3ae35e8fbcbc35` passed [run #43178122017](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43178122017). Reviewer independence is an expressly disclosed acceptance exception, not an attested credential. G13 stays conditionally integrated; M15-P10 fail-closed and P12 no-deletion policies remain, delivery is default-off, and no deployment or final release is authorized. See [final decision](G15_S25_FINAL_ACCEPTANCE_20261112.md) and [post-merge reconciliation](G15_S25_POSTMERGE_ACCEPTANCE_RECONCILIATION_20261112.md).


**Version:** 3.0 parallel technical-prerequisite delivery baseline  
**Original DAG revision:** 2026-10-31  
**Updated status:** 2026-12-25  
**State:** G0-G12, G15 and G16 accepted and merged. G13 remains conditionally accepted and merged. G17 is accepted for integration with a separate signed record outstanding. G18 is accepted with disclosed deviations and merged. G14 and G19-G24 are not accepted. The G15 reviewer-separation exception remains disclosed, other gates stay subject to their prerequisites, and no deployment is authorized.

## Authority and rationale

The [PRD](PRD.md) defines confirmed product outcomes and release boundaries. This roadmap owns delivery scope, milestone prerequisites and gate conditions. [execution-graph.json](execution-graph.json) owns individual work-package IDs and dependency edges and generates [Execution Graph](EXECUTION_GRAPH.md). [Requirements](REQUIREMENTS.md) owns FR/NFR IDs and [Acceptance Criteria](ACCEPTANCE_CRITERIA.md) owns detailed checks. [Status](STATUS.md) alone records actual implementation and acceptance evidence.

The previous seven milestones grouped too many unrelated deliverables together. Version 2.0 decomposes the same planned M0-M6 release into **25 narrower milestones (M0-M24), 101 scoped work packages, and 25 independent evidence gates**. The milestone count and scope remain unchanged. Version 3 replaces artificial gate-by-gate sequencing with a directed acyclic graph of actual technical prerequisites, without approving new features or implementation. No fixed calendar deadlines are imposed by this document.

## Confirmed product strategy

- Deliver a credible, cohesive enterprise demonstration that can evolve toward real deployment after separate requirements and security reviews.
- Complete maritime shipment, tracking, analytics and operations depth before expanding into bookings, customs, commercial logistics and terminal/fleet modules.
- Deliver the initial technical monitoring and incident workflow, with broader service/asset/change management treated as a future extension.
- Require polished premium-enterprise UX, with configurable personalized workspaces deferred.
- Require real multi-user and multi-organization boundaries from the first business-data milestone.
- Require fully functional zero-cost local deployment. Public hosting remains optional if no mandatory charges are necessary.
- No newly nominated non-negotiable features; existing requirements, negative tests and product acceptance criteria remain in force.

## Milestone contract and gate policy

Each milestone has one small, externally testable outcome, typically four work packages, and a single gate **G0 through G24**. A work package is not complete merely when its code is committed. The gate requires actual executed tests and a recorded revision, environment, fixtures, output, failures, security impact, and any outstanding work. A verified gate is **acceptance pending** until explicitly accepted. Only explicitly referenced prerequisite gates must be verified and accepted before their dependent implementation or integration. Milestone numbers and topic stages do not create additional dependencies. Independent work may proceed concurrently on isolated branches; final gate evidence and acceptance remain separate for each milestone.

Security, tenant authorization, data integrity, cost control, migration hygiene and documentation are applied when their related functionality first appears. M16/M20 harden and systematically reverify earlier security measures; they do not postpone basic security from M1 onward.


## Parallel execution and integration policy

The canonical work-package DAG is [execution-graph.json](execution-graph.json), rendered as the [Execution Graph](EXECUTION_GRAPH.md). The [Parallel Delivery Policy](PARALLEL_DELIVERY_POLICY.md) defines branch, database, API contract and verification safeguards. **A milestone number is a label, not a queue position.** P0-P5 are topic groups, not time phases.

- A **hard prerequisite** requires an accepted upstream G gate before dependent implementation begins.
- An **integration prerequisite** may appear on a later work package inside a milestone: earlier isolated design or contract work can proceed while that upstream gate is still open. The downstream package and milestone gate cannot close until the required integration is implemented and tested.
- **Independent work packages** may be implemented in parallel on distinct branches/worktrees and disposable E:-backed resources after their own prerequisites are satisfied.
- **Gate closure** requires the complete positive/negative/security/regression evidence on the integrated source revision and explicit acceptance. Verified but unaccepted gates are not substitutes for accepted prerequisites.
- **G24 release convergence** requires G0-G23 accepted, every cross-track contract integrated, a full final-system regression, M24-03 historical compatibility and M24-04 accessibility assessment. Early G19 recovery or G20 security review must be revalidated for later schema/features at this final gate.

M6/G6 through M9/G9 are accepted and integrated. The [M9-01 contract](M9_LOCAL_CONTRACT_DECISION.md) retains a mandatory sustained-transport processing hold pending approved backlog handling; the earlier [M9 proposal](M9_LOCAL_CONTRACT_PROPOSAL.md) is preserved as history. M12, M14, M16, M17, M19 and other parallel streams maintain their exact prerequisites and source-isolation rules.

## Milestone register

| Milestone | Bounded delivery outcome | Prerequisite | Exit gate |
| --- | --- | --- | --- |
| **M0 Engineering baseline verification** | Verify the existing source-only foundation against real runtime evidence | Existing source assessment | G0 |
| **M1 Authentication and session lifecycle** | Secure login, session expiry, logout and account disablement | G0 accepted; D-001 resolved before applicable implementation | G1 |
| **M2 Organizations and role isolation** | Explicit memberships, roles and organization-scoped access | G1 accepted | G2 |
| **M3 Ports and vessels reference data** | Validated, queryable and scoped port/vessel reference records | G2 accepted | G3 |
| **M4 Voyages and containers reference data** | Validated voyage schedules and container identity models | G3 accepted; D-003 resolved before applicable implementation | G4 |
| **M5 Shipment lifecycle and concurrency** | Create, edit, search and archive organizational shipments | G3 accepted | G5 |
| **M6 Container and voyage assignments** | Temporal and organization-safe shipment assignments | G4 accepted, G5 accepted | G6 |
| **M7 Tracking contracts and source authentication** | Versioned and authenticated event interface | G3 accepted; D-002 accepted 2026-11-03 | G7 |
| **M8 Durable event inbox and immutable history** | Transactional receipt persistence and accepted event provenance | G7 accepted, G6 accepted; D-006 resolved before applicable implementation | G8 |
| **M9 Idempotent worker and reconciliation** | At-least-once processing with effect-once business outcomes | G8 accepted | G9 |
| **M10 Event timeline and projection rebuild** | Ordered history, current status and explicit correction handling | G9 accepted | G10 |
| **M11 Delay rules and shipment exceptions** | Explainable at-risk, delay and conflict detection | G10 accepted | G11 |
| **M12 Shipment search and authorized export** | Scoped filtering, detail navigation and CSV output | G5 accepted | G12 |
| **M13 Operational KPI definitions and dashboards** | Reconciled, drillable throughput and delay metrics | G11 accepted, G12 accepted; D-005 resolved before applicable implementation | G13 |
| **M14 Route mapping and geographic context** | Licensed and clearly labeled simulated route visualization | G4 accepted; D-004 resolved before applicable implementation | G14 |
| **M15 Scoped in-app notifications** | Authorized event and incident exception messaging | G11 accepted | G15 |
| **M16 Audit logging and access hardening** | Append-only evidence and strengthened authorization | G3 accepted | G16 |
| **M17 Observability and service health** | Structured metrics, traces and meaningful operational alerts | G3 accepted | G17 |
| **M18 IT incident lifecycle and remediation** | Actionable incident triage, notes, and closure evidence | G17 accepted, G16 accepted | G18 |
| **M19 Database recovery and migration rehearsal** | Verified fresh/historical upgrades and isolated restore | G3 accepted; D-008 resolved before applicable implementation | G19 |
| **M20 Security assurance and dependency review** | Adversarial regression and high-severity issue closure | G3 accepted, G15 accepted, G18 accepted, G19 accepted | G20 |
| **M21 Performance and capacity benchmarks** | Measured latency and bounded resource behavior | G9 accepted, G12 accepted, G13 accepted | G21 |
| **M22 Deployment portability and cost controls** | Complete local profile and optional guarded public demo | G19 accepted, G20 accepted, G21 accepted; D-007 resolved before applicable implementation | G22 |
| **M23 Interface polish and workflow consistency** | Polished enterprise interface with complete functional workflows | G3 accepted, G12 accepted, G13 accepted, G14 accepted, G15 accepted, G18 accepted | G23 |
| **M24 Final release validation and acceptance** | Complete release scenarios, final accessibility audit and acceptance evidence | G22 accepted, G23 accepted | G24 |

## Accessibility verification sequencing

All dedicated accessibility testing is deferred to **M24-04, the final work package before G24 and the release acceptance decision**. No early milestone, including M0 and M23, has a keyboard, focus, screen-reader, contrast, zoom, accessible-name, or WCAG acceptance gate. Earlier milestones still validate that their implemented behavior works and is secure, but do not perform accessibility certification or audits. M23 completes interface polish; M24-04 evaluates the finished experience and records any remediation and re-test evidence before G24 can close. Accessibility remains part of the final release scope, not a waived requirement.

## Quarter-mile reliability checkpoints

Historical Docker/PostgreSQL volume compatibility is **not an M0 acceptance requirement** and is **not repeated at every commit, branch change or CI run**. Clean-database initialization, migration, deterministic seed and outage/recovery remain mandatory for G0.

The 25-milestone roadmap retains four legacy numbered checkpoint gates as fixed obligations. With parallel execution, these milestone labels no longer imply actual 25/50/75-percent chronological progress; they are mandatory checkpoints at the named gate regardless of completion order:

| Checkpoint | Milestone | Verification |
| --- | --- | --- |
| Q1, 25% | M6 / G6 | Exercise current PostgreSQL image against a disposable copy of an older representative data snapshot |
| Q2, 50% | M12 / G12 | Repeat compatibility with the latest retained historical snapshot and migration path |
| Q3, 75% | M18 / G18 | Repeat the isolated snapshot boot/read and integrity spot checks |
| Q4, final | M24-03 / G24 | Final historical snapshot compatibility review before M24-04 accessibility testing and final release assessment |

At each checkpoint, **if no representative historical volume exists**, record `NOT APPLICABLE` with a reason; never fabricate a test result or create a dependency on a user's personal workstation volume. Use a disposable clone or restored test backup, never the only original E-drive data volume. Preserve source and snapshot identification, PostgreSQL major version, startup, migration and representative read results.

**Exception:** Before applying a breaking schema, PostgreSQL-major or storage-layout change to an existing retained dataset, validate that migration against a safe copy at that change's rollout. This is deployment safety, not an extra routine M0 gate.

M19 remains the mandatory, more comprehensive **backup/restore and historical schema migration rehearsal**, separate from these quarterly lightweight compatibility checkpoints. Quarter checkpoints are milestone-based, not an automatic quarterly schedule.

## Staged delivery plan

### P0: Foundation and maritime records

#### M0: Engineering baseline verification

**Scope:** Verify the existing source-only foundation against real runtime evidence.
**Entry:** Existing implementation reviewed without assuming runtime correctness.
**Required work packages:** M0-01 Assess existing M0 branch; M0-02 Build and test foundations; M0-03 Verify migration and seed; M0-04 Verify local stack and browser; M0-05 Verify failure and hygiene.
**Exit G0:** Verified by GitHub Actions run #2 at `fec7429415fede121db8a4a34f0df72cd4fac609` and explicitly accepted on 2026-10-31. M0 was merged into `main`. G1 was subsequently verified, accepted and merged into `main` via PR #4; G2 and G3 were verified locally and accepted on 2026-10-31. G5 and G6 were subsequently accepted on 2026-11-02, and G7 was accepted on 2026-11-03. Later gates are recorded under their own milestones.
**Not covered by this milestone:** Shipment and tenant business functionality.

#### M1: Authentication and session lifecycle

**Scope:** Secure local account login, PostgreSQL-authoritative cookie session lifecycle, expiry, logout, logout-all, self-disablement and a functional authenticated browser shell. Full design in [M1 Authentication Design](M1_AUTHENTICATION_DESIGN.md).
**Entry:** G0 verified and accepted. D-001 accepted; see [D-001](ADR_D001_BROWSER_SESSIONS.md) and the [M1 Authentication Design](M1_AUTHENTICATION_DESIGN.md).
**Required work packages:** M1-01 Lock authentication contract and D-001; M1-02 Build additive identity/credential/session/event persistence; M1-03 Implement cookie auth, CSRF, login, logout and disablement endpoints; M1-04 Implement same-origin browser auth and execute [G1 verification](M1_VERIFICATION_PLAN.md).
**Exit G1:** Verified by [M1 verification evidence](M1_IMPLEMENTATION_VERIFICATION.md) and accepted on 2026-10-31. Merged via PR #4 at `8f9fc0d506a9e1dc1d4f5acab936622df988f413`. No production deployment approval is implied.
**Not covered by this milestone:** Organization membership and role isolation (M2), maritime resources (M3 onward), integration tokens (M7), public registration, external SSO, historical-volume checks and accessibility audit (M24-04). **M1 implemented, verified, accepted and merged into `main`.**

#### M2: Organizations and role isolation

**Scope:** Explicit memberships, roles and organization-scoped access. The [M2 architecture](M2_ARCHITECTURE_DESIGN.md) specifies organization/membership persistence, role grants, per-session organization selection and fail-closed tenant boundaries. The verified implementation is integrated into `main`.
**Entry:** G1 verified and accepted, with documented evidence and merged source.
**Required work packages:** M2-01 Model memberships and role grants; M2-02 Enforce permission boundary; M2-03 Implement organization selection; M2-04 Verify tenant isolation. See the [M2 implementation plan](M2_IMPLEMENTATION_PLAN.md) and [G2 verification plan](M2_VERIFICATION_PLAN.md).
**Verification:** All 25 scenarios of the [G2 verification plan](M2_VERIFICATION_PLAN.md) were executed locally on `fbddc1361d79b027275bb53b48133ba0dc7d5cb1`. The [executed record](M2_EXECUTED_VERIFICATION.md) lists the environment, E: storage configuration, suite counts, per-scenario evidence, security scans and the failure history. Earlier GitHub runs are retained there as history only.
**Exit G2:** All 25 scenarios passed locally on `fbddc1361d79b027275bb53b48133ba0dc7d5cb1`. G2 accepted on 2026-10-31; M2 merged via PR #5 at `1df638d5300191f6c2c6c9d201fd5f4c4ab9e562`. M3 subsequently passed complete local G3 verification, was explicitly accepted on 2026-10-31 and integrated into `main`.
**Not covered by this milestone:** Shipment domain CRUD and maritime reference data.

#### M3: Ports and vessels reference data

**Scope:** Validated, queryable and scoped port/vessel reference records.
**Entry:** G2 verified, explicitly accepted and merged, with [executed evidence](M2_EXECUTED_VERIFICATION.md).
**Required work packages:** M3-01 Specify port and vessel invariants; M3-02 Implement port persistence and endpoints; M3-03 Implement vessel persistence and endpoints; M3-04 Verify reference data browser flow. All four work packages are implemented and G3-S01 through G3-S25 passed locally on `b72025d35d62d0a8a45b466986a0b3bd89eebadb` ([executed verification](M3_EXECUTED_VERIFICATION.md)).
**Exit G3:** All 25 mandatory scenarios passed on the verified M3 source revision; G3 explicitly accepted on 2026-10-31 and M3 integrated into `main` by fast-forward. G4 was subsequently accepted on 2026-11-01.
**Not covered by this milestone:** Voyage, container, shipment and tracking persistence.

#### M4: Voyages and containers reference data

**Scope:** Validated organization-owned voyages and containers with explicit schedule/progress, checked container identity, tenant-safe persistence, versioned API and browser workflows.
**Entry:** G3 explicitly accepted. Resolve D-003 before implementing the identifier contract.
**Required work packages:** M4-01 finalize D-003 and freeze domain/API contracts; M4-02 voyage persistence/API; M4-03 container persistence/API in parallel after M4-01; M4-04 browser integration and G4. See [M4 architecture](M4_ARCHITECTURE_DESIGN.md) and [implementation plan](M4_IMPLEMENTATION_PLAN.md).
**Exit G4:** Accepted 2026-11-01 after independently reviewed [executed verification](M4_EXECUTED_VERIFICATION.md). All required executable tests passed on `600d7c787da9f9cd4a70225cb3e3c38c093c0dc6`; the evidence stage returned 1 only because D-003 was pending at run time, and D-003 Option B was explicitly approved before G4 acceptance.
**Decision:** [D-003 Option B](DECISIONS.md) accepted on 2026-11-01. ISO 6346:2022 U-only and tagged synthetic identifiers; full policy in the [decision record](M4_D003_CONTAINER_IDENTIFIER_PROPOSAL.md).
**Status:** M4-01 through M4-04 completed and accepted; M4 fast-forward integrated into `main`. [Implementation status](M4_IMPLEMENTATION_STATUS.md) and [G4 executed evidence](M4_EXECUTED_VERIFICATION.md) preserve scope and acceptance details.
**Not covered by this milestone:** M5 shipments, M6 assignments, tracking events, external registry verification.

#### M5: Shipment lifecycle and concurrency

**Scope:** Create, edit, search and archive organizational shipments.
**Entry:** G3 accepted before respective dependent work packages.
**Required work packages:** M5-01 freeze domain, lifecycle and roles; M5-02 implement schema and tenant-scoped commands; M5-03 implement optimistic concurrency and revocation races (parallel after M5-01); M5-04 verify full three-browser CRUD. Assignments remain M6. See [M5 plan](M5_IMPLEMENTATION_PLAN.md).
**Exit G5:** Accepted on 2026-11-02, based on the complete six-rule local contract and independently reviewed run 13 source `3e57af490d9a28dd1f0c482b6d20cd44f8a9fc91`. All 25 scenarios closed, 601 test executions passed, all 26 executable stages passed, and Trivy HIGH/CRITICAL findings were zero. The two derived report corrections changed no raw evidence or tested source. See [gate closure](M5_G5_GATE_CLOSURE.md).
**Not covered by this milestone:** Container/voyage assignment and event processing.

#### M6: Container and voyage assignments

**Scope:** Temporal and organization-safe shipment assignments.
**Entry:** G4 accepted, G5 accepted before respective dependent work packages.
**Required work packages:** M6-01 define and approve assignment invariants, M6-02 implement shipment-container links and M6-03 implement shipment-voyage links in parallel after M6-01, M6-04 integrate the complete allocation journey. See [architecture](M6_ARCHITECTURE_DESIGN.md) and [implementation plan](M6_IMPLEMENTATION_PLAN.md).
**Exit G6:** Accepted and integrated into `main` on 2026-11-02. Executable G6-S02 through G6-S25 passed on source `a94d7cd406a93806527d28ba7d2ce2d6ba3307b6`; G6-S01 closed by explicit approval of the [twelve-rule contract](M6_LOCAL_CONTRACT_DECISION.md). The original evidence stage exit 1 is retained as historical fact. The M0-only snapshot limitation and populated M5 upgrade proof are documented in [G6 closure](M6_G6_GATE_CLOSURE.md).
**Q1 snapshot checkpoint:** Verify a disposable copy of a retained historical PostgreSQL volume if available; otherwise record NOT APPLICABLE. This is a milestone checkpoint, not a per-commit test.
**Not covered by this milestone:** Tracking intake or analytics.

### P1: Event ingestion and decision rules

#### M7: Tracking contracts and source authentication

**Scope:** Versioned and authenticated event interface.
**Entry:** G3 accepted before respective dependent work packages. D-002 is accepted (2026-11-03, Option A).
**Required work packages:** M7-01 Pin external subset and contract; M7-02 Implement source entitlements; M7-03 Implement strict payload validation; M7-04 Verify ingestion contract tests. [D-002 proposal](M7_D002_TRACKING_REFERENCE_PROPOSAL.md), [architecture](M7_ARCHITECTURE_DESIGN.md), [implementation plan](M7_IMPLEMENTATION_PLAN.md) and [G7 matrix](M7_VERIFICATION_PLAN.md) define the solution; the implementation is recorded in [M7 status](M7_IMPLEMENTATION_STATUS.md) and its local technical verification in [M7 executed verification](M7_EXECUTED_VERIFICATION.md); G7 was explicitly accepted on 2026-11-03.
**Exit G7:** Explicitly accepted 2026-11-03 after 25/25 reconciled scenarios, independent supplement review and D-002 Option A. Integrated via PR #10 and PR #11; original run and supplements are preserved separately in [G7 closure](M7_G7_GATE_CLOSURE.md).
**Not covered by this milestone:** Inbox persistence and background processing.

#### M8: Durable event inbox and immutable history

**Scope:** Transactional receipt persistence and accepted event provenance.
**Entry:** G7 accepted, G6 accepted before respective dependent work packages. Resolve D-006 before applicable feature implementation. G7 permits contract design; M8-02 and M8-03 additionally wait for G6.
**Required work packages:** M8-01 Specify inbox and retention states; M8-02 Implement receipt and event schema; M8-03 Implement intake transaction path; M8-04 Verify persistent ingestion behavior. [M8 architecture](M8_ARCHITECTURE_DESIGN.md), [D-006 proposal](M8_D006_DURABILITY_PROPOSAL.md), [implementation plan](M8_IMPLEMENTATION_PLAN.md), [G8 matrix](M8_VERIFICATION_PLAN.md) and [implementation register](M8_IMPLEMENTATION_STATUS.md) document the source-locked M8 implementation and executed evidence. D-006 Option A and G8 accepted 2026-11-04 after independent review; see [gate closure](M8_G8_GATE_CLOSURE.md).
**Exit G8:** Accepted on 2026-11-04 after independent evidence review and D-006 Option A; see [gate closure](M8_G8_GATE_CLOSURE.md).
**Not covered by this milestone:** Worker retry scheduling and projected shipment state.

#### M9: Idempotent worker and reconciliation

**Scope:** At-least-once processing with effect-once business outcomes.
**Entry:** G8 accepted before respective dependent work packages.
**Required work packages:** M9-01 through M9-04 complete. G9 accepted 2026-11-05 with the mandatory transport-backlog condition; see [gate closure](M9_G9_GATE_CLOSURE.md). PR #16 merged at `43fe326`, followed by PR #18 at `4684352`.
**Exit G9:** Accepted 2026-11-05 with mandatory transport-backlog condition; see [gate closure](M9_G9_GATE_CLOSURE.md).
**Not covered by this milestone:** Shipment timelines, ETA rules and UI dashboards.

#### M10: Event timeline and projection rebuild

**Scope:** Ordered history, current status and explicit correction handling.
**Entry:** G9 accepted before respective dependent work packages.
**Required work packages:** M10-01 Specify deterministic event ordering; M10-02 Implement accepted timeline API; M10-03 Implement versioned projections; M10-04 Verify projection rebuild.
**Exit G10:** ACCEPTED on 2026-11-07 after approved fourteen-policy contract, source-locked technical verification, S01 conformance and S25 independent evidence review. The original source PR #23 and signed correction remediation [PR #28](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/28) are merged. See [G10 gate closure](M10_G10_GATE_CLOSURE_20261107.md). No transport hold removal, deployment or release follows from this milestone.
**Not covered by this milestone:** Delay classification, notifications and dashboard metrics.

#### M11: Delay rules and shipment exceptions

**Historical M11 source checkpoint (before acceptance):** Draft PR #31 was an earlier source-only candidate; G11 was subsequently accepted and merged through PR #33. See [gate closure](M11_M12_G11_G12_GATE_CLOSURE_20261108.md).

**Scope:** Explainable at-risk, delay and conflict detection.
**Entry:** G10 accepted before respective dependent work packages.
**Required work packages:** M11-01 Specify delay classification rules; M11-02 Implement exception evaluation; M11-03 Implement exception lifecycle; M11-04 Verify end-to-end exception flow.
**Exit G11:** **Satisfied and accepted 2026-11-08.** All 25 gate scenarios are closed by executed evidence and separate S01/S25 decisions. See [gate closure](M11_M12_G11_G12_GATE_CLOSURE_20261108.md).
**Not covered by this milestone:** Notifications and high-level KPI visualization, transport backlog resolution or predictive ETA.
**Accepted implementation:** [source status](M11_IMPLEMENTATION_STATUS.md), [architecture](M11_ARCHITECTURE_DESIGN.md), [implementation plan](M11_IMPLEMENTATION_PLAN.md) and [G11 gate evidence](M11_G11_EVIDENCE_MATRIX_20261108.md). No execution-graph dependency change.

### P2: Operational workspaces

#### M12: Shipment search and authorized export

**Historical M12 source checkpoint (before acceptance):** Draft PR #32 was an earlier source-only candidate; G12 was subsequently accepted and merged through PR #33. See [gate closure](M11_M12_G11_G12_GATE_CLOSURE_20261108.md).

**Scope:** Scoped filtering, detail navigation and CSV output.
**Entry:** G5 accepted before respective dependent work packages.
**Required work packages:** M12-01 Define search contract and pagination; M12-02 Implement scoped search services; M12-03 Implement controlled CSV export; M12-04 Verify search/export UX.
**Exit G12:** **Satisfied and accepted 2026-11-08.** 24 scenarios PASS, G12-S21 NOT APPLICABLE, following executed evidence and separate S01/S25 decisions. See [gate closure](M11_M12_G11_G12_GATE_CLOSURE_20261108.md).
**Q2 snapshot checkpoint:** Verify a disposable copy of a retained historical PostgreSQL volume if available; otherwise record NOT APPLICABLE. This is a milestone checkpoint, not a per-commit test.
**Not covered by this milestone:** KPI aggregation, geographic visualization and notification routing.

#### M13: Operational KPI definitions and dashboards

**Scope:** Reconciled, drillable throughput and delay metrics.
**Entry:** G11 accepted, G12 accepted before respective dependent work packages. Resolve D-005 before applicable feature implementation. KPI definitions may begin after G11, but aggregate-query integration waits for G12.
**Required work packages:** M13-01 Finalize KPI catalog and cutoffs; M13-02 Implement aggregate query services; M13-03 Build dashboard visualizations; M13-04 Verify dashboard correctness.
**Exit G13:** Conditionally accepted on 2026-11-12 and merged through PR #38; see [conditional decision](G13_S25_CONDITIONAL_ACCEPTANCE_DECISION_20261112.md). The condition is not lifted.
**Not covered by this milestone:** Maps and notification delivery.

#### M14: Route mapping and geographic context

**Scope:** Licensed and clearly labeled simulated route visualization.
**Entry:** G4 accepted before respective dependent work packages. Resolve D-004 before applicable feature implementation.
**Required work packages:** M14-01 Resolve map licensing and fallback; M14-02 Implement route visualization model; M14-03 Build interactive map interface; M14-04 Verify mapped data security.
**Exit G14:** All applicable tasks, negative tests, runtime evidence and documentation for M14 recorded; acceptance pending until explicitly confirmed.
**Not covered by this milestone:** Notifications and general dashboard widgets.

#### M15: Scoped in-app notifications

**Scope:** Authorized event and incident exception messaging.
**Entry:** G11 accepted before respective dependent work packages.
**Required work packages:** M15-01 Define recipient and deduplication rules; M15-02 Implement notification persistence; M15-03 Implement notification interface; M15-04 Verify recipient isolation.
**Exit G15:** Accepted 2026-11-12 after source-locked S25 evidence and explicit approval, merged through PR #44. P10/P12 restrictions remain.
**Not covered by this milestone:** Infrastructure alerts and incident creation.

### P3: Security and technical operations

#### M16: Audit logging and access hardening

**Scope:** Append-only evidence and strengthened authorization.
**Entry:** G3 accepted before respective dependent work packages.
**Required work packages:** M16-01 Define audit schema and privacy; M16-02 Implement append-only audit entries; M16-03 Harden security boundaries; M16-04 Verify security and audit matrix.
**Exit G16:** **Accepted and merged 2026-11-06 via PR #25, merge SHA `47ba55e2`.** Standalone source `e571157` and combined source `79318c6` had independently reviewed evidence, including the subsequent S07/S08/S28 supplement review with preserved source-attestation caveat. Combined tests passed 228 unit, 39 contract, 286 integration twice, 61 browsers per engine after same-SHA supplement, targeted mutants, security/stack/outage probes and a populated accepted-M9 upgrade. The F001 follow-up source `8ba7727` passed 17 focused and 286 full integration tests plus a targeted regression mutant. Four Option A integration decisions were accepted. See [G16 gate closure](M16_G16_GATE_CLOSURE.md). No deployment approved.
**Not covered by this milestone:** Telemetry dashboards and IT incident lifecycle.

#### M17: Observability and service health

**Scope:** Structured metrics, traces and meaningful operational alerts.
**Entry:** G3 accepted before respective dependent work packages.
**Required work packages:** M17-01 Define telemetry signals and thresholds; M17-02 Implement health and trace propagation; M17-03 Implement monitoring dashboards and alerts; M17-04 Verify diagnostic journey.
**Detailed execution and source mapping:** [Architecture](M17_ARCHITECTURE_DESIGN.md), [four-package delivery plan](M17_IMPLEMENTATION_PLAN.md), [nine approved local design decisions](M17_POLICY_PROPOSAL_20261112.md), [25 G17 scenarios and 75 atomic assertions](M17_VERIFICATION_PLAN.md), [machine-readable inventory](M17_G17_ASSERTION_INVENTORY_20261112.json), [fault runbook](M17_OPERATIONS_RUNBOOK.md). P01-P09 design baseline approved on 2026-11-12; measurement-dependent P02/P04/P09 targets and P05 local alert calibration remain part of G17. M17 is integrated into `main`. Earlier candidates failed, including the browser diagnostic proof in run #43589790235; the accepted candidate is the later Campaign 01. The original M17 DAG dependency edges are unchanged.
**Exit G17:** Technical evidence completed in Campaign 01. Integration accepted 2026-11-17 with the separate S25 signature condition recorded. Pre-release performance obligations remain.
**Not covered by this milestone:** Incident ticket workflows and recovery rehearsal.

#### M18: IT incident lifecycle and remediation

**Scope:** Actionable incident triage, notes, and closure evidence.
**Entry:** G17 accepted, G16 accepted before respective dependent work packages. Incident policy starts after G17; CRUD integration waits for G16.
**Required work packages:** M18-01 Define severity and state policy; M18-02 Implement incident CRUD and state controls; M18-03 Implement investigation and remediation; M18-04 Verify alert-to-incident workflow.
**Planning packet (2026-11-18, not implementation):** [status and authorization](M18_PLANNING_STATUS.md), [P01-P20 policy, decided under delegated authority](M18_POLICY_PROPOSAL_20261118.md), [architecture](M18_ARCHITECTURE_DESIGN.md), [implementation plan](M18_IMPLEMENTATION_PLAN.md), [25-scenario G18 verification plan](M18_VERIFICATION_PLAN.md), [75-assertion inventory](M18_G18_ASSERTION_INVENTORY_20261118.json), [disposable runbook](M18_OPERATIONS_RUNBOOK.md). The planning packet predates the implementation; see the checkpoint above. The canonical DAG and its prerequisites are unchanged.
**Refined contracts:** [transaction and security](M18_SECURITY_AND_TRANSACTION_CONTRACT.md), [decision-to-evidence crosswalk](M18_DECISION_TO_EVIDENCE_CROSSWALK.md), [API and UI examples](M18_API_AND_UI_CONTRACT_EXAMPLES.md). Graph dependencies are unchanged.
**Exit G18:** All applicable tasks, negative tests, runtime evidence and documentation for M18 recorded; acceptance confirmed on 2026-12-24 with disclosed deviations ([gate closure](M18_G18_GATE_CLOSURE_20261224.md)), integrated by PR #58, merge commit `8b344426`.
**Q3 snapshot checkpoint:** Verify a disposable copy of a retained historical PostgreSQL volume if available; otherwise record NOT APPLICABLE. This is a milestone checkpoint, not a per-commit test.
**Not covered by this milestone:** Backup restoration and release performance benchmarking.

### P4: Reliability and delivery assurance

#### M19: Database recovery and migration rehearsal

**Scope:** Verified fresh/historical upgrades and isolated restore.
**Entry:** G3 accepted before respective dependent work packages. Resolve D-008 before applicable feature implementation.
**Required work packages:** M19-01 Define recovery targets and safeguards; M19-02 Rehearse schema upgrade paths; M19-03 Implement backup and isolated restore; M19-04 Verify restored integrity.
**Exit G19:** All applicable tasks, negative tests, runtime evidence and documentation for M19 recorded; acceptance pending until explicitly confirmed.
**Not covered by this milestone:** Comprehensive security scanning and load benchmarks.

#### M20: Security assurance and dependency review

**Scope:** Adversarial regression and high-severity issue closure.
**Entry:** G3 accepted, G15 accepted, G18 accepted, G19 accepted before respective dependent work packages. M20-01 can begin after G3; adversarial regression waits for G15 and G18, dependency scanning for G19.
**Required work packages:** M20-01 Establish security review baseline; M20-02 Run permission and injection tests; M20-03 Run dependency and endpoint scans; M20-04 Remediate and reverify findings.
**Exit G20:** All applicable tasks, negative tests, runtime evidence and documentation for M20 recorded; acceptance pending until explicitly confirmed.
**Not covered by this milestone:** Performance benchmarking and hosted deployment.

#### M21: Performance and capacity benchmarks

**Scope:** Measured latency and bounded resource behavior.
**Entry:** G9 accepted, G12 accepted, G13 accepted before respective dependent work packages. Benchmark plans start after G9; shipment queries wait for G12, final bottleneck closure for G13.
**Required work packages:** M21-01 Define reference benchmark workload; M21-02 Benchmark shipment search; M21-03 Benchmark event processing and exports; M21-04 Resolve bottlenecks and record limits.
**Exit G21:** All applicable tasks, negative tests, runtime evidence and documentation for M21 recorded; acceptance pending until explicitly confirmed.
**Not covered by this milestone:** Cloud hosting and final UX polish.

#### M22: Deployment portability and cost controls

**Scope:** Complete local profile and optional guarded public demo.
**Entry:** G19 accepted, G20 accepted, G21 accepted before respective dependent work packages. Resolve D-007 before applicable feature implementation. Planning may start after G19; hardening waits for G20, and the final runbook check waits for G21.
**Required work packages:** M22-01 Finalize deployment profile and budget decision; M22-02 Harden local runtime profile; M22-03 Validate optional demonstration policy; M22-04 Verify deploy and rollback runbook.
**Exit G22:** All applicable tasks, negative tests, runtime evidence and documentation for M22 recorded; acceptance pending until explicitly confirmed.
**Not covered by this milestone:** Optional public infrastructure is not a mandatory acceptance path.

### P5: Release finish

#### M23: Interface polish and workflow consistency

**Scope:** Polished enterprise interface with complete functional workflows. No accessibility testing is required in M23.
**Entry:** G3 accepted, G12 accepted, G13 accepted, G14 accepted, G15 accepted, G18 accepted before respective dependent work packages. Visual-system definition may start after G3; complete operational workflow polish waits for G12, G13, G14, G15 and G18.
**Required work packages:** M23-01 Define visual system and navigation; M23-02 Polish operational workflows; M23-03 Complete error and offline states; M23-04 Finish interface consistency review.
**Exit G23:** All applicable tasks, negative tests, runtime evidence and documentation for M23 recorded; acceptance pending until explicitly confirmed.
**Not covered by this milestone:** Release acceptance or claims of final product certification.

#### M24: Final release validation and acceptance

**Scope:** Complete release scenarios and then perform the only formal accessibility test pass as the final work package before G24. Include automated checks and manual screen-reader, keyboard, focus, labels, contrast, zoom, responsive layouts, and complete workflows.
**Entry:** G22 accepted, G23 accepted before respective dependent work packages.
**Required work packages:** M24-01 Freeze deterministic demonstration fixtures; M24-02 Run end-to-end scenario suite; M24-03 Audit docs and test evidence; M24-04 Run final accessibility tests and release assessment.
**Exit G24:** All applicable tasks, negative tests, runtime evidence and documentation for M24 recorded; acceptance pending until explicitly confirmed.
**Q4 snapshot checkpoint:** M24-03 records the final historical-volume compatibility check, if a representative snapshot exists; the last work package M24-04 remains the complete final accessibility audit.
**Not covered by this milestone:** Public hosting and production accreditation; only documented local release readiness is required.

## Legacy milestone mapping

The revised identifiers are a **versioned replacement** for the earlier seven-milestone plan. Historical issue and task references using v1 identifiers are not automatically valid under v2. M0 task IDs M0-01 through M0-05 and gate G0 retain their original meaning.

| Previous milestone (v1) | New milestone boundaries (v2) |
| --- | --- |
| M0 Engineering Baseline | M0 |
| M1 Identity and Shipment Operations | M1-M6 |
| M2 Event Tracking | M7-M11 |
| M3 Analytics and User Interface | M12-M15 |
| M4 Security and IT Service Desk | M16-M18 |
| M5 Cloud and Reliability | M19-M22 |
| M6 Demonstration Release | M23-M24 |

**ID migration rule:** Previous M1-M6 node IDs and G1-G6 must be treated as superseded planning identifiers. The new work package IDs and gates are not equivalent to the old ones. When moving an issue or evidence reference to v2, match its deliverable and tests explicitly rather than copying an old ID. No completed evidence is inferred.

## Release scope boundary

The planned M14 map view and M15 in-app notifications remain in the release baseline, with licensed offline fallback and entitlement tests. A change to omit these requires an explicit PRD, acceptance, roadmap and graph revision. M22's public demonstration feasibility assessment does **not** require deploying to paid infrastructure. Enterprise asset management, service requests, change-management suites, commercial shipping feeds, public hosting, and advanced user customization remain future candidates, not additional G24 blockers.

## Gate transitions and evidence

1. Deliver one work package with a bounded output and a testable negative/failure case; parallelize only where the JSON dependency graph permits.
2. Update relevant security, schema, API, operations and decision records before calling the implementation complete.
3. Execute the specified tests, record exact revision/commands/fixture/environment and distinguish unrun from failed and passed checks.
4. Verify every dependency and applicable [Acceptance Criteria](ACCEPTANCE_CRITERIA.md) before recording a gate as verified; retain an explicit acceptance-pending state if not yet accepted.
5. If a gate is blocked, record it in [Status](STATUS.md). Do not skip ahead to dependent functionality without an approved sequencing change.

## Workspace constraint

All local development, test, cache, build, container and evidence storage must comply with the [E-drive Local Storage Policy](LOCAL_STORAGE_POLICY.md). Do not add new persistent C-drive storage. Unavoidable brief Windows temporary activity is permitted. Verify actual disk paths when starting each milestone.

## Documentation integrity checks

After any milestone or requirement edit, regenerate the graph with `node scripts/render-execution-graph.mjs`; run `node scripts/render-execution-graph.mjs --check` and `node scripts/check-planning-docs.mjs`. These checks validate structural consistency and links, not application functionality or milestone acceptance.

## Immediate execution

As of 2026-12-25, M0-M12/G0-G12, M15/G15 and M16/G16 are accepted and integrated into protected `main`. G13 remains conditionally accepted, G17 is accepted for integration with its signed S25-A03/F06 record outstanding, and G18 is accepted with disclosed deviations. G14 and G19-G24 are unaccepted and keep their explicit prerequisites. The M9 sustained transport-event processing hold remains binding pending separately approved, verified cap-safe backlog handling. Public hosting, production deployment and G24 release acceptance remain pending.

## M24-03 pre-release reconciliation reminder

The [pre-release documentation and evidence checklist](RELEASE_READINESS_TODO.md) is an open M24-03 task. Reconcile obsolete current-state wording, open planning PRs, final source-locked checks and independent gate evidence before the M24-04 accessibility audit and G24 acceptance. This reminder does not change execution-graph dependencies or accept an unverified milestone.
