# Requirements

**G17 current status (2026-11-17):** M17 observability is accepted for integration and merged through [PR #53](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/53) into protected `main` at `1a35838acf2d96d561c6d0288e972c33f3a5d2c5`. Authenticated Campaign 01 passed 51/51 stages with 72/72 technical assertions supported across 25 scenarios. The independent technical recommendation is PASS with qualifications; separate signed S25-A03/F06 reviewer documentation remains outstanding despite formal integration sign-off. P09 is QUALIFIED PASS with unchanged 10% and 15% budgets and mandatory pre-G24 remeasurement. Historical f6/m3 failures and default-off/private telemetry safeguards remain binding; no production deployment is authorized. Earlier dated checkpoints below are retained as history. [Acceptance decision](M17_G17_S25_ACCEPTANCE_DECISION_20261117.md).

**Historical G17 policy checkpoint (2026-11-16):** P09 is **QUALIFIED PASS** under unchanged 10% pooled p95 latency and 15% mean paired peak-memory limits. Four of five complete runs passed; f6 FAIL and its unexplained burst remain preserved. Optimize just before G24 release readiness or earlier if source-locked verification fails, with remediation jointly agreed. [P09 decision](M17_G17_P09_QUALIFIED_PASS_DECISION_20261116.md). **G17 NOT ACCEPTED:** final source-locked candidate verification and separate S25-A01/A02/A03 signed review are pending.

**Historical M17/G17 verification update (2026-11-13, superseded by the 2026-11-17 integration decision):** The G17 coverage register has 72 authored technical assertions and three pending independent S25 clauses. [Run #43462771279](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43462771279) failed scoped integration with 52 passed, one failed and zero skipped: its process-wide worker span listener and shared database could include unrelated queued work. The strict two-span, single receipt and durable generation assertions remain in the corrected test. [Run #43470770246](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/43470770246) was launched on source `a5c3af3829517ec10aed19861dc49ba936b63f97`; its final status is pending at this documentation checkpoint. All historical failed evidence is preserved. **G17 NOT ACCEPTED; acceptance pending.** [S25 readiness](M17_G17_S25_TEST_READINESS_20261113.md) | [Source-locked verification recovery](M17_G17_VERIFICATION_RECOVERY_20261113.md).

**G15 current disposition (2026-11-12):** G15/S25 **ACCEPTED** and merged into `main` via PR #44 (`49934d793542ef43cfe587c54b16cfd5cce8e2f4`). Tested source `ebb28d2332ab6e7eb4264265db3ae35e8fbcbc35` passed run 43178122017; reviewer-independence attestation remains a disclosed procedural exception. G13 is still conditionally integrated. P10 fail-closed capture, P12 no deletion and default-off delivery remain mandatory; production rollout and G24 release are not approved. [Final decision](G15_S25_FINAL_ACCEPTANCE_20261112.md), [post-merge reconciliation](G15_S25_POSTMERGE_ACCEPTANCE_RECONCILIATION_20261112.md).


**Current M9/G9 status (2026-11-05):** G9 was accepted with the mandatory [M9-01 transport-backlog operating condition](M9_LOCAL_CONTRACT_DECISION.md). M9 is integrated into `main` through PR #16 (`43fe326`) and PR #18 (`4684352`). The [G9 gate closure](M9_G9_GATE_CLOSURE.md) records the evidence review and residual limitations. No production or public deployment is authorized; sustained transport-event processing is held until M10 or another explicitly approved backlog mechanism is verified. Earlier planning or acceptance-pending language in historical subsections reflects the earlier project phase.

**Authority:** This document owns atomic FR/NFR identifiers and the permission matrix. The [Product Requirements Document](PRD.md) owns product outcomes and release boundaries. [Roadmap](ROADMAP.md) assigns milestone gates, [execution-graph.json](execution-graph.json) connects work packages to requirement IDs, and [Status](STATUS.md) owns delivery evidence.

The [Parallel Delivery Policy](PARALLEL_DELIVERY_POLICY.md) and version 3.0 [Execution Graph](EXECUTION_GRAPH.md) govern technical prerequisites: separate workstreams may progress independently after named accepted gates, but all cross-module security, data integrity and verification requirements remain mandatory. Requirement IDs and actual completion status are unchanged by the dependency redesign.

## Current M10 contract checkpoint

**M10/G10 checkpoint (2026-11-07):** Fourteen M10 local policies are approved (L07/L14 revised, L06 conditional and verified). Signed restricted correction authority, same-transaction M16 audit and upgrade-safe thirteenth migration are accepted and merged via PR #28. Original G10 evidence is source-locked to `3e81b88`, correction authority to `a26d19a`, and final historical upgrade and default Compose tests to `e3002bd`. See [G10 closure](M10_G10_GATE_CLOSURE_20261107.md).

## Requirement status

Requirements describe the intended complete product. G0 through G12, G15 and G16 are accepted; G13 is conditional; G17 is accepted for integration and G18 with disclosed deviations; G14 and G19-G24 are not accepted. FR-001 was implemented in M1 and FR-002 organization authorization in M2; both are integrated into `main` following explicit acceptance on 2026-10-31. A requirement is considered accepted only after its tests and acceptance evidence appear in [Status](STATUS.md) and the corresponding gate is explicitly accepted.

## Observed baseline and storage boundary

M0 baseline functionality is implemented on `main`, verified at `fec7429415fede121db8a4a34f0df72cd4fac609` by [GitHub Actions run #2](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/actions/runs/41134743879) and **G0 accepted** on 2026-10-31. The synthetic status endpoint, fresh PostgreSQL migration/seed, Compose startup and fault recovery are covered. This does **not** satisfy later shipment, tenant authorization, tracking or incident requirements. See [Status](STATUS.md) and [M0 Hardening Verification](M0_HARDENING_VERIFICATION.md).

All future requirements must comply with [Local Storage Policy](LOCAL_STORAGE_POLICY.md): controllable persistent project storage on E:, with unavoidable short-lived Windows temporary writes on C: permitted only as an exception.

## Functional requirements

| ID | Priority | Requirement | Evidence expected |
| --- | --- | --- | --- |
| FR-001 | Must | Controlled local account sign-in using Argon2id; PostgreSQL-authoritative protected-cookie sessions; expiry, logout, logout-all, account disablement, session revocation, CSRF defense and server-enforced protected endpoints | [M1 G1 verification](M1_VERIFICATION_PLAN.md): credential, lifecycle, browser and negative integration tests |
| FR-002 | Must | Enforce organization-scoped read/write access for every resource | Cross-organization denial tests |
| FR-003 | Must | Manage ports, vessels, and voyages with validation | API integration tests |
| FR-004 | Must | Create, edit, search, and archive shipments | CRUD and concurrency tests |
| FR-005 | Must | Assign containers to shipments and voyages with temporal constraints | Domain invariant tests |
| FR-006 | Must | Store inbound tracking events immutably with provenance | Persistence and audit tests |
| FR-007 | Must | Reject malformed events and quarantine invalid/unknown variants | Contract and negative tests |
| FR-008 | Must | Process duplicate event deliveries without duplicate business effects | Replay/idempotency tests |
| FR-009 | Must | Build a shipment timeline and current status from accepted events | Projection correctness tests |
| FR-010 | Must | Detect delays and state conflicts using explainable rules | Rule examples and edge-case tests |
| FR-011 | Must | Search shipments by identifiers, status, voyage, port, and date | Filtering and pagination tests |
| FR-012 | Must | Display aggregate operational KPIs and underlying rows | Reconciliation tests |
| FR-013 | Must | Export only the caller's authorized filtered dataset | Export authorization tests |
| FR-014 | Must | Record sensitive actions in append-only audit records | Audit visibility tests |
| FR-015 | Must | Expose readiness, liveness, and dependency health checks | Failure injection tests |
| FR-016 | Must | Manage incident tickets through defined lifecycle states | State transition tests |
| FR-017 | Must | Provide a deterministic synthetic demonstration dataset | Reproducibility tests |
| FR-018 | Should | Show route and location context on an interactive map | UI tests and licensing review |
| FR-019 | Should | Send in-app alerts for shipment and infrastructure exceptions (shipment part accepted in M15; infrastructure part **NOT MET**, see below) | Notification matrix tests |
| FR-020 | Should | Track incident root cause and associated remediation actions | Incident workflow tests |
| FR-021 | Could | Add an optional adapter for permitted external tracking APIs (no work package; not in this release) | Sandbox contract tests |
| FR-022 | Could | Add external SSO and enterprise identity mapping (no work package; not in this release) | Integration/security review |

**FR-019 status:** the accepted M15 scope covers shipment exceptions only and excludes infrastructure alerts ([M15 architecture](M15_ARCHITECTURE_DESIGN.md)). M17 raises local monitoring alerts, but they are not in-app notifications. The infrastructure part is therefore NOT MET until it is built or the requirement is changed by a recorded decision.

**FR-021 and FR-022 status:** the [execution graph](execution-graph.json) has no work package for either, so nothing in M0-M24 delivers them.

## M18 FR-016 and FR-020 allocation (2026-12-24, G18 Accepted and Integrated)

[The M18 planning register](M18_PLANNING_STATUS.md) maps FR-016 incident lifecycle and FR-020 root-cause/remediation to M18-01..04 and G18. [Architecture](M18_ARCHITECTURE_DESIGN.md), [policy proposals P01-P20](M18_POLICY_PROPOSAL_20261118.md), [verification plan](M18_VERIFICATION_PLAN.md), and [75-assertion inventory](M18_G18_ASSERTION_INVENTORY_20261118.json) define proposed incident permissions, append-only history, M16 audit, M17 safe evidence, English/Turkish workflows, and the Q3 snapshot gate. The proposed role table refines the existing general incident authorization matrix without changing any live permission today. P01-P20 rest on a delegated decision dated 2026-12-24. The implementation is verified locally (see the [verification record](M18_G18_LOCAL_VERIFICATION_20261118.md)). FR-020 root cause and remediation actions are tracked for every service; verified resolution is available only for `api` and `database`. G18 is Accepted with disclosed deviations and Integrated ([gate closure](M18_G18_GATE_CLOSURE_20261224.md)). Accepted G16/G17 protections, the M9 transport hold and no production deployment remain unchanged.

## Accepted M11 FR-010 implementation

The accepted [M11 implementation](M11_IMPLEMENTATION_STATUS.md) provides FR-010 schedule-risk and equipment-conflict rules using M5 workflow records and M10 equipment projections. FR-002/NFR-002 require scoped reads, Manager dispositions and M16 audit; NFR-007 requires UTC time comparisons. M11-P01..P12 and P10b are formally approved, and G11 was accepted through [gate closure](M11_M12_G11_G12_GATE_CLOSURE_20261108.md).

## M1 identity requirement allocation

[The accepted M1 design](M1_AUTHENTICATION_DESIGN.md) addresses `FR-001`, `NFR-002` and `NFR-003` for identity, credentials, cookies, keys and logs. Organization and role authorization is `FR-002`, implemented and accepted in M2; integration source authentication was implemented and accepted in M7. Human browser sessions use protected cookies, not browser JWT/refresh-token storage. D-001/G1 and G2 are accepted. The [M2 architecture](M2_ARCHITECTURE_DESIGN.md) and [executed G2 verification](M2_EXECUTED_VERIFICATION.md) record the completed tenant-isolation implementation on `main`.

## M2 organization authorization allocation (implemented, verified and accepted)

FR-002 and NFR-002 were implemented in M2-01 through M2-04 with live server-side permission resolution, organization memberships and role grants, session-owned organization selection, scoped resource predicates and immediate revocation. The existing role matrix below remains policy for future business operations. M2 implements organization/profile and membership APIs; shipment CRUD, event ingestion, exports and dashboards remain later milestones. The work is merged into `main` via PR #5 and the complete [G2 matrix](M2_VERIFICATION_PLAN.md) passed locally ([executed evidence](M2_EXECUTED_VERIFICATION.md)).

## M3 port and vessel reference-data allocation (G3 accepted)

FR-003 covers accepted M3 port/vessel and M4 voyage reference records. The M4 voyage slice implements tenant-scoped route and UTC window invariants, with independent migration, API, security and browser verification. [G4 executed evidence](M4_EXECUTED_VERIFICATION.md) is the M4 completion authority. Official registry validation remains out of scope.

## M4 requirement allocation (implemented and G4 accepted)

FR-003's voyage slice was implemented under M4-02: same-organization vessel and port route, nullable planned/actual UTC windows, explicit voyage status and immutable reference identity. FR-005's container reference slice was implemented under M4-03, with D-003 Option B accepted on 2026-11-01. FR-017 synthetic fixtures and the relevant NFR authorization, error, UTC, repeatability and evidence requirements were exercised. Shipment assignment intervals remain M6, after separately accepted G5 plus G4. See [M4 executed verification](M4_EXECUTED_VERIFICATION.md).

## M5 FR-004 allocation (implemented and G5 accepted)

M5-01 through M5-04 implement organization-scoped shipment CRUD and exact-version concurrency under FR-004 and FR-002. The accepted six-rule M5 local contract gives Analyst/Manager read-write, Auditor narrowly typed read-only and no implicit Administrator/Support business access. The full G5 matrix passed 601 executed tests and was explicitly accepted on 2026-11-02. See [M5 closure](M5_G5_GATE_CLOSURE.md), [architecture](M5_ARCHITECTURE_DESIGN.md) and [verification](M5_EXECUTED_VERIFICATION.md).

## M6 FR-005 allocation (implemented, verified and accepted)

FR-005 shipment-container and shipment-voyage assignments were implemented under the accepted [twelve-rule contract](M6_LOCAL_CONTRACT_DECISION.md). M6 provides tenant-owned UTC half-open intervals, PostgreSQL overlap exclusions, versioned closure, parent guards, route constraints and scoped allocation history. All G6 executable checks passed on the tested source; contract approval subsequently closed G6-S01. M6/G6 were explicitly accepted and merged on 2026-11-02. See [G6 closure](M6_G6_GATE_CLOSURE.md). Durable event intake and processing remain M8-M10 and advanced export remains M12; M7 source validation is accepted.

## Accepted M7 FR-007 source contract allocation

M7-01 to M7-04 satisfy the **validation and source-authentication** portion of FR-007 and the applicable FR-002, NFR-002, NFR-003, NFR-006 and NFR-007 boundaries. [M7 architecture](M7_ARCHITECTURE_DESIGN.md) and [G7 matrix](M7_VERIFICATION_PLAN.md) define the intended source-tenant credential and bounded payload behavior. FR-006 immutable durable event history, FR-008 idempotent processing and accepted-event acknowledgment are **not** delivered in M7: M8 introduces receipt persistence under D-006, followed by M9 and M10. D-002 Option A and M7/G7 were accepted 2026-11-03 following source-locked evidence and independently reviewed supplements. See [G7 closure](M7_G7_GATE_CLOSURE.md).

## M9 FR-008 effect-once processing allocation (accepted)

M9-01 to M9-04 implement the worker-claim, bounded retry/dead-letter and receipt-keyed resolution portion of FR-008, together with relevant FR-007 and NFR-004 recovery conditions. The [M9-01 local contract](M9_LOCAL_CONTRACT_DECISION.md) was approved on 2026-11-05 with a mandatory hold on sustained transport processing until M10 or another explicitly approved backlog mechanism is available. The [technical G9 record](M9_EXECUTED_VERIFICATION.md) reports 809/809 tests and 14/14 mutations passing, and the [browser supplement](M9_BROWSER_SUPPLEMENT.md) reports 174/174 passing executions. G9-S25 independent evidence review and formal G9 acceptance were completed on 2026-11-05; see [G9 closure](M9_G9_GATE_CLOSURE.md). M10 owns deterministic observed equipment-event projections and correction/rebuild semantics, but currently returns a null ETA and does not resolve parked ARRI/DEPA transport events. The accepted M9 transport hold and 10,000 unresolved-work admission cap remain binding until separately verified backlog handling is approved.

## M8 FR-006 / FR-008 durability allocation (G8 accepted)

[M8 architecture](M8_ARCHITECTURE_DESIGN.md) allocates **FR-006** immutable accepted event provenance and the receipt-level source-key uniqueness portion of **FR-008** to M8-01 through M8-04, including the NFR-002/003/004/006/007/008 checks for authorization, confidentiality, replay-safe recovery, API errors, UTC and reproducible execution. D-006 [Option A contract](M8_D006_DURABILITY_PROPOSAL.md) and G8 were accepted on 2026-11-04 after [independent evidence review](M8_G8_INDEPENDENT_EVIDENCE_REVIEW.md). This does **not** satisfy full FR-008 effect-once business outcomes: M9 provides worker claims, bounded retries, dead-letter and transactional reconciliation, and M10 provides projections. Invalid/unsupported M7 events remain rejected; a committed M8 receipt would not assert a valid shipment association. [G8-S01 through G8-S25](M8_VERIFICATION_PLAN.md) were reconciled by a full technical run, a separate D-006 decision and independent evidence review; see [G8 gate closure](M8_G8_GATE_CLOSURE.md). See [M8 implementation status](M8_IMPLEMENTATION_STATUS.md).

## Non-functional requirements

| ID | Area | Proposed target and verification |
| --- | --- | --- |
| NFR-001 | Cost | All essential workflows operate locally without payment details or paid subscriptions |
| NFR-002 | Security | All authenticated resources pass deny-by-default and cross-organization test matrix |
| NFR-003 | Confidentiality | No credentials, tokens, sensitive payloads, or private customer data in logs |
| NFR-004 | Reliability | Event replay is safe after process restart and repeated delivery |
| NFR-005 | Observability | User-facing failures can be correlated with structured logs, metrics, and traces |
| NFR-006 | API stability | Public endpoints versioned; errors use a consistent structured envelope |
| NFR-007 | Time handling | UTC at rest; no ambiguous local timestamp comparisons |
| NFR-008 | Quality | Required test suites pass from a clean database and reproducible local setup |
| NFR-009 | Final-release accessibility | Keyboard navigation, accessible names, visible focus, contrast, zoom, error announcements, responsive use and screen-reader workflows; all tested only in M24-04 before G24 |
| NFR-010 | Performance | For the defined reference dataset, p95 shipment search below 500 ms in local baseline |
| NFR-011 | Recovery | Restore procedure demonstrated on a disposable environment with integrity checks |
| NFR-012 | Operational safety | Fault simulations never affect external or production resources |

**Historical NFR-005 planning note (2026-11-12, superseded by the G17 status at the top of this page):** This unchanged requirement is assigned to [M17 architecture](M17_ARCHITECTURE_DESIGN.md) and [G17 verification](M17_VERIFICATION_PLAN.md). The plan defines 25 scenarios and 75 distinct atomic assertions, with authored technical tests and executed partial runs but no complete passing source-locked G17 campaign. P01-P09 design policies were approved on 2026-11-12; P02/P04/P09 numeric budgets and P05 alert calibration are still unverified. M17 metrics/traces must exclude private session, tenant and shipment identifiers, and must not replace M16 audit or alter authorization. G17 is not accepted.

Performance targets are engineering objectives, not measured outcomes. Test hardware, data volume, warm-up, network conditions, and sampling must be recorded with each result.

## Authorization matrix

| Operation | Analyst | Manager | Support | Administrator | Auditor |
| --- | --- | --- | --- | --- | --- |
| View scoped shipments | Yes | Yes | No | No | Read-only |
| Modify scoped shipments | Yes | Yes | No | No | No |
| View organization dashboards | Yes | Yes | No | No | Read-only grant |
| Manage user roles | No | No | No | Yes, within administrative scope | No |
| Manage incidents | No | Limited | Yes | Yes | Read-only grant |
| Export business data | Scoped | Scoped | No | No | No |
| View audit events | No | No | No | No | Read-only |

Every operation is denied without an authenticated subject, required permission, and matching organization scope. The role rules are in `src/HarborOps.Domain/Organizations/OrganizationPolicy.cs`. A read-only grant is given to one Auditor by an Administrator: dashboard grants through M13, incident grants through M18.

**Matrix corrections, 2026-12-25.** The earlier matrix did not match the source. Access in the product did not change.

- **Export:** it listed an approved scoped export for the Auditor. The accepted contract [M12-P08](M12_LOCAL_CONTRACT_DECISION_20261108.md) lets only Analyst and Manager export, and G12 verified the denial. The denial stays ([decision](DECISIONS.md)).
- **Shipments:** it listed explicit grants for Support and Administrator. No such grant exists, and both roles are always denied. The Auditor reads shipments by role, without a grant.
- **Technical telemetry:** it listed roles for telemetry access. The application has no telemetry permission. The optional local M17 dashboard has its own credentials, separate from organization roles ([runbook](M17_OPERATIONS_RUNBOOK.md)).

## Reporting definitions

- Active shipment: not archived, cancelled, or completed at the query cutoff.
- On-time arrival: actual arrival timestamp is no later than planned arrival, for completed eligible shipments.
- At risk: a rule-identified shipment with an unconfirmed future delay indicator.
- Delayed: latest accepted projected or actual milestone exceeds the plan under documented tolerance rules.
- Incident count: tickets that are not resolved or closed at query time.
- KPI denominators, exclusions, and query windows must accompany displayed results.
