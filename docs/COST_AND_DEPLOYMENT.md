# Cost and Deployment Strategy

**Current integration state (2026-11-17):** M17 observability is accepted for integration and merged into protected `main` through [PR #53](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/53) at `1a35838acf2d96d561c6d0288e972c33f3a5d2c5`. Authenticated Campaign 01 reports 51/51 stages passed and 72/72 technical assertions supported across 25 scenarios. Integration acceptance and the report sign-off are recorded. The separately signed S25-A03/F06 reviewer instrument remains outstanding. P09 is QUALIFIED PASS with the original f6/m3 failures preserved and optimization plus remeasurement due before G24. Telemetry remains default-off/private, and no production deployment is authorized. Earlier dated checkpoints are historical. [Acceptance decision](M17_G17_S25_ACCEPTANCE_DECISION_20261117.md).

**Historical G17 policy decision (2026-11-16):** P09 is **QUALIFIED PASS** only, based on four passing complete runs out of five, with the f6 FAIL and its unexplained latency burst preserved. The approved pooled p95 latency cap is 10% and paired mean peak-memory cap is 15%, unchanged. Performance optimization is deferred to pre-release readiness or an earlier jointly agreed remediation if source-locked verification fails. [Decision](M17_G17_P09_QUALIFIED_PASS_DECISION_20261116.md). **G17 NOT ACCEPTED:** final source-locked verification and distinct S25 sign-off remain pending.

**Deployment boundary:** No release, hosting expense or deployment is authorized by the P09 qualification. Reassess observability memory and latency cost at pre-release verification.

**Historical M17 correctness remediation (2026-11-13):** Candidate fixes for findings F17-001 through F17-014 are committed on the isolated feature branch, but .NET compilation, local Compose startup, collector/alert behavior, three-browser results, performance and G17-S25 have not been executed or accepted. **G17 remains NOT ACCEPTED with 0/25 scenarios and 0/75 atomic assertions reviewed.** [Remediation register](M17_CORRECTNESS_REMEDIATION_20261113.md).

**Historical M17 source candidate (2026-11-12):** The isolated `feature/m17-observability-20261112` branch now contains opt-in telemetry, private local monitoring configuration, scoped worker instrumentation, and verification scaffolding. The code has not been compiled or exercised in a source-locked G17 campaign. **G17 remains NOT ACCEPTED, 0/25 scenarios and 0/75 assertions executed, and protected `main` is unchanged.** [Candidate status](M17_IMPLEMENTATION_CANDIDATE_STATUS_20261112.md).

**M17 operating-cost design (2026-11-12):** [M17 P01-P09 approved design decisions](M17_POLICY_PROPOSAL_20261112.md) require a local bounded telemetry store and optional internal collector/dashboard, disabled by default. The local retention design is 24 hours or 250 MiB per isolated verification profile, whichever limit is reached first, with no authority to delete retained business or audit data. No SaaS, hosted dashboard, new port exposure, paid telemetry dependency, public deployment or production retention is approved. Resource budgets and storage sizing require measured G17 evidence before rollout. [M17 status](M17_PLANNING_STATUS.md).

**G15 current disposition (2026-11-12):** G15/S25 **ACCEPTED** and merged into `main` via PR #44 (`49934d793542ef43cfe587c54b16cfd5cce8e2f4`). Tested source `ebb28d2332ab6e7eb4264265db3ae35e8fbcbc35` passed run 43178122017; reviewer-independence attestation remains a disclosed procedural exception. G13 is still conditionally integrated. P10 fail-closed capture, P12 no deletion and default-off delivery remain mandatory; production rollout and G24 release are not approved. [Final decision](G15_S25_FINAL_ACCEPTANCE_20261112.md), [post-merge reconciliation](G15_S25_POSTMERGE_ACCEPTANCE_RECONCILIATION_20261112.md).


**Current source and gate status (2026-11-08):** G0-G12 and G16 are accepted and merged into `main`. M11/G11 and M12/G12 were independently reconciled and formally accepted through [gate closure](M11_M12_G11_G12_GATE_CLOSURE_20261108.md); their prior candidate and verification notes below are historical when dated earlier. M9 ARRI/DEPA sustained processing remains held at the 10,000 unresolved-item boundary; M10 projector default-off, ETA null and M11 evaluator opt-in. No deployment or production migration is authorized.

**Deployment decision (2026-12-25):** [D-007](DECISIONS.md#d-007-hosting-account-and-budget-ceiling) fixes a zero-cost local deployment. The optional public demonstration is disabled and undeployed. The hardened local profile and its scripts are described in the [M22 deployment runbook](M22_DEPLOYMENT_RUNBOOK.md). G22 is not accepted.

## Primary constraint

HarborOps must remain fully usable for essential development, testing, and product demonstration without mandatory paid services. An account with limited free credits is optional, not a prerequisite.

## Local-first stack

| Component | Baseline | Requirement |
| --- | --- | --- |
| API and worker | Locally executed .NET | Free SDK/runtime, no usage billing |
| Frontend | React/Vite local dev/build | No paid frontend dependency |
| Database | PostgreSQL container | Local volumes and backup controls |
| Monitoring | Local Prometheus/Grafana or equivalent | Opt-in and resource bounded |
| Gateway | Local reverse proxy, if required | No commercial ingress service |
| Maps | Compliant public tiles under provider policy, or local/offline fallback | No unlimited free request assumption |
| Dataset | Deterministic synthetic generator | No commercial vessel feed |
| Test tools | Open-source unit, integration, browser, and load tools | Repeatable without subscriptions |

## Optional education and free-tier resources

- Azure for Students: consider available student credits and eligible services only after checking current terms, verification status, and quotas.
- GitHub Education: eligible development tools may reduce IDE and testing costs; verify the current offer and limits.
- JetBrains educational tools: optional for eligible non-commercial educational use, subject to license terms.
- AWS Educate: optional learning and isolated exercises, not a dependency for application hosting.
- Free static hosting: may serve a public frontend demonstration, but does not imply a free ASP.NET Core backend.

Credits, free limits, verification requirements, and student entitlements change. Do not encode a fixed credit amount as a permanent architectural assumption.

## Mandatory local storage and capacity guardrail

The development working tree, dependency caches and verification evidence use configured E:-backed directories. Docker Desktop/WSL persistent data is E-backed in the verified setup. All controlled persistent project storage must remain on E:, including database volumes, browser test output and future tools. C: may be used only for unavoidable, short-lived Windows temporary writes. Follow [Local Storage Policy](LOCAL_STORAGE_POLICY.md) and verify actual paths before introducing a new tool or service. Do not move installed tools or delete existing files without approval.

## Deployment profiles

### G10 remediation deployment restriction, 2026-11-07

M10 signed correction authority, restricted database proof verification, atomic M16 audit, default Compose key supply and additive thirteenth migration are accepted and merged via [PR #28](https://github.com/ekamal22/HarborOps-Enterprise-Maritime-Logistics-IT-Operations-Platform/pull/28). Gate acceptance is not deployment authorization. Future persistent-data upgrades require backups and a separate operational decision. The M9 parked-transport hold remains in force.

### Profile L: Local complete system
All core modules available on one development computer. No externally hosted API. Preferred for automated tests and fault injection.

### Profile S: Public static demonstration
Static built frontend, synthetic snapshot data, prominent demonstration labeling. No real authentication or live operational APIs. Safe and cheap to keep online within provider limits.

### Profile H: Temporary hosted full-stack environment
Only after verifying student/free-tier eligibility, allowed spend, service quotas, data handling, and shutdown procedures. Host API, worker, and storage with restrictive networking and clear cost visibility.

## Cloud spending guardrails

1. Set an explicit monthly maximum acceptable spend; preferred target is zero.
2. Avoid services with unclear billing or charges after free credits expire.
3. Verify quotas, storage, networking/egress, logging, backups, and idle charges.
4. Configure budget alerts, but do not treat an alert as a hard spending cap.
5. Use short-lived environments and remove all resources afterward.
6. Record resource inventory, start/stop instructions, and billing account checks.
7. If a truly zero-charge guarantee cannot be established, stay local.

## Map and data usage

OpenStreetMap data and map tile services have different rights and operational limits. Follow provider attribution, rate limits, and usage conditions; provide a compliant fallback for demos. Historical AIS datasets require license and attribution review. Publicly accessible data does not necessarily grant unrestricted commercial reuse.

## M1 deployment profile and authentication storage

The isolated M1 GitHub Actions verification completed on a disposable runner with no permanent hosted application or recurring infrastructure dependency. The local profile adds a named Data Protection key-ring volume and reuses the existing PostgreSQL and Docker runtime. See [M1 verification](M1_IMPLEMENTATION_VERIFICATION.md). G1 was accepted on 2026-10-31 and PR #4 merged to `main`. This does not authorize hosting.

The accepted [M1 authentication design](M1_AUTHENTICATION_DESIGN.md) fits the existing no-charge React, ASP.NET Core and PostgreSQL Compose stack. It introduces no Redis, identity microservice, hosted account service or paid API. M1 needs only an additive PostgreSQL schema, an internal Nginx/Vite `/api/*` proxy and a small, durable ASP.NET Core Data Protection key-ring mount.

Local persistent application keys and credentials must reside in approved E-backed Docker storage under [Local Storage Policy](LOCAL_STORAGE_POLICY.md), not inside the read-only API image, not on C: and never in Git. Use secrets or interactive provisioning, not plaintext default accounts or reusable demonstration credentials. Hosted authentication remains blocked until HTTPS, host-only Secure cookies, trusted proxy configuration, secret provisioning and encryption of Data Protection keys at rest are verified. Same-origin loopback HTTP is development-only.

Verification must prove session persistence across restarts and immediate database revocation without checking a retained local Docker volume. Historical G1 verification used ephemeral GitHub-hosted runners. Current and future verification must run locally on E: while GitHub Actions remains prohibited. Authentication approval does not authorize cloud charges or public access.

## M2 deployment and verification boundary

M2 organization and membership authorization is included in the accepted local Compose application on `main`; no hosted identity or tenancy service was introduced. G2 passed in isolated local tests on E:, including migration preservation, scoped access denial, recovery, dependency review and high/critical image scans. [G2 evidence](M2_EXECUTED_VERIFICATION.md) identifies the verified source SHA. No public hosting or production deployment is approved. GitHub Actions execution remains prohibited unless explicitly restored.

## Deployment acceptance

- Setup steps work on a clean machine.
- Secrets are injected through protected configuration.
- Database backups are test-restorable.
- Monitoring endpoints are access-controlled.
- The hosted version indicates its synthetic/demo nature.
- Shutdown destroys or disables billable resources.

## Verified M0 modernization costs and storage

The .NET 10 SDK, derived PostgreSQL image, and browser runner can require additional local downloads and image build space. All such storage must remain on E: under [Local Storage Policy](LOCAL_STORAGE_POLICY.md); check free space and effective Docker/WSL paths before running. The PostgreSQL data volume must not be deleted or automatically migrated. These changes do not require paid hosting.

## M0 local infrastructure

`compose.yaml` uses self-hosted PostgreSQL 16, .NET 10 API/migrator containers on `main`, and a locally hosted React static frontend. No cloud account, map feed, or paid license is required for the intended baseline workflow. M0 Docker and dependencies were already installed and used locally for full G0 verification; no new tool installation was necessary. Publication hardening is integrated into `main`, all workflow definitions at current branch tips are manual-only, and repository-level GitHub Actions is disabled. The source repository is public, but no hosted application or new hosted verification is authorized. See [publication remediation](PUBLICATION_REMEDIATION_STATUS.md). G0 was verified on a temporary GitHub-hosted runner in run 41134743879; it did not provision permanent hosted infrastructure. No hosted resources have been provisioned, and no cloud spending has been authorized. Verify any development tooling license terms independently.

## M9 transport-backlog operating condition (approved 2026-11-05)

All six [M9-01 contract decision](M9_LOCAL_CONTRACT_DECISION.md) choices are approved, but sustained transport-event processing must remain disabled until M10 or separately approved, verified backlog handling prevents the `NeedsReconciliation` queue from exhausting the 10,000 unresolved-item bound. The default Compose stack does not start the optional M9 worker. G9, G16 and the later F001 extension have been accepted and merged as documented in [G9 closure](M9_G9_GATE_CLOSURE.md) and [G16 closure](M16_G16_GATE_CLOSURE.md); neither merge authorizes public hosting or production deployment. M10 was accepted through G10 gate closure and the subsequent signed-correction remediation merged through PR #28; no production deployment was authorized.
