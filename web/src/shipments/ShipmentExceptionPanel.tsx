import { useI18n } from "../i18n/useI18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { accessLost, getJson, mutate, organizationError, OrganizationRequestError } from "../auth/organizationClient";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

type ExceptionRow = {
  id: string; organizationId: string; shipmentId: string; ruleCode: string;
  occurrence: number; condition: "Active" | "Inactive" | "Unknown" | "Stale";
  state: "Open" | "Acknowledged" | "Resolved"; severity: string; confidence: string;
  reasonCode: string; sourceFingerprint: string;
  referenceAtUtc: string | null; thresholdAtUtc: string | null;
  firstDetectedAtUtc: string; lastEvaluatedAtUtc: string;
  resolvedAtUtc: string | null; version: number;
  evidence: { rulePolicyVersion: string; trackingInputDigest: string | null;
    trackingInputRevision: number; correctionGeneration: number };
};
type ExceptionPage = { items: ExceptionRow[]; nextCursor: string | null };
type ExceptionHistory = {
  id: string; action: string; oldState: string | null; newState: string;
  actorKind: string; occurredAtUtc: string; reason: string | null;
};
type ExceptionDetail = {
  exception: ExceptionRow; history: ExceptionHistory[];
  historyTruncated: boolean; nextHistoryCursor: string | null;
};
type HistoryPage = { items: ExceptionHistory[]; nextCursor: string | null };

const descriptions: Record<string, string> = {
  EquipmentConflict: "Conflicting recorded equipment observations",
  ArrivalScheduleOverdue: "Planned arrival is overdue; physical arrival is unconfirmed",
  RecordedArrivalLate: "Arrival was recorded in the manual workflow after the grace period",
  DepartureSlippageRisk: "Recorded workflow departure suggests a schedule risk"
};

export default function ShipmentExceptionPanel({ organizationId, shipmentId, isManager,
  focusExceptionId, focusRequest, onAccessInvalidated }: {
  organizationId: string; shipmentId: string; isManager: boolean;
  focusExceptionId?: string; focusRequest?: number;
  onAccessInvalidated: (message: string) => void;
}) {
  const { t, date, number } = useI18n();
  const root = "/api/v1/organizations/" + encodeURIComponent(organizationId);
  const shipmentRoot = root + "/shipments/" + encodeURIComponent(shipmentId);
  const [rows, setRows] = useState<ExceptionRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [detail, setDetail] = useState<ExceptionDetail | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paging, setPaging] = useState(false);
  const [historyPaging, setHistoryPaging] = useState(false);
  const [error, setError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState("");
  const serial = useRef(0);
  const detailSerial = useRef(0);

  const invalidate = useCallback((cause: unknown) => {
    if (accessLost(cause)) onAccessInvalidated(organizationError(cause));
  }, [onAccessInvalidated]);

  const refresh = useCallback(async () => {
    const run = ++serial.current;
    detailSerial.current++;
    setLoading(true); setError(""); setListFailed(false); setDetail(null); setCursor(null);
    setHistoryPaging(false);
    try {
      const page = await getJson<ExceptionPage>(shipmentRoot + "/exceptions?limit=25");
      if (run !== serial.current) return;
      setRows(page.items); setCursor(page.nextCursor);
    } catch (cause) {
      if (run !== serial.current) return;
      setRows([]); setListFailed(true); setError(organizationError(cause)); invalidate(cause);
    } finally {
      if (run === serial.current) setLoading(false);
    }
  }, [shipmentRoot, invalidate]);

  useEffect(() => {
    void refresh();
    return () => { serial.current++; detailSerial.current++; };
  }, [refresh]);

  const more = async () => {
    if (!cursor || paging || loading) return;
    const run = serial.current;
    setPaging(true); setError("");
    try {
      const page = await getJson<ExceptionPage>(shipmentRoot +
        "/exceptions?limit=25&cursor=" + encodeURIComponent(cursor));
      if (run !== serial.current) return;
      setRows(current => [...current,
        ...page.items.filter(x => !current.some(y => y.id === x.id))]);
      setCursor(page.nextCursor);
    } catch (cause) {
      if (run !== serial.current) return;
      setError(organizationError(cause)); invalidate(cause);
    } finally { if (run === serial.current) setPaging(false); }
  };

  const evaluate = async () => {
    if (!isManager || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await mutate<{ rulesEvaluated: number }>("POST", shipmentRoot + "/exceptions/evaluate");
      setMessage("Evaluation completed against the current accepted records.");
      await refresh();
    } catch (cause) {
      setError(organizationError(cause)); invalidate(cause);
    } finally { setBusy(false); }
  };

  // The panel opens below the list, so the keyboard focus follows it.
  useEffect(() => { if (detail) detailHeading.current?.focus(); }, [detail?.exception.id]);

  const showDetail = async (id: string) => {
    setError(""); setDetail(null); setHistoryPaging(false);
    const run = serial.current;
    const detailRun = ++detailSerial.current;
    try {
      const result = await getJson<ExceptionDetail>(root + "/exceptions/" +
        encodeURIComponent(id));
      if (run === serial.current && detailRun === detailSerial.current)
        setDetail(result);
    } catch (cause) {
      if (run === serial.current && detailRun === detailSerial.current) {
        setError(organizationError(cause));
        invalidate(cause);
      }
    }
  };

  useEffect(() => {
    if (focusExceptionId) void showDetail(focusExceptionId);
  }, [focusExceptionId, focusRequest]);

  const moreHistory = async () => {
    if (!detail?.nextHistoryCursor || historyPaging || loading) return;
    const run = serial.current;
    const detailRun = detailSerial.current;
    const exceptionId = detail.exception.id;
    setHistoryPaging(true); setError("");
    try {
      const page = await getJson<HistoryPage>(root + "/exceptions/" +
        encodeURIComponent(exceptionId) + "/history?limit=100&cursor=" +
        encodeURIComponent(detail.nextHistoryCursor));
      if (run !== serial.current || detailRun !== detailSerial.current) return;
      setDetail(previous => {
        if (!previous || previous.exception.id !== exceptionId) return previous;
        const ids = new Set(previous.history.map(x => x.id));
        return {
          ...previous,
          history: [...previous.history, ...page.items.filter(x => !ids.has(x.id))],
          nextHistoryCursor: page.nextCursor,
          historyTruncated: page.nextCursor !== null
        };
      });
    } catch (cause) {
      if (run === serial.current && detailRun === detailSerial.current) {
        setError(organizationError(cause)); invalidate(cause);
      }
    } finally {
      if (run === serial.current && detailRun === detailSerial.current)
        setHistoryPaging(false);
    }
  };

  const act = async (item: ExceptionRow, action: "Acknowledge" | "Resolve") => {
    const reason = reasons[item.id] ?? "";
    if (!isManager || busy || reason.trim().length < 8 || reason.trim().length > 240) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await mutate<{ result: string; version: number }>(
        "PATCH", root + "/exceptions/" + encodeURIComponent(item.id),
        { action, expectedVersion: item.version, reason: reason.trim() },
        { "Idempotency-Key": crypto.randomUUID() });
      setReasons(old => {
        const next = { ...old };
        delete next[item.id];
        return next;
      });
      setMessage("Exception disposition saved.");
      await refresh();
    } catch (cause) {
      setError(cause instanceof OrganizationRequestError && cause.status === 409
        ? "The exception changed. Refresh and inspect the latest version before retrying."
        : organizationError(cause));
      invalidate(cause);
    } finally { setBusy(false); }
  };

  return <section className={ui.panel}
    aria-label={t("Shipment exceptions")}>
    <div className={ui.bar}>
      <h6 className={ui.h6}>{t("Shipment exceptions")}</h6>
      <div className={ui.actions}>
        <button type="button" disabled={loading || busy || paging} onClick={() => void refresh()}
          className={ui.secondary}>{t("Refresh exceptions")}</button>
        {isManager && <button type="button" disabled={loading || busy}
          onClick={() => void evaluate()}
          className={ui.secondary}>{t("Reevaluate rules")}</button>}
      </div>
    </div>
    <p className={ui.hint}>
      {t("These rule outcomes use manual workflow records and accepted equipment observations. Schedule overdue does not establish a physical delay, and no ETA is calculated. Results reflect the last evaluation and may be stale until reevaluated. Exception status is live and can change while you move between pages.")}
    </p>
    {loading && <p role="status" className={ui.loading}>{t("Loading exceptions...")}</p>}
    {message && <p role="status" className={ui.success}>{t(message)}</p>}
    {error && <ErrorNotice message={error} busy={loading}
      onRetry={listFailed ? () => void refresh() : undefined} />}
    {!loading && !listFailed && rows.length === 0 && <p className={ui.empty}>{t("No recorded exception occurrences. This does not prove that no risk exists.")}</p>}
    <ul className="mt-3 space-y-2">{rows.map(item =>
      <li key={item.id} className={ui.row}>
        <strong>{t(descriptions[item.ruleCode] ?? item.ruleCode)}</strong>
        <span className="ml-2">{t(item.condition)} / {t(item.state === "Acknowledged" ? "Exception acknowledged" : item.state)}</span>
        <p className="mt-1 text-slate-400">{t("Severity:")} {t(item.severity)} | {t("Evidence:")} {t(item.confidence)}</p>
        <p className="text-slate-400">{t("Reason:")} {t(item.reasonCode)}</p>
        {item.ruleCode === "RecordedArrivalLate" && item.state === "Resolved" &&
          item.condition === "Active" && <p className="mt-1 text-slate-400">{t("Historical recorded lateness remains in the evidence after Manager review. Resolution closes this occurrence, not the underlying workflow record.")}</p>}
        <p className="text-slate-400">{t("Evaluated:")} {date(item.lastEvaluatedAtUtc)} UTC</p>
        {item.thresholdAtUtc && <p className="text-slate-400">{t("Rule threshold:")} {date(item.thresholdAtUtc)} UTC
        </p>}
        <div className={ui.actions + " mt-2"}>
          <button type="button" onClick={() => void showDetail(item.id)}
            className={ui.secondary}>{t("View history")}</button>
          {isManager && item.state !== "Resolved" && <>
            <label className="sr-only" htmlFor={"reason-" + item.id}>{t("Disposition reason")}</label>
            <input id={"reason-" + item.id} value={reasons[item.id] ?? ""} maxLength={240}
              onChange={e => setReasons(old => ({ ...old, [item.id]: e.target.value }))}
              placeholder={t("Disposition reason (8 to 240 characters)")}
              className={ui.input + " sm:mt-0 sm:w-auto sm:min-w-60 sm:flex-1"} />
            {item.state === "Open" && item.condition === "Active" &&
              <button type="button" disabled={busy || (reasons[item.id] ?? "").trim().length < 8}
                onClick={() => void act(item, "Acknowledge")}
                className={ui.secondary}>{t("Acknowledge")}</button>}
            {item.state === "Acknowledged" && (item.condition === "Inactive" ||
              (item.ruleCode === "RecordedArrivalLate" && item.condition === "Active")) &&
              <button type="button" disabled={busy || (reasons[item.id] ?? "").trim().length < 8}
                onClick={() => void act(item, "Resolve")}
                className={ui.secondary}>{t("Resolve")}</button>}
          </>}
        </div>
      </li>)}</ul>
    {cursor && <button type="button" disabled={paging || busy || loading}
      onClick={() => void more()} className={ui.secondary + " mt-3"}>
      {t(paging ? "Loading..." : "Load more exceptions")}
    </button>}
    {detail && <div className={ui.detail + " text-xs"}>
      <div className={ui.bar}>
        <h6 ref={detailHeading} tabIndex={-1} className={ui.h6}>{t("Exception #")} {number(detail.exception.occurrence)} {t("history")}</h6>
        <button type="button" onClick={() => {
          detailSerial.current++;
          setDetail(null);
          setHistoryPaging(false);
        }} className={ui.secondary}>{t("Close")}</button>
      </div>
      {detail.nextHistoryCursor && <p role="status" className="mt-2 text-amber-300">{t("Showing")} {number(detail.history.length)} {t("history entries. Additional retained records are available.")}
      </p>}
      <p className="mt-2 text-slate-400">{t("Rule policy:")} {detail.exception.evidence.rulePolicyVersion}; {t("input revision:")} {String(detail.exception.evidence.trackingInputRevision)}; {t("correction generation:")} {String(detail.exception.evidence.correctionGeneration)}
      </p>
      {detail.exception.evidence.trackingInputDigest && <p className="mt-1 break-all text-slate-400">{t("M10 projection input digest:")}{detail.exception.evidence.trackingInputDigest}
      </p>}
      <ol className="mt-2 space-y-1">{detail.history.map(entry =>
        <li key={entry.id}>{date(entry.occurredAtUtc)} UTC: {t(entry.action)}
          {entry.reason ? " | " + entry.reason : ""}
        </li>)}</ol>
      {detail.nextHistoryCursor && <button type="button" disabled={historyPaging || loading}
        onClick={() => void moreHistory()}
        className={ui.secondary + " mt-3"}>
        {t(historyPaging ? "Loading history..." : "Load more history")}
      </button>}
    </div>}
  </section>;
}
