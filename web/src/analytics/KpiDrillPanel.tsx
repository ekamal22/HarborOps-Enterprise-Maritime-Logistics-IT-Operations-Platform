import { useI18n } from "../i18n/useI18n";
import { useEffect, useRef, useState } from "react";
import { organizationError, OrganizationRequestError, getJson } from "../auth/organizationClient";
import { shipmentDetail, type ShipmentRow } from "../shipments/shipmentClient";
import { members, type DrillSelection, type KpiMember, type KpiReport } from "./analyticsClient";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

type Props = {
  organizationId: string; report: KpiReport; selection: DrillSelection; isAuditor: boolean;
  onAccessInvalidated: (message: string) => void; onClose: () => void;
};

export default function KpiDrillPanel({
  organizationId, report, selection, isAuditor, onAccessInvalidated, onClose
}: Props) {
  const { t, date } = useI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const [attempt, setAttempt] = useState(0);
  // The panel opens below the report, so the keyboard focus moves to it.
  useEffect(() => { heading.current?.focus(); }, []);
  const [rows, setRows] = useState<KpiMember[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<ShipmentRow | null>(null);
  const [exceptionState, setExceptionState] = useState<{ ruleCode: string; condition: string; state: string } | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailBusy, setDetailBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setRows([]); setAfter(null); setError(""); setDetail(null);
    setExceptionState(null); setLoading(true);
    void members(organizationId, report, selection, null, controller.signal)
      .then(page => {
        if (!controller.signal.aborted) { setRows(page.items); setAfter(page.nextAfter); }
      }).catch(cause => {
        if (controller.signal.aborted) return;
        setError(organizationError(cause));
        if (cause instanceof OrganizationRequestError &&
          (cause.status === 401 || cause.status === 403 ||
            cause.code === "organization_selection_required"))
          onAccessInvalidated(organizationError(cause));
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [organizationId, report, selection, onAccessInvalidated, attempt]);

  async function next() {
    if (!after || pageLoading) return;
    setPageLoading(true); setError("");
    try {
      const page = await members(organizationId, report, selection, after);
      setRows(existing => [...existing, ...page.items]);
      setAfter(page.nextAfter);
    } catch (cause) {
      setError(organizationError(cause));
      if (cause instanceof OrganizationRequestError &&
        (cause.status === 401 || cause.status === 403))
        onAccessInvalidated(organizationError(cause));
    } finally { setPageLoading(false); }
  }

  async function open(row: KpiMember) {
    setDetailBusy(true); setDetailError(""); setDetail(null); setExceptionState(null);
    try {
      const latest = await shipmentDetail(organizationId, row.shipmentId);
      setDetail(latest);
      if (row.exceptionId && !isAuditor) {
        const item = await getJson<{ exception: {
          state: string; condition: string; ruleCode: string;
        } }>("/api/v1/organizations/" + encodeURIComponent(organizationId) +
          "/exceptions/" + encodeURIComponent(row.exceptionId));
        setExceptionState(item.exception);
      }
    } catch (cause) {
      setDetailError(organizationError(cause));
      if (cause instanceof OrganizationRequestError &&
        (cause.status === 401 || cause.status === 403))
        onAccessInvalidated(organizationError(cause));
    } finally { setDetailBusy(false); }
  }

  return <section aria-label={t("KPI report members")} className={ui.detail + " bg-slate-950"}>
    <div className={ui.bar}>
      <div className="min-w-0">
        <h5 ref={heading} tabIndex={-1} className={ui.h5}>{selection.metricCode === "K02" ? t("Shipments in workflow {workflow}", {workflow: t(selection.dimension)}) : selection.metricCode === "K12" ? t("Exception members for rule {rule}", {rule: t(selection.dimension)}) : t("Records counted in KPI {label}", {label: t(selection.label)})}</h5>
        <p className={ui.hint}>{t("Frozen report membership, evaluated")} {date(report.evaluatedAtUtc, {timeZone: "UTC"})} UTC</p>
      </div>
      <button type="button" onClick={onClose} className={ui.secondary}>{t("Close")}</button>
    </div>
    {loading && <p role="status" className={ui.loading}>{t("Loading report members...")}</p>}
    {error && <ErrorNotice message={error} busy={loading}
      onRetry={rows.length === 0 ? () => setAttempt(value => value + 1) : undefined} />}
    {!loading && rows.length === 0 && !error &&
      <p className={ui.empty}>{t("No members in this reporting scope.")}</p>}
    {rows.length > 0 && <div className="mt-3 overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-slate-700 text-slate-400">
          <th className="py-2">{t("Shipment")}</th><th className="py-2">{t("Type")}</th>
          <th className="py-2">{t("Action")}</th>
        </tr></thead>
        <tbody>{rows.map(row => <tr className="border-b border-slate-800" key={row.memberKey}>
          <td className="py-2 font-mono text-cyan-300">{row.referenceCode}</td>
          <td className="py-2 text-slate-400">{t(row.exceptionId ? "Exception occurrence" : "Shipment")}</td>
          <td className="py-2"><button type="button" onClick={() => void open(row)} disabled={detailBusy}
            className={ui.secondary} aria-label={t("View current detail") + " " + row.referenceCode}>{t("View current detail")}</button></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {after && <button type="button" onClick={() => void next()} disabled={pageLoading}
      className={ui.secondary + " mt-3"}>
      {t(pageLoading ? "Loading..." : "Load more")}
    </button>}
    {detailBusy && <p className="mt-3 text-sm" role="status">{t("Checking live shipment access...")}</p>}
    {detailError && <p className={ui.error} role="alert">{t(detailError)}</p>}
    {detail && <div className="mt-4 rounded border border-slate-700 p-3 text-sm">
      <p className="font-semibold">{detail.referenceCode} | {t(detail.workflowStatus)}</p>
      <p className={ui.hint}>{t("Live detail may have changed since the report snapshot.")}</p>
      <p className="mt-2">{t("Record:")} {t(detail.recordStatus)} | {t("Shipment display name")}: {detail.displayName ?? t("Not provided")}</p>
      <p className={ui.hint}>{t("Planned arrival:")} {detail.plannedArrivalAtUtc ? date(detail.plannedArrivalAtUtc) + " UTC" : t("Unknown")}</p>
      {exceptionState && <p className="mt-2 text-amber-200">{t("Exception state: {rule}, {condition}, {status}", { rule: t(exceptionState.ruleCode), condition: t(exceptionState.condition), status: t(exceptionState.state === "Acknowledged" ? "Exception acknowledged" : exceptionState.state) })}</p>}
    </div>}
  </section>;
}