# G13-S25-A02: Disposition of the 24 Prior Scenarios, 2026-12-25

**Status: witnesses located, results pending.** This is the implementer's disposition for the reviewer to check. It is not a review, a test result or an acceptance.

The table covers 24 scenarios and 140 assertions: 137 automated and 3 policy. It is generated from the [assertion inventory](G13_G15_ASSERTION_INVENTORY_20261109.json) by `node scripts/g13-scenario-disposition.mjs`, which fails when a named test, mutant, crash phase or browser case is absent from the source. `--check` compares this file with the source.

**Disposition used for every automated assertion:** the named witness exists in the source; its result is "Pending combined campaign". Results of earlier campaigns belong to other source revisions and are not carried over; their raw files no longer exist.

Context: [verification plan](M13_VERIFICATION_PLAN.md), [review round 3](G13_S25_INDEPENDENT_REVIEW_ROUND3_20261111.md), [conditional decision](G13_S25_CONDITIONAL_ACCEPTANCE_DECISION_20261112.md), [open conditions](G13_OPEN_CONDITIONS_20261225.md).

## G13-S01

**Note:** A01: definitions approved 2026-11-08, amended 2026-12-25 for the consistency mechanism only. A04: limits recorded as a delegated decision on 2026-12-25; the idle removal and lag alert targets are NOT MET by default.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Approve the versioned D-005 KPI definitions | Policy record, see note | For the gate decision |
| A02 | Reconcile all reference KPI values and exact membership sets | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `OperationalKpiPolicyTests.CatalogHasFourteenDistinctVersionedMetricsAndClearDenominators` | Pending combined campaign |
| A03 | Verify Auditor viewing is an explicit active scoped grant | `M13OperationalKpiRuntimeTests.AuditorGrantRevocationDeniesDashboardAndOldReportMembers`; `M13OperationalKpiRuntimeTests.SignedAdminAndUngrantedAuditorScopesCannotReadKpiData`; `M13SecurityEnvelopeAcceptanceTests.RoleMatrixCoversCatalogOverviewAndDrillForEveryRole` | Pending combined campaign |
| A04 | Approve numerical permanent report storage and cleanup bounds | Policy record, see note | For the gate decision |
| A05 | Verify those bounds under measured reporting load | `M13ScaleLoadTests.RealisticSkewedTenantMeetsApprovedLatencyAndResourceBudgetsUnderTheRestrictedRole`; `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport`; stage: 85,000 shipment scale run, 30 samples; `M13TenantCapacityAcceptanceTests.IdleCleanupRemovesAtMostSixteenExpiredSnapshotsPerCallAndRejectsInvalidAuthority`; `M13TenantCapacityAcceptanceTests.FourLiveSnapshotsAreAdmittedFifthDeniedAndExpiredPruningRestoresCapacity` | Pending combined campaign |

## G13-S02

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Build the .NET solution in Release with warnings treated as errors | stage: warning-free Release build | Pending combined campaign |
| A02 | Execute domain and API contract tests against one source SHA | stage: unit tests; stage: contract tests | Pending combined campaign |
| A03 | Type-check and build the React application | stage: web type check and build; stage: web tests | Pending combined campaign |
| A04 | Check generated documentation and API compatibility | stage: API contract check; stage: documentation checks | Pending combined campaign |

## G13-S03

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Count current active shipments exactly once for K01 | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A02 | Reconcile every K02 workflow status bucket | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A03 | Exclude archived shipments from current K01/K02 members | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A04 | Exclude foreign-tenant shipments and source decoys | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |

## G13-S04

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Count only first Completed transitions inside the UTC window | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M13OperationalKpiRuntimeTests.FirstRecordedEventWinsWhenArrivedAndCompletedAreRecordedAgainLater` | Pending combined campaign |
| A02 | Count only first Cancelled transitions inside the UTC window | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A03 | Preserve historical throughput of subsequently archived shipments | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A04 | Never count cancellation as completion or duplicate transitions | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M13OperationalKpiRuntimeTests.FirstRecordedEventWinsWhenArrivedAndCompletedAreRecordedAgainLater` | Pending combined campaign |

## G13-S05

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Use the first recorded M5 Arrived transition for arrival measures | `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots`; `M13OperationalKpiRuntimeTests.FirstRecordedEventWinsWhenArrivedAndCompletedAreRecordedAgainLater`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A02 | Require a demonstrably applicable historical plan | `M13OperationalKpiRuntimeTests.CompletedShipmentWithoutAProvenPlanIsCompletedButNeverInTheArrivalDenominator`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; mutant `d05-plan-predicate-removed` | Pending combined campaign |
| A03 | Apply strict on-time and inclusive 60-minute grace boundaries | `M13OperationalKpiRuntimeTests.MaterializedK06IncludesExactlySixtyMinutesButNotOneMicrosecondLater`; `M13OperationalKpiRuntimeTests.PostgreSqlMicrosecondGraceAndUtcWeekBoundariesAreExact`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots`; mutant `k06-exact-sixty-minute-boundary`; mutant `k06-remove-tolerance` | Pending combined campaign |
| A04 | Return null percent for missing or zero denominators | `G13G15TruthTableAcceptanceTests.EmptyTenantNeverInventsPercentagesTrendsOrMembers`; `G13G15TruthTableAcceptanceTests.DraftOnlyTenantHasNoFalseCompletedArrivalDenominator`; browser case "M13 empty report shows insufficient denominators without false risk trends" | Pending combined campaign |
| A05 | Preserve correct member and denominator identity | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots`; browser case "M13 ratio rendering uses exact member numerators and half-up percentages" | Pending combined campaign |

## G13-S06

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Reject offset-less, date-only, nonzero-offset and invalid UTC timestamps | `OperationalKpiPolicyTests.RequiresExplicitRepresentableUtcTimestamp`; `G13FilterAcceptanceTests.MalformedUtcAndForeignFiltersDoNotCreateKpiReports` | Pending combined campaign |
| A02 | Cover pre-1970 and leap-day representable instants | `OperationalKpiPolicyTests.RequiresExplicitRepresentableUtcTimestamp`; `M13OperationalKpiRuntimeTests.PostgreSqlMicrosecondGraceAndUtcWeekBoundariesAreExact` | Pending combined campaign |
| A03 | Enforce half-open fromUtc/beforeUtc and 366-day maximum | `OperationalKpiPolicyTests.WindowsAreStrictHalfOpenAndBounded`; `G13FilterAcceptanceTests.MalformedUtcAndForeignFiltersDoNotCreateKpiReports` | Pending combined campaign |
| A04 | Distinguish exactly 60 minutes from 60 minutes plus a microsecond | `M13OperationalKpiRuntimeTests.MaterializedK06IncludesExactlySixtyMinutesButNotOneMicrosecondLater`; `M13OperationalKpiRuntimeTests.PostgreSqlMicrosecondGraceAndUtcWeekBoundariesAreExact`; mutant `k06-exact-sixty-minute-boundary` | Pending combined campaign |
| A05 | Bucket UTC day and week transitions deterministically | `M13OperationalKpiRuntimeTests.PostgreSqlMicrosecondGraceAndUtcWeekBoundariesAreExact` | Pending combined campaign |

## G13-S07

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Distinguish RecordedArrivalLate from schedule-overdue and slippage risk | `M13OperationalKpiRuntimeTests.RealM11OverdueEvaluationProducesDistinctDashboardRisk`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; mutant `k07-recorded-risk-dropped` | Pending combined campaign |
| A02 | Maintain factual Active condition after Manager Resolve | `M11ExceptionRuntimeTests.RecordedArrivalLateMayBeClosedWithoutErasingHistoricalFact` | Pending combined campaign |
| A03 | Treat DepartureSlippageRisk as a risk, never an ETA | `OperationalKpiContractTests.ReportingCatalogNeverLabelsScheduleRiskAsPhysicalArrival`; `NotificationTextTests.RuleTemplatesPreserveAcceptedM11EvidenceBoundary`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys` | Pending combined campaign |
| A04 | Require fresh M10 equipment conflict projection | `M11ExceptionRuntimeTests.EquipmentConflictCarriesExactAcceptedEventAndContainerWitness`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; mutant `k10-fresh-equipment-conflict-hidden` | Pending combined campaign |
| A05 | Reconcile reference K07 through K10 member identities | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; mutant `k07-recorded-risk-dropped`; mutant `k10-fresh-equipment-conflict-hidden` | Pending combined campaign |

## G13-S08

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Treat missing schedules and arrival provenance as unknown | `M11ExceptionRuntimeTests.NullSchedulesAreUnknownNotInventedDelays`; `M13OperationalKpiRuntimeTests.UnknownEvaluationDoesNotBecomeZeroRisk`; `G13G15TruthTableAcceptanceTests.DraftOnlyTenantHasNoFalseCompletedArrivalDenominator` | Pending combined campaign |
| A02 | Keep stale tracking/correction generations outside fresh coverage | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `G13M11SourceAcceptanceTests.SourceCorrectionReevaluationKeepsFrozenRiskAndRefreshesCurrentRisk`; mutant `correction-generation-stale-accepted` | Pending combined campaign |
| A03 | Preserve Unknown and Stale rather than reporting zero | `M13OperationalKpiRuntimeTests.UnknownEvaluationDoesNotBecomeZeroRisk`; `M11ExceptionRuntimeTests.ExpiredRuleCheckpointBlocksResolveUntilFreshReevaluation`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; mutant `unknown-evaluation-suppressed` | Pending combined campaign |
| A04 | Honor default-off M10 projector and opt-in M11 evaluator | `G13G15FeatureDefaultAcceptanceTests.M10ProjectorAndM11EvaluatorRequireExplicitOptIn` | Pending combined campaign |
| A05 | Reconcile K13 coverage and K14 unassessed member sets | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M13OperationalKpiRuntimeTests.UnknownEvaluationDoesNotBecomeZeroRisk`; mutant `coverage-force-complete`; mutant `unassessed-suppress-missing` | Pending combined campaign |

## G13-S09

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Never multiply members after duplicate M8 receipts | `G13TrackingSourceAcceptanceTests.ReplayedEquipmentReceiptsAndParkedTransportNeverInventKpiProgress` | Pending combined campaign |
| A02 | Never infer ARRI or DEPA progress from parked M9 attempts | `G13TrackingSourceAcceptanceTests.ReplayedEquipmentReceiptsAndParkedTransportNeverInventKpiProgress` | Pending combined campaign |
| A03 | Ignore out-of-order GTIN/GTOT as invented progress | `G13TrackingSourceAcceptanceTests.ReplayedEquipmentReceiptsAndParkedTransportNeverInventKpiProgress`; `M10RuntimeIdentityTests.LateWorkerEffectDuringRebuildIsNeverLostAndMarksTheProjectionStale` | Pending combined campaign |
| A04 | Honor accepted M10 correction generation and idempotency | `M10RuntimeIdentityTests.StolenDatabaseSessionIdsCannotForgeAnM10Correction`; `M10RuntimeIdentityTests.LateWorkerEffectDuringRebuildIsNeverLostAndMarksTheProjectionStale`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; mutant `correction-generation-stale-accepted` | Pending combined campaign |
| A05 | Recompute fresh M11 evaluations deterministically after correction | `G13M11SourceAcceptanceTests.SourceCorrectionReevaluationKeepsFrozenRiskAndRefreshesCurrentRisk` | Pending combined campaign |

## G13-S10

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Count distinct current Open/Acknowledged M11 occurrences for K11 | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M11ExceptionRuntimeTests.RecurrenceAfterAcknowledgedClearanceCreatesNewOccurrence`; `G13M11SourceAcceptanceTests.ConcurrentManagerDispositionAndReportDoNotDoubleCountOccurrence`; mutant `k11-include-resolved-occurrence` | Pending combined campaign |
| A02 | Bucket first openings, not arbitrary history rows, for K12 | `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `M11ExceptionRuntimeTests.RecurrenceAfterAcknowledgedClearanceCreatesNewOccurrence`; mutant `k12-suppress-first-openings` | Pending combined campaign |
| A03 | Treat reopened occurrences independently | `M11ExceptionRuntimeTests.RecurrenceAfterAcknowledgedClearanceCreatesNewOccurrence`; `M11ExceptionRuntimeTests.VerifiedClearancePersistsAcrossUnknownBeforeRecurrence` | Pending combined campaign |
| A04 | Honor human disposition and historical archive rules | `M11ExceptionRuntimeTests.ArchivedAcknowledgedRiskIsAutomaticallyClosed`; `G13M11SourceAcceptanceTests.ConcurrentManagerDispositionAndReportDoNotDoubleCountOccurrence` | Pending combined campaign |
| A05 | Retain Unknown/Stale provenance and avoid duplicate occurrence counts | `M13OperationalKpiRuntimeTests.UnknownEvaluationDoesNotBecomeZeroRisk`; `M13OperationalKpiRuntimeTests.ApprovedTwelvePlusTwoReferenceMetricsReconcileAllMemberKeys`; `G13M11SourceAcceptanceTests.ConcurrentManagerDispositionAndReportDoNotDoubleCountOccurrence` | Pending combined campaign |

## G13-S11

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Apply origin and destination filters to both totals and members | `G13FilterAcceptanceTests.OriginDestinationSourceAndVoyageFiltersAgreeWithMaterializedMembers`; mutant `origin-member-filter-ignored` | Pending combined campaign |
| A02 | Apply voyage assignment using valid as-of M6 boundaries | `G13FilterAcceptanceTests.OriginDestinationSourceAndVoyageFiltersAgreeWithMaterializedMembers` | Pending combined campaign |
| A03 | Exclude future, closed and superseded voyage assignments | `G13FilterAcceptanceTests.OriginDestinationSourceAndVoyageFiltersAgreeWithMaterializedMembers`; mutant `voyage-assignment-end-ignored` | Pending combined campaign |
| A04 | Apply permitted record-source filters consistently | `G13FilterAcceptanceTests.OriginDestinationSourceAndVoyageFiltersAgreeWithMaterializedMembers` | Pending combined campaign |
| A05 | Deny foreign UUID/port filters without revealing tenancy | `G13FilterAcceptanceTests.MalformedUtcAndForeignFiltersDoNotCreateKpiReports` | Pending combined campaign |
| A06 | Reconcile trends, denominators and pages to the same filtered set | `G13FilterAcceptanceTests.OriginDestinationSourceAndVoyageFiltersAgreeWithMaterializedMembers` | Pending combined campaign |

## G13-S12

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Deny foreign organizations, shipments and exception identities | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `G13FilterAcceptanceTests.MalformedUtcAndForeignFiltersDoNotCreateKpiReports`; `M13AdmissionControlAcceptanceTests.DirectPrivilegedReaderCallsReturnOnlyTheSelectedTenantsRows` | Pending combined campaign |
| A02 | Deny foreign report UUIDs, membership IDs and cursors | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots` | Pending combined campaign |
| A03 | Prevent cross-tenant disclosure through composite joins | `M13AdmissionControlAcceptanceTests.DirectPrivilegedReaderCallsReturnOnlyTheSelectedTenantsRows`; `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; mutant `member-sql-shipment-tenant-predicate-removed`; mutant `scoped-evaluations-organization-filter-removed`; mutant `scoped-exceptions-organization-filter-removed` | Pending combined campaign |
| A04 | Enforce restricted harborops_api RLS and signed M11 reads | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports`; `M13OperationalKpiRuntimeTests.SignedAdminAndUngrantedAuditorScopesCannotReadKpiData`; `G13G15RestrictedSqlAcceptanceTests.ApiAndWorkerCannotEnumeratePersonalReplayAndDispatchInternals`; `G13G15RestrictedSqlAcceptanceTests.RestrictedRolesCannotModifyMaterializedReportingMembership`; mutant `report-select-unrestricted`; mutant `member-select-unrestricted` | Pending combined campaign |
| A05 | Keep foreign and nonexistent probes indistinguishable | `M13SecurityEnvelopeAcceptanceTests.ForeignAndNonexistentKpiResourcesAreIndistinguishable` | Pending combined campaign |

## G13-S13

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Permit scoped Analyst and Manager KPI access | `M13SecurityEnvelopeAcceptanceTests.RoleMatrixCoversCatalogOverviewAndDrillForEveryRole`; `OperationalKpiPolicyTests.DedicatedPermissionDoesNotBroadenReadOrExportRights` | Pending combined campaign |
| A02 | Deny default Support and Administrator viewing | `M13SecurityEnvelopeAcceptanceTests.RoleMatrixCoversCatalogOverviewAndDrillForEveryRole`; `M13OperationalKpiRuntimeTests.SignedAdminAndUngrantedAuditorScopesCannotReadKpiData` | Pending combined campaign |
| A03 | Deny Auditor before explicit grant and permit only scoped view afterward | `M13OperationalKpiRuntimeTests.AuditorGrantRevocationDeniesDashboardAndOldReportMembers`; `M13SecurityEnvelopeAcceptanceTests.RoleMatrixCoversCatalogOverviewAndDrillForEveryRole` | Pending combined campaign |
| A04 | Make Auditor revoke immediately invalidate old reports | `M13OperationalKpiRuntimeTests.AuditorGrantRevocationDeniesDashboardAndOldReportMembers`; `G13G15RevocationAcceptanceTests.ExistingKpiReportCannotBeReadAfterAuthorityRevocation`; mutant `auditor-grant-version-revocation-bypassed` | Pending combined campaign |
| A05 | Never grant Auditor export or mutation authority | `OperationalKpiPolicyTests.DedicatedPermissionDoesNotBroadenReadOrExportRights`; `M13OperationalKpiRuntimeTests.AuditorGrantRevocationDeniesDashboardAndOldReportMembers`; `M13SecurityEnvelopeAcceptanceTests.RoleMatrixCoversCatalogOverviewAndDrillForEveryRole`; mutant `auditor-sql-grant-bypass` | Pending combined campaign |
| A06 | Apply the role matrix to catalog, overview and drill routes | `M13SecurityEnvelopeAcceptanceTests.RoleMatrixCoversCatalogOverviewAndDrillForEveryRole` | Pending combined campaign |

## G13-S14

**Note:** Signing out ends access to a stored report but does not free its quota place before expiry. That behaviour is assessed separately and is not changed here.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Revoke access after session expiry and logout-all | `G13G15RevocationAcceptanceTests.ExistingKpiReportCannotBeReadAfterAuthorityRevocation` | Pending combined campaign |
| A02 | Revoke access after account or organization suspension | `G13G15RevocationAcceptanceTests.ExistingKpiReportCannotBeReadAfterAuthorityRevocation`; `M13OperationalKpiRuntimeTests.AuditorGrantRevocationDeniesDashboardAndOldReportMembers` | Pending combined campaign |
| A03 | Revoke access after security-version or membership change | `G13G15RevocationAcceptanceTests.ExistingKpiReportCannotBeReadAfterAuthorityRevocation`; `M13OperationalKpiRuntimeTests.AuditorGrantRevocationDeniesDashboardAndOldReportMembers` | Pending combined campaign |
| A04 | Reject report drill after session or organization selection change | `G13G15RevocationAcceptanceTests.ExistingKpiReportCannotBeReadAfterAuthorityRevocation`; browser case "M13 switching organization discards the previous organization's report" | Pending combined campaign |
| A05 | Prevent in-flight report reads from crossing a committed revocation | `G13G15RevocationAcceptanceTests.QueuedKpiReportCannotPublishAfterCommittedSecurityRevocation` | Pending combined campaign |
| A06 | Clear protected KPI browser state on auth failure | browser case "M13 failed report clears old values and a retry builds a fresh snapshot"; browser case "M13 switching organization discards the previous organization's report" | Pending combined campaign |

## G13-S15

**Note:** A01 names a repeatable-read snapshot. The mechanism is one READ COMMITTED statement, as amended. The test named `RepeatableReadReport...` checks uncommitted data, not that isolation level. The 2026-12-25 check found that the evaluation instant could precede the data by the admission wait; fixed with a failing-first test and a mutant.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Use one repeatable-read snapshot for a full report and all members | `M13OperationalKpiRuntimeTests.RepeatableReadReportIgnoresUncommittedConcurrentShipmentTransition`; `M13OperationalKpiRuntimeTests.CommittedReportMembersRemainStableAcrossLaterWorkflowChanges`; `M13AdmissionControlAcceptanceTests.MemberFiguresComeFromOneStatementAndReadersUseItsSnapshot`; `M13AdmissionControlAcceptanceTests.EvaluationInstantFollowsTheAdmissionWaitSoNoReportMixesTwoMoments`; mutant `evaluation-instant-taken-before-the-admission-wait` | Pending combined campaign |
| A02 | Keep materialized members stable during concurrent M5 changes | `M13OperationalKpiRuntimeTests.RepeatableReadReportIgnoresUncommittedConcurrentShipmentTransition`; `M13OperationalKpiRuntimeTests.CommittedReportMembersRemainStableAcrossLaterWorkflowChanges` | Pending combined campaign |
| A03 | Keep M11 evaluation and Manager disposition consistent with the snapshot | `G13M11SourceAcceptanceTests.ConcurrentManagerDispositionAndReportDoNotDoubleCountOccurrence` | Pending combined campaign |
| A04 | Allow later M12 live detail to differ with clear labelling | `M13OperationalKpiRuntimeTests.CommittedReportMembersRemainStableAcrossLaterWorkflowChanges`; browser case "M13 expired report drill shows no stale member data and refresh resets the drill" | Pending combined campaign |
| A05 | Never hold a report-building SQL transaction across HTTP drill pages | `M13OperationalKpiRuntimeTests.FrozenKpiMembersPageExactlyOnceAcrossOneHundredRows`; `M13AdmissionControlAcceptanceTests.SixDistinctUsersGetExactlyFourReportsAndTwoCapacityRefusals` | Pending combined campaign |

## G13-S16

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Bind report tokens to actor, session, organization and report ID | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots` | Pending combined campaign |
| A02 | Bind tokens to policy/filter digest and expiry | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports` | Pending combined campaign |
| A03 | Reject tampering, expiry and wrong metric or trend bucket | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots` | Pending combined campaign |
| A04 | Deny other-session and other-organization token replay | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots` | Pending combined campaign |
| A05 | Page materialized member keys exactly once with limit at most 100 | `M13OperationalKpiRuntimeTests.FrozenKpiMembersPageExactlyOnceAcrossOneHundredRows`; `M13OperationalKpiRuntimeTests.RestrictedRoleReportReconcilesRecordedArrivalAndMemberSnapshots`; mutant `malformed-kpi-member-cursor-admitted` | Pending combined campaign |

## G13-S17

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Return null and Not enough data for zero denominator | `G13G15TruthTableAcceptanceTests.EmptyTenantNeverInventsPercentagesTrendsOrMembers`; `G13G15TruthTableAcceptanceTests.DraftOnlyTenantHasNoFalseCompletedArrivalDenominator`; browser case "M13 empty report shows insufficient denominators without false risk trends" | Pending combined campaign |
| A02 | Use exact integer counts with no overflow | `M13OperationalKpiRuntimeTests.TwelveShipmentsAndTwoForeignDecoysReconcileExactMembers`; `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport` | Pending combined campaign |
| A03 | Round percentages only for display and by approved half-up rule | browser case "M13 ratio rendering uses exact member numerators and half-up percentages" | Pending combined campaign |
| A04 | Do not convert unknown to zero | `M13OperationalKpiRuntimeTests.UnknownEvaluationDoesNotBecomeZeroRisk` | Pending combined campaign |
| A05 | Do not produce misleading trends for empty tenants | `G13G15TruthTableAcceptanceTests.EmptyTenantNeverInventsPercentagesTrendsOrMembers`; browser case "M13 empty report shows insufficient denominators without false risk trends" | Pending combined campaign |

## G13-S18

**Note:** The upgrade test starts from the thirteen-migration baseline named in its title. Later migrations are covered by the ordering and model tests; the campaign must run all three on the integrated source.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Apply a fresh full migration sequence successfully | `MigrationSnapshotTests.Migrations_AreDiscoveredInOrder`; `MigrationSnapshotTests.ModelSnapshot_MatchesCurrentEntityModel` | Pending combined campaign |
| A02 | Upgrade populated accepted-main databases without losing rows | `M11M12UpgradeTests.PopulatedAcceptedThirteenMigrationDatabaseSurvivesCombinedNineteenMigrationUpgrade` | Pending combined campaign |
| A03 | Preserve accepted grants, functions, constraints and M11/M12 behavior | `M11M12UpgradeTests.PopulatedAcceptedThirteenMigrationDatabaseSurvivesCombinedNineteenMigrationUpgrade` | Pending combined campaign |
| A04 | Verify EF snapshot and M13/M15 migration identity and order | `MigrationSnapshotTests.Migrations_AreDiscoveredInOrder`; `MigrationSnapshotTests.ModelSnapshot_MatchesCurrentEntityModel` | Pending combined campaign |
| A05 | Fail closed on destructive downgrade without deleting history | `M15DowngradeGuardAcceptanceTests.DowngradeOfAMigrationHoldingDeliveryEvidenceFailsClosedAndLeavesEveryRow`; `M11M12UpgradeTests.PopulatedAcceptedThirteenMigrationDatabaseSurvivesCombinedNineteenMigrationUpgrade`; mutant `m15-downgrade-guard-turned-into-a-notice` | Pending combined campaign |

## G13-S19

**Note:** A02: no natural serialization conflict is expected under READ COMMITTED, so its witness injects the error. A13: cleanup stays off by default.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Roll back partial report builds after PostgreSQL failures | `M13FaultRecoveryTests.BlockedMemberMaterializationRollsBackAndRecovers`; `M13OperationalKpiRuntimeTests.ExpiredReportPruningIsBoundedAndCannotDeleteForeignTenant`; crash phase `G13BeforeReportCommit`; mutant `tenant-quota-rejection-rollback-bypassed`; `M13AdmissionControlAcceptanceTests.LateQuotaDecisionRefusesAndRollsBackWhenCapacityWasTakenAfterTheEarlyCheck` | Pending combined campaign |
| A02 | Handle SQL timeout, cancellation and serialization conflicts | `M13FaultRecoveryTests.BlockedMemberMaterializationRollsBackAndRecovers`; mutant `member-materialization-timeout-reverted-to-15s`; `M13AdmissionControlAcceptanceTests.SerializationFailureAtAdmissionRetriesAndPublishesOnlyOneSnapshot` | Pending combined campaign |
| A03 | Recover correctly from process kill before and after commit | crash phase `G13BeforeReportCommit`; crash phase `G13AfterReportCommit`; crash phase `G13DuringLiveApiBuild` | Pending combined campaign |
| A04 | Interrupt expired-report cleanup without losing history | `M13OperationalKpiRuntimeTests.ExpiredReportPruningIsBoundedAndCannotDeleteForeignTenant`; `M13TenantCapacityAcceptanceTests.IdleCleanupRemovesAtMostSixteenExpiredSnapshotsPerCallAndRejectsInvalidAuthority`; `M13TenantCapacityAcceptanceTests.InterruptedIdleCleanupRollsBackWithoutRemovingReportsOrBusinessEvidence` | Pending combined campaign |
| A05 | Release locks and avoid truncated/partially visible reports | `M13FaultRecoveryTests.BlockedMemberMaterializationRollsBackAndRecovers`; `M13AdmissionControlAcceptanceTests.ClientCancellationRollsBackReleasesTheSlotAndLeavesNoSnapshot`; `M13AdmissionControlAcceptanceTests.SixDistinctUsersGetExactlyFourReportsAndTwoCapacityRefusals` | Pending combined campaign |
| A06 | Preserve M5 through M12 immutable evidence during cleanup | `M13OperationalKpiRuntimeTests.ExpiredReportPruningIsBoundedAndCannotDeleteForeignTenant`; `M13TenantCapacityAcceptanceTests.IdleCleanupRemovesAtMostSixteenExpiredSnapshotsPerCallAndRejectsInvalidAuthority`; `M13TenantCapacityAcceptanceTests.InterruptedIdleCleanupRollsBackWithoutRemovingReportsOrBusinessEvidence` | Pending combined campaign |
| A07 | Admit four live reporting snapshots per tenant and deny the fifth with a bounded error that discloses no counts | `M13TenantCapacityAcceptanceTests.FourLiveSnapshotsAreAdmittedFifthDeniedAndExpiredPruningRestoresCapacity`; mutant `tenant-quota-active-report-cap-bypassed`; mutant `tenant-quota-session-scope-bypassed`; `M13AdmissionControlAcceptanceTests.LateQuotaDecisionRefusesAndRollsBackWhenCapacityWasTakenAfterTheEarlyCheck` | Pending combined campaign |
| A08 | Restore tenant capacity by removing an expired snapshot without removing any live snapshot or business record | `M13TenantCapacityAcceptanceTests.FourLiveSnapshotsAreAdmittedFifthDeniedAndExpiredPruningRestoresCapacity` | Pending combined campaign |
| A09 | Bound database-wide idle cleanup to sixteen deletions per call and reject invalid limits and non-runtime logins | `M13TenantCapacityAcceptanceTests.IdleCleanupRemovesAtMostSixteenExpiredSnapshotsPerCallAndRejectsInvalidAuthority`; mutant `idle-cleanup-limit-guard-widened` | Pending combined campaign |
| A10 | Enforce the scoped 25 second member materialization boundary: a 20 second wait completes, a 28 second wait fails closed at about 25 seconds with no partial rows and recovers | `M13FaultRecoveryTests.BlockedMemberMaterializationRollsBackAndRecovers`; mutant `member-materialization-timeout-reverted-to-15s`; mutant `member-materialization-planner-guard-removed` | Pending combined campaign |
| A11 | Never leak the planner or statement timeout settings to pooled API connections after success, refusal, timeout, cancellation and rollback | `M13AdmissionControlAcceptanceTests.PlannerAndTimeoutSettingsNeverOutliveABuildOnAConnectionThatIsNotReset`; `M13FaultRecoveryTests.BlockedMemberMaterializationRollsBackAndRecovers`; `M13TenantCapacityAcceptanceTests.FourLiveSnapshotsAreAdmittedFifthDeniedAndExpiredPruningRestoresCapacity`; mutant `planner-setting-made-session-wide` | Pending combined campaign |
| A12 | Limit one user to two active reports across sessions inside the four-per-tenant limit, with a distinct refusal code | `M13TenantCapacityAcceptanceTests.OneUserIsLimitedToTwoActiveReportsAcrossSessionsInsideTheTenantLimit`; mutant `user-report-cap-bypassed` | Pending combined campaign |
| A13 | Keep the idle report cleanup off unless explicitly enabled, bounded to sixteen deletions per call when enabled, and confined to expired snapshots | `M13TenantCapacityAcceptanceTests.IdleCleanupIsOffByDefaultAndRunsOnlyWhenExplicitlyEnabled`; `M13TenantCapacityAcceptanceTests.IdleCleanupRemovesAtMostSixteenExpiredSnapshotsPerCallAndRejectsInvalidAuthority`; `G13G15RuntimeOptInAcceptanceTests.DefaultHostRegistersNeitherBackgroundServiceAndExplicitSettingsRegisterEach`; mutant `idle-cleanup-registered-by-default` | Pending combined campaign |
| A14 | Admit at most the tenant's remaining capacity as concurrent report builds and refuse every other builder promptly with the explicit 429 before the heavy member statement runs | `M13AdmissionControlAcceptanceTests.BuildSlotsRefuseExcessBuildersPromptlyAndLiveReportsShrinkTheFreeSlots`; `M13AdmissionControlAcceptanceTests.SixDistinctUsersGetExactlyFourReportsAndTwoCapacityRefusals`; `M13ConcurrentAcceptanceTests.RealisticSkewedFortyThousandShipmentTenantAdmitsFourOfEightBuildersAndRefusesTheRestPromptly`; mutant `build-slot-admission-removed`; mutant `build-slot-capacity-ignores-live-reports` | Pending combined campaign |
| A15 | Serialize the tenant quota decision and commit per tenant, commit nothing while waiting, and release the admission slot and roll back when the client gives up | `M13AdmissionControlAcceptanceTests.QuotaDecisionWaitsForTheTenantLockAndCommitsNothingWhileWaiting`; `M13AdmissionControlAcceptanceTests.ClientCancellationRollsBackReleasesTheSlotAndLeavesNoSnapshot`; mutant `tenant-quota-advisory-lock-removed`; `M13AdmissionControlAcceptanceTests.TwoStoredReportsAndTwoNonPositionalBuildSlotsRefuseAnotherBuildEarly`; `M13AdmissionControlAcceptanceTests.LateQuotaDecisionRefusesAndRollsBackWhenCapacityWasTakenAfterTheEarlyCheck` | Pending combined campaign |

## G13-S20

**Note:** The original single report for 170,000 realistic shipments was superseded on 2026-11-11, not met. Timing results need an otherwise idle machine. Builds of two organizations at once can all time out, an open defect that no assertion here covers. A07: see G13-S01-A04.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Capture restricted application-role query plans at empty and small scale | `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport`; stage: 85,000 shipment scale run, 30 samples | Pending combined campaign |
| A02 | Capture medium and supported 85k-shipment reference query plans | `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport`; stage: 85,000 shipment scale run, 30 samples | Pending combined campaign |
| A03 | Measure 30 requests and enforce approved p50/p95 | `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport`; stage: 85,000 shipment scale run, 30 samples | Pending combined campaign |
| A04 | Record CPU, memory, temporary files and write amplification | `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport`; stage: 85,000 shipment scale run, 30 samples; `M13ScaleLoadTests.RealisticSkewedTenantMeetsApprovedLatencyAndResourceBudgetsUnderTheRestrictedRole`; stage: database container CPU and memory samples | Pending combined campaign |
| A05 | Enforce request/statement timeout and 250k-member ceiling | `M13ScaleLoadTests.Mixed85kShipmentsProduceExactBoundedReport`; `M13FaultRecoveryTests.BlockedMemberMaterializationRollsBackAndRecovers`; mutant `report-cap-wrong-comparison` | Pending combined campaign |
| A06 | Verify four separate authorized concurrent reporting principals | `M13ConcurrentAcceptanceTests.FourAuthorizedPrincipalsBuildIndependentTenantScopedReportsConcurrently`; `M13ConcurrentAcceptanceTests.RealisticSkewedFortyThousandShipmentTenantCompletesFourSimultaneousBuilds` | Pending combined campaign |
| A07 | Approve permanent storage and bounded cleanup numerical limits | Policy record, see note | For the gate decision |
| A08 | Meet the approved p50 15 s and p95 20 s budgets and resource envelope on a realistic skewed 40,000 shipment tenant under the restricted API role | `M13ScaleLoadTests.RealisticSkewedTenantMeetsApprovedLatencyAndResourceBudgetsUnderTheRestrictedRole`; stage: 85,000 shipment scale run, 30 samples | Pending combined campaign |
| A09 | Complete four simultaneous builders of a realistic 40,000 shipment tenant with no 503 inside the 30 second proxy envelope | `M13ConcurrentAcceptanceTests.RealisticSkewedFortyThousandShipmentTenantCompletesFourSimultaneousBuilds` | Pending combined campaign |
| A10 | Refuse an over-capacity realistic 170,000 shipment tenant with 413 report_capacity_exceeded for every builder and no timeout in the measured campaign | `M13ConcurrentAcceptanceTests.RealisticSkewed170kShipmentTenantIsRefusedAsOverCapacityWithoutTimeouts` | Pending combined campaign |
| A11 | With eight distinct builders of a realistic 40,000 shipment tenant, exactly four complete and the other four are refused with 429 in under ten seconds | `M13ConcurrentAcceptanceTests.RealisticSkewedFortyThousandShipmentTenantAdmitsFourOfEightBuildersAndRefusesTheRestPromptly` | Pending combined campaign |

## G13-S21

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Run KPI browser checks on Chromium, Firefox and WebKit | browser specification `operational-kpis` in three engines | Pending combined campaign |
| A02 | Show exact totals, percentages, UTC labels and filtered trends | browser case "M13 Manager sees scoped operational reporting and safe drill"; browser case "M13 ratio rendering uses exact member numerators and half-up percentages" | Pending combined campaign |
| A03 | Exercise drill, navigation and authorized role variants | browser case "M13 Manager sees scoped operational reporting and safe drill"; browser case "M13 ungranted Auditor never sees report values or exported data"; browser case "M13 Administrator has grant management but not KPI viewing" | Pending combined campaign |
| A04 | Exercise unknown, partial, no-data, timeout and expired report states | browser case "M13 empty report shows insufficient denominators without false risk trends"; browser case "M13 failed report clears old values and a retry builds a fresh snapshot"; browser case "M13 expired report drill shows no stale member data and refresh resets the drill" | Pending combined campaign |
| A05 | Clear browser data after identity or organization revocation | browser case "M13 switching organization discards the previous organization's report" | Pending combined campaign |

## G13-S22

**Note:** A01, A04 and A05 also rely on whole-stage results, which are weaker than a named case.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Preserve accepted M5 shipment lifecycle and M6 assignments | stage: M10, M11 and M12 regressions; `M11M12UpgradeTests.PopulatedAcceptedThirteenMigrationDatabaseSurvivesCombinedNineteenMigrationUpgrade`; `ShipmentBoundaryTests.FullFiveRoleShipmentMatrix`; `ShipmentBoundaryTests.FailedTransitionLeavesNoPartialHistory` | Pending combined campaign |
| A02 | Preserve M10 projection and correction provenance | `M10RuntimeIdentityTests.M10HttpRoutesRunUnderTheRestrictedApiRoleWithManagerAndTenantGuards`; `M10RuntimeIdentityTests.StolenDatabaseSessionIdsCannotForgeAnM10Correction`; stage: M10, M11 and M12 regressions | Pending combined campaign |
| A03 | Preserve M11 evaluation and exception history | `M11ResidualRuntimeTests.ConcurrentDispositionsAndShipmentChangesNeverCommitPartialState`; stage: M10, M11 and M12 regressions | Pending combined campaign |
| A04 | Preserve M12 search/export and M16 audit | stage: M10, M11 and M12 regressions; stage: all M13 and M16 integration tests; `M12ResidualBoundaryTests.CsvPreservesUnicodeUsesCrlfDefangsFormulasAndMatchesSearchResults`; `M12ResidualBoundaryTests.ExportAuthorityHandlesExpiryRotationOutageAuditRejectionAndRefusesDowngrade`; `AuditIntegrityTests.BusinessChangesGenerateMinimalAppendOnlyEvidence`; `AuditHardeningTests.ProvisionedRuntimeRolesCannotModifyAuditEvidenceOrRunDdl` | Pending combined campaign |
| A05 | Preserve M15 notification separation and shared migration boundaries | `M11M12UpgradeTests.PopulatedAcceptedThirteenMigrationDatabaseSurvivesCombinedNineteenMigrationUpgrade`; `G13G15FeatureDefaultAcceptanceTests.KpiAggregationNeverReadsOrWritesNotificationTables`; stage: all M13 and M16 integration tests | Pending combined campaign |

## G13-S23

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Reject SQL injection, grouping and unauthorized direct SQL reads | `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports`; `G13G15RestrictedSqlAcceptanceTests.RestrictedRolesCannotModifyMaterializedReportingMembership`; mutant `report-select-unrestricted`; mutant `member-select-unrestricted` | Pending combined campaign |
| A02 | Deny foreign report aggregation and Auditor/Administrator bypass | `M13OperationalKpiRuntimeTests.SignedAdminAndUngrantedAuditorScopesCannotReadKpiData`; `M13AdmissionControlAcceptanceTests.DirectPrivilegedReaderCallsReturnOnlyTheSelectedTenantsRows`; mutant `administrator-sql-grant-bypass`; mutant `auditor-sql-grant-bypass` | Pending combined campaign |
| A03 | Retain no-store, applicable CSP, CSRF and same-origin protections | `M13SecurityEnvelopeAcceptanceTests.AuthenticatedKpiResponsesAreNoStoreAndStateChangesNeedCsrfAndSameOrigin`; `OperationalKpiContractTests.AllAnalyticsReadsRequireAuthenticatedSession`; browser case "M13 Manager sees scoped operational reporting and safe drill"; browser case "M13 hosted CSP profile blocks inline execution in all browser engines"; stage: content security policy check | Pending combined campaign |
| A04 | Do not leak tokens or private IDs through logs | `M13SecurityEnvelopeAcceptanceTests.KpiRequestsNeverPutTokensOrMemberIdentifiersInLogs` | Pending combined campaign |
| A05 | Keep response sizes and API request rates bounded | `G13RateLimitAcceptanceTests.ReportingBuildLimiterRejectsSeventhRequestWithoutChangingTheCommittedSnapshot`; `M13OperationalKpiRuntimeTests.FrozenKpiMembersPageExactlyOnceAcrossOneHundredRows`; `M13OperationalKpiRuntimeTests.ForgedTokensUnsafeQueriesAndDirectSqlCannotDiscloseReports` | Pending combined campaign |
| A06 | Prevent unsigned SQL logins from enumerating tenant report quota | `M13TenantCapacityAcceptanceTests.FourLiveSnapshotsAreAdmittedFifthDeniedAndExpiredPruningRestoresCapacity` | Pending combined campaign |
| A07 | Require signed reporting authority for the scoped evaluation and exception readers and both quota functions | `M13TenantCapacityAcceptanceTests.ScopedReadersAndQuotaFunctionsRequireSignedReportingAuthority`; `M13TenantCapacityAcceptanceTests.TenantLiveReportCountRequiresAuthorityAndExcludesOtherTenantsAndExpiredRows`; mutant `live-report-count-authority-removed`; mutant `live-report-count-tenant-filter-removed`; mutant `live-report-count-expiry-filter-removed` | Pending combined campaign |
| A08 | Return only the selected tenant's rows from the privileged evaluation and exception readers that bypass row security | `M13AdmissionControlAcceptanceTests.DirectPrivilegedReaderCallsReturnOnlyTheSelectedTenantsRows`; mutant `scoped-evaluations-organization-filter-removed`; mutant `scoped-exceptions-organization-filter-removed` | Pending combined campaign |

## G13-S24

**Note:** Two mutants are killed by a database constraint rather than by the predicate itself, as review round 3 recorded (F5). A06 depends on advisory data on the day of the campaign.

| Assertion | Requirement | Witness | Result |
| --- | --- | --- | --- |
| A01 | Kill tenant-predicate and unauthorized Auditor-grant mutants | mutant `member-sql-shipment-tenant-predicate-removed`; mutant `scoped-evaluations-organization-filter-removed`; mutant `scoped-exceptions-organization-filter-removed`; mutant `auditor-grant-version-revocation-bypassed`; mutant `auditor-sql-grant-bypass`; mutant `member-sql-tenant-filter-silently-excludes-draft` | Pending combined campaign |
| A02 | Kill unknown-to-zero and strict grace-boundary mutants | mutant `unknown-evaluation-suppressed`; mutant `k06-exact-sixty-minute-boundary`; mutant `k06-remove-tolerance` | Pending combined campaign |
| A03 | Kill duplicate-history and correction-generation mutants | mutant `k03-first-event-deduplication-removed`; mutant `k05-reads-last-arrival-instead-of-first`; mutant `k03-counts-arrival-events-as-completions`; mutant `correction-generation-stale-accepted` | Pending combined campaign |
| A04 | Kill mismatched member filter and report rollback mutants | mutant `origin-member-filter-ignored`; mutant `voyage-assignment-end-ignored`; mutant `tenant-quota-rejection-rollback-bypassed` | Pending combined campaign |
| A05 | Kill revocation-bypass and forged-cursor mutants | mutant `auditor-grant-version-revocation-bypassed`; mutant `malformed-kpi-member-cursor-admitted`; mutant `scoped-evaluations-authority-removed`; mutant `scoped-exceptions-authority-removed`; mutant `administrator-sql-grant-bypass` | Pending combined campaign |
| A06 | Scan dependencies, images and secrets without unresolved severe findings | stage: dependency, image and secret scans | Pending combined campaign |
