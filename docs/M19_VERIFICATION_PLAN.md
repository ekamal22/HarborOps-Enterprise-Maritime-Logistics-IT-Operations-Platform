# M19 recovery and migration rehearsal: plan and assertion inventory

Gate G19, work packages M19-01 to M19-04, requirements NFR-011, NFR-012, NFR-008, NFR-003 and NFR-004. Objectives come from [D-008](DECISIONS.md#d-008-backup-retention-and-recovery-objectives). This plan does not accept the gate; results are in the [executed record](M19_EXECUTED_VERIFICATION.md).

## Scope and isolation

- One command, `scripts/m19/rehearse.sh`, on a clean checkout. It builds the PostgreSQL image, the API/migrator image and a rehearsal-only migration stepper from that revision.
- Only disposable `ho-m19-*` containers, volumes and network are created and removed by exact name. It refuses to start if any already exists. No retained `harborops*` resource is read or touched, and no port is published (NFR-012).
- Data is synthetic. Passwords and proof keys are random per run and passed through environment variables.
- Source for restore tests: a database built migration by migration with data added at each point, upgraded by the product migrator, with the M10 projector role provisioned as documented.

## Deliverables

| Item | Path |
| --- | --- |
| Backup, restore, verify, role check, retention | `scripts/m19/db-*.sh`, `scripts/m19/sql/` |
| Rehearsal and per-migration data seeds | `scripts/m19/rehearse.sh`, `scripts/m19/seed/`, `scripts/m19/MigrationStepper/` |
| Declared runtime privileges | `scripts/m19/role-matrix.tsv` |
| Runbook | [Operations](OPERATIONS.md#database-backup-and-isolated-restore-runbook-m19) |

## Self-checking coverage

The rehearsal discovers migrations, tables, columns, functions and triggers from the build and the database, and fails when any of them is not covered. A later migration therefore cannot pass unnoticed.

| Added by a later change | What must be added with it | Failing check otherwise |
| --- | --- | --- |
| Migration | `scripts/m19/seed/<migration-id>.sql` that changes data | C01, U01 |
| Table | Rows from the seed of the same migration; a line in `role-matrix.tsv` | U01, U02, F03, X02 |
| Column on an existing table | A non-null value from the seed of the same migration | U01 |
| Function, schema or changed grant | A matching line in `role-matrix.tsv` | F03, R01, X02 |
| Append-only trigger using an existing immutability function | The table in the X04 list | X04 |
| Verifier key table | A configured source in X03 | X03 |

## Assertion inventory

| ID | Assertion | Work package | Requirement |
| --- | --- | --- | --- |
| B01, B02 | Images and stepper build from the source revision; disposable database starts | M19-01 | NFR-008 |
| C01 | Every compiled migration has a data seed and every seed has a migration | M19-02 | NFR-008 |
| F01 | Fresh database reaches head through `--migrate`; history equals the compiled list; no pending model changes; integrity holds | M19-02 | NFR-008 |
| F02 | Running the migrator twice more changes no schema, grant or row | M19-02 | NFR-008 |
| F03 | Fresh install privileges equal the declared role matrix, confirmed by live probes | M19-02 | NFR-003 |
| U01, U02 | Stepping through every migration with data succeeds; each seed changes data and fills the tables and columns its migration added; every application table is populated at head | M19-02 | NFR-008, NFR-011 |
| U03 onward (one per migration) | From each historical point: the product migrator reaches head; earlier history, row counts and content hashes of pre-existing columns are unchanged; schema and grants equal a fresh install; integrity holds; ports that existed before M14 keep unknown coordinates | M19-02, M19-04 | NFR-011 |
| D01 | Down-migration behaviour recorded per migration on populated copies (survey, not a recovery claim) | M19-02 | NFR-011 |
| I01 | Migrator killed while blocked mid-upgrade: history is a consistent prefix, partial schema equals that point, data preserved, rerun completes | M19-02 | NFR-004, NFR-011 |
| I02 | Database killed mid-upgrade: same after crash recovery | M19-02 | NFR-004, NFR-011 |
| I03 | Migrator killed while the M14 migration is blocked after M18 has committed: same properties | M19-02 | NFR-004, NFR-011 |
| R01 | Populated source passes integrity and runtime role checks | M19-03 | NFR-003 |
| K01 | Backup under concurrent writes succeeds with checksums and manifest | M19-03 | NFR-011 |
| X01 | Restore into a new target matches migration history, row counts, content hashes, columns, constraints, indexes, triggers, functions, policies and grants; constraints revalidate | M19-03, M19-04 | NFR-011 |
| X02 | On the restored target: role attributes, password login, privileges equal to the role matrix, a live probe for every table operation, updatable column and denied function (denial is SQLSTATE 42501), and no rows from row level security tables without a signed scope | M19-04 | NFR-003 |
| X03 | Verifier keys come from configuration after restore | M19-04 | NFR-003 |
| X04 | Event, history and audit tables still reject update and delete | M19-04 | NFR-004, NFR-011 |
| X05 | Duplicate event and effect rejected, processed work terminal, expired lease reclaimable | M19-04 | NFR-004 |
| X06 | Representative projection, inbox, history and audit queries return seeded facts | M19-04 | NFR-011 |
| X07 | API starts on the restored database with the restricted role and a fresh key ring | M19-04 | NFR-011 |
| X10 | A read scope signed with the re-provisioned key shows only that organization's incidents and allows only the guarded writes; a wrongly signed scope shows nothing | M19-04 | NFR-003, NFR-011 |
| X11 | Restored port coordinates, their pair and range rule, and audit entries that name the changed fields without values | M19-04 | NFR-003, NFR-011 |
| X12 | Restored report members stay tied to their report and shipment without foreign keys: a member of a missing report or shipment is rejected, and deleting a report takes its members | M19-04 | NFR-011 |
| S01 | No database password or verifier key in backup content or logs | M19-03 | NFR-003 |
| S02 | No secret appears in the configuration of any container a restore starts, or in the target log | M19-03 | NFR-003 |
| N16 | A changed database privilege, which no dump carries, fails verification | M19-04 | NFR-003, NFR-011 |
| N01 to N04 | Corrupted dump, truncated dump, substituted backup and missing role are rejected; targets stay absent or empty | M19-03 | NFR-011, NFR-012 |
| N05 | Non-empty, existing, unlabelled, reserved-name and unowned-volume targets are refused, as is a backup user that cannot bypass row level security | M19-03 | NFR-012 |
| N06 to N10 | Tampered row, orphan row (including report members that have no foreign key), extra grant, disabled trigger and missing role are detected | M19-04 | NFR-003, NFR-011 |
| N11 to N15 | The coverage gates fail for an undeclared table, an undeclared function, a migration without a seed or a stale seed, a seed that changes nothing, and a new table or column left empty | M19-02, M19-04 | NFR-003, NFR-008 |
| K02 | Backup of the volume dataset, with sizes and duration | M19-03 | NFR-011 |
| X08 | Restore killed mid-load leaves an empty target; retry succeeds | M19-03 | NFR-004, NFR-011 |
| X09 | Clean restore of the volume dataset with role verification within 1800 seconds | M19-03, M19-04 | NFR-011 |
| T01 | Retention keeps 7 daily and 4 weekly, is dry-run by default and ignores unrelated entries | M19-01 | NFR-011 |

## Pass criteria and limits

A run passes only when every check reports PASS. A skipped or unbuildable check is not a pass. Limits that stay even after a pass: the volume dataset is small compared with a production system and timing comes from one workstation; no off-host copy, encryption, scheduling or point-in-time recovery is exercised; comparison normalizes PostgreSQL cast and parenthesis deparsing differences in schema text. After any later migration or role change the rehearsal must be run again on the integrated source.
