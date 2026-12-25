# G13 Open Conditions Record, 2026-12-25

**Status: G13 stays conditionally accepted.** This record closes the engineering and record gaps that were found on 2026-12-24. It does not lift the condition. That needs the combined campaign on one frozen source and a gate decision.

## State of each condition

| # | Condition | State |
| --- | --- | --- |
| 1 | D-005 item 8 required REPEATABLE READ, the source used READ COMMITTED | Resolved by [amendment 1](M13_D005_AMENDMENT_1_20261225.md). The check found a real defect in the evaluation instant, which is fixed |
| 2 | Idle cleanup is off by default and has no backlog alert | Decided, see below. The removal and alert targets are recorded as NOT MET |
| 3 | No disposition of the 24 prior scenarios (G13-S25-A02) | Written: [scenario disposition](G13_S25_A02_SCENARIO_DISPOSITION_20261225.md). All results are pending the combined campaign |
| 4 | Records existed only on an old branch | Restored, see below |
| 5 | An isolated baseline case passed when its filter matched no test | Fixed: `scripts/check-trx-count.mjs` requires exactly one executed and passed result with the expected name |
| 6 | A 40,000 shipment tenant had no report admitted on a shared database | **Open product defect.** The cause is traced and reproduced, see below. Not fixed |
| 7 | Signing out does not release a KPI snapshot | Assessed separately; not changed here |
| 8 | Reviewer independence | Open. Not attested |

## Delegated decision: final limits and cleanup default, 2026-12-25

Made by the implementer under advance authority to decide conservatively. It is open to reversal at the gate decision.

- **Live members per tenant: 1,000,000.** This replaces the earlier target of 2,000,000. It follows from four live reports of at most 250,000 members. Both limits are enforced and unchanged.
- **Idle cleanup: off by default, unchanged.** The service deletes rows in all organizations, so it runs only when an operator enables it with `HARBOROPS_M13_ENABLE_IDLE_CLEANUP=true`.

**Why off is acceptable for storage.** Every report build first removes up to eight expired reports of its own organization, and at most four can be live. An organization therefore keeps about four stored reports, or one million member rows, whether or not the cleanup runs. A report that expires while another is being built can stay until the next build. Expired reports cannot be opened.

**What is not met by default.** The policy record of 2026-11-10 set these targets:

| Target | Default configuration | Cleanup enabled |
| --- | --- | --- |
| Maintenance at most every 5 minutes, also when idle | **NOT MET** | Met by configuration (300 second maximum interval) |
| Expired reports removed within about 30 minutes | **NOT MET**: the last reports of an organization that builds no more stay stored | Not verified under load. One pass removes at most 128 reports |
| Alert on lag or backlog | **NOT MET** | **NOT MET**: a full pass writes the log warning "M13 expired snapshot backlog exceeds one bounded sweep", but no monitoring alert reads it |

An alert needs a new metric with a database function that counts expired reports across organizations. That is a new privileged read and is left for a separate change. Until then an operator can check with a database administrator login:

```sql
SELECT count(*) AS expired, min(expires_at_utc) AS oldest
FROM operational_kpi_reports WHERE expires_at_utc <= clock_timestamp();
```

## Report refusals on a shared database

**Defect: report builds of one organization can make every report build of another organization fail with 503 `report_timeout`.** It affects availability only. Builds fail closed, nothing partial is stored and no data crosses organizations.

| Experiment, 40,000 shipments in the reporting organization | Result |
| --- | --- |
| Eight builders beside two idle organizations of 85,000 shipments each | Four reports in 13.2 to 13.8 s, four prompt 429 refusals |
| Two such organizations, four builders each, started together | **No report in either.** All eight ended with 503 `report_timeout` at 25.1 s |

These are functional rehearsals on a shared machine, with other containers running during the second one. The times are not performance evidence.

- **Stored data of other organizations is not the cause.** The recorded plan reads shipments and status history through the organization's own index entries. The added test `RealisticTenantBesideLargerNeighboursStillAdmitsFourOfEightBuilders` keeps this checked.
- **Quotas and locks are not the cause.** Each is keyed by organization.
- **The cause is shared database capacity against a fixed 25-second budget.** One build took 10.3 s in the plan, of which 7.5 s were the per-row foreign key checks of about 220,000 members. Builders of equal size finish almost together, so when the machine is about twice as slow they all miss the limit. That explains why the result is none of four rather than some of four.

The earlier failure on `08918dac` had the same signature, but its test ran alone and its response codes were not kept. That it came from other load on the machine is an inference.

**Why it is not fixed here.** Raising the time limit or a quota is excluded. Removing the foreign keys would drop an integrity control. A limit on simultaneous builds across organizations would let some reports finish, but it adds a refusal or wait that one organization can cause for another. It needs a fairness rule and measurements on an idle machine. Reducing the cost of a build, for example with fewer stored rows per shipment, is the other route. This should be decided before G21 capacity work, and the gate decision should state whether it is accepted until then.

## Restored records

Copied from `origin/feature/g13-post-c3-remediation-20261111` at `6681f5da`. Each file starts with a note that names its commit, blob and every kind of change made. Findings and conclusions are unchanged.

| Record | Commit | Blob |
| --- | --- | --- |
| [D-005 approval](M13_D005_POLICY_APPROVAL_20261108.md) | `72e21edb` | `026fc17b` |
| [D-005 KPI catalog](M13_D005_KPI_DECISION_PROPOSAL.md), the definitions the approval refers to | `a9c42eb0` | `23765a7b` |
| [M13 verification plan](M13_VERIFICATION_PLAN.md) | `72e21edb` | `99b8d2dd` |
| [G13-S20 scope decision](G13_S20_SCOPE_DECISION_20261111.md) | `8b611eeb` | `520a1a4e` |
| [Review round 1](G13_S25_INDEPENDENT_REVIEW_ROUND1_20261110.md) | `22f2c09f` | `29842da6` |
| [Review round 2](G13_S25_INDEPENDENT_REVIEW_ROUND2_20261111.md) | `94ec7e02` | `116d9c7c` |
| [Review round 3](G13_S25_INDEPENDENT_REVIEW_ROUND3_20261111.md) | `ffde1fab` | `f93fe60b` |

The three review rounds each recommended NOT PASS for the source they examined. Links from these records to documents outside this tree point to the same branch.

## Targeted checks

Run on 2026-12-25 in disposable containers on PostgreSQL 16.15. These are not gate evidence.

| Check | Source | Result |
| --- | --- | --- |
| Two snapshot tests on the previous store source | `0b39eea8` plus the new tests | 1 passed, 1 failed as intended |
| The same two tests on the fix | committed as `77a5dd8a` | 2 of 2 passed |
| Neighbour case | committed as `77a5dd8a` | 1 of 1 passed |
| New mutant | `77a5dd8a` | Failed on its own assertion |
| Affected M13 and G13 classes | `b12cf26d` | 73 of 73 passed, none skipped |
| Result count and scenario disposition script tests | this tree | 7 of 7 passed |
| Two organizations building together | scratch copy of `77a5dd8a`, test not committed | Failed: the defect above |

All 46 mutation anchors were checked against the source; only the new mutant was run. Unit, contract, web and browser tests were not run, because nothing they cover changed. All script tests together: 536 of 539 passed at `ee8f3a93`. The three failures are in `g17-docker-ownership.test.mjs`, which uses live Docker networks and is unchanged here; each reported that a network it expected was not found. The cause was not established, and other work was using the same Docker host.

Evidence is under `E:\HarborOps-Verification\g13`, sealed at `ee8f3a93` with 36 files: archive `g13-ee8f3a93-20261225T050628Z.tar.gz`, SHA-256 `02964eac385334a56461d6c1885a37668a940275904af3b38d1d50c7b77c84e0`.

## What the combined campaign must contain for G13

All on one frozen source, with raw results kept.

1. Release build without warnings; all unit, contract and web tests; web build; documentation checks.
2. All `M13*` and `G13*` integration tests on an exclusive PostgreSQL 16.15 with `HARBOROPS_G13_EXCLUSIVE_POSTGRES=1`, no skipped case. This includes the three tests added here.
3. The M5, M6, M10, M11, M12, M15 and M16 regressions named under G13-S22, and the populated migration upgrade.
4. `scripts/g13-mutation-campaign.py`: clean controls and 46 mutants killed. `scripts/g13-security-mutation-campaign.py`: clean control and 4 mutants killed.
5. `scripts/g13-g15-process-crash.py`: the three G13 crash phases.
6. On an idle machine: the 85,000 shipment reference run with 30 samples (p50 at most 15 s, p95 at most 20 s), the realistic 40,000 shipment run, four and eight builders at 40,000, the refusal at 170,000 and the neighbour case, with `scripts/sample-g13-database-container.py` recording database CPU and memory.
7. `operational-kpis` browser specification in Chromium, Firefox and WebKit, plus the hosted content security policy case.
8. Dependency, image and secret scans.
9. `node scripts/g13-scenario-disposition.mjs --check` on the same source.

After that a reviewer must check the packet against the scenario disposition and record a result (G13-S25-A01 to A04), and the gate authority must decide on the conditional status, including the targets above that are not met.
