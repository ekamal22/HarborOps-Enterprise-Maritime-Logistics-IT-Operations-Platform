import { useI18n } from "../i18n/useI18n";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { accessLost, getJson, organizationError, OrganizationRequestError } from "../auth/organizationClient";
import { archiveMaritime, createMaritime, listMaritime, updateMaritime,
  type MaritimeKind, type MaritimeRow } from "./maritimeClient";
import type { ReferenceRow } from "../references/referenceClient";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

type Form = {
  referenceCode: string; vesselId: string; originPortId: string; destinationPortId: string;
  plannedDepartureAtUtc: string; plannedArrivalAtUtc: string;
  actualDepartureAtUtc: string; actualArrivalAtUtc: string; voyageStatus: string;
  identifierKind: "ISO6346" | "Synthetic"; containerIdentifier: string;
  equipmentType: string; displayName: string;
};
const empty: Form = {
  referenceCode: "", vesselId: "", originPortId: "", destinationPortId: "",
  plannedDepartureAtUtc: "", plannedArrivalAtUtc: "", actualDepartureAtUtc: "",
  actualArrivalAtUtc: "", voyageStatus: "Planned", identifierKind: "Synthetic",
  containerIdentifier: "", equipmentType: "Dry20", displayName: ""
};
const formats = ["Dry20", "Dry40", "HighCube40", "Reefer20", "Reefer40", "Other"] as const;
const progress = ["Planned", "Underway", "Arrived", "Cancelled"] as const;
const valueOf = (row: MaritimeRow): Form => ({
  ...empty, referenceCode: row.referenceCode, vesselId: row.vesselId ?? "",
  originPortId: row.originPortId ?? "", destinationPortId: row.destinationPortId ?? "",
  plannedDepartureAtUtc: row.plannedDepartureAtUtc ?? "",
  plannedArrivalAtUtc: row.plannedArrivalAtUtc ?? "",
  actualDepartureAtUtc: row.actualDepartureAtUtc ?? "",
  actualArrivalAtUtc: row.actualArrivalAtUtc ?? "",
  voyageStatus: row.voyageStatus ?? "Planned",
  identifierKind: row.identifierKind ?? "Synthetic",
  containerIdentifier: row.containerIdentifier ?? "",
  equipmentType: row.equipmentType ?? "Dry20",
  displayName: row.displayName ?? ""
});
function payload(kind: MaritimeKind, form: Form, isNew: boolean, prior?: MaritimeRow): Record<string, unknown> {
  if (kind === "containers")
    return isNew ? {
      referenceCode: form.referenceCode.trim(), identifierKind: form.identifierKind,
      containerIdentifier: form.containerIdentifier.trim(),
      equipmentType: form.equipmentType, displayName: form.displayName.trim() || null
} : (form.displayName.trim() || null) === (prior?.displayName ?? null)
      ? {} : { displayName: form.displayName.trim() || null };
  if (isNew) return {
    referenceCode: form.referenceCode.trim(), vesselId: form.vesselId,
    originPortId: form.originPortId, destinationPortId: form.destinationPortId,
    plannedDepartureAtUtc: form.plannedDepartureAtUtc.trim() || null,
    plannedArrivalAtUtc: form.plannedArrivalAtUtc.trim() || null
  };
  const changes: Record<string, unknown> = {};
  for (const k of ["plannedDepartureAtUtc", "plannedArrivalAtUtc",
    "actualDepartureAtUtc", "actualArrivalAtUtc", "voyageStatus"] as const) {
    const before = prior?.[k] ?? (k === "voyageStatus" ? "Planned" : "");
    if (form[k] !== before) changes[k] = k === "voyageStatus" ? form[k] : form[k].trim() || null;
  }
  return changes;
}
async function loadActiveReferences(organizationId: string, kind: "ports" | "vessels"): Promise<ReferenceRow[]> {
  const records: ReferenceRow[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  do {
    const params = new URLSearchParams({ status: "Active", limit: "100" });
    if (after) params.set("after", after);
    const path = "/api/v1/organizations/" + encodeURIComponent(organizationId) +
      "/" + kind + "?" + params;
    const page = await getJson<{ ports?: ReferenceRow[]; vessels?: ReferenceRow[];
      nextAfter: string | null }>(path);
    const rows = page[kind] ?? [];
    for (const row of rows) {
      if (!seen.has(row.id)) { seen.add(row.id); records.push(row); }
    }
    if (page.nextAfter && (page.nextAfter === after || rows.length === 0 ||
      records.length > 10000)) throw new Error("Reference pagination did not complete safely");
    after = page.nextAfter;
  } while (after);
  return records;
}
export default function MaritimeWorkspace({ organizationId, canManage, onAccessInvalidated }: {
  organizationId: string; canManage: boolean; onAccessInvalidated: (message: string) => void;
}) {
  const { t, date } = useI18n();
  const [kind, setKind] = useState<MaritimeKind>("voyages");
  const [status, setStatus] = useState<"Active" | "Archived" | "All">("Active");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<MaritimeRow[]>([]);
  const [nextAfter, setNextAfter] = useState<string | null>(null);
  const [selected, setSelected] = useState<MaritimeRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<Form>(empty);
  const [ports, setPorts] = useState<ReferenceRow[]>([]);
  const [vessels, setVessels] = useState<ReferenceRow[]>([]);
  const [parentLoading, setParentLoading] = useState(false);
  const [parentError, setParentError] = useState("");
  const [referenceRefresh, setReferenceRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [paging, setPaging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const draftOpen = useRef(false);
  draftOpen.current = creating || selected !== null;
  const generation = useRef(0);
  const pageToken = useRef(0);
  const referenceGeneration = useRef(0);
  const mutationToken = useRef(0);
  const invalidate = useCallback((cause: unknown) => {
    if (accessLost(cause)) onAccessInvalidated(organizationError(cause));
  }, [onAccessInvalidated]);
  useEffect(() => () => { mutationToken.current++; }, [organizationId]);

  const reload = useCallback(async () => {
    const serial = ++generation.current;
    ++pageToken.current;
    setPaging(false); setLoading(true); setError(""); setFormError(""); setListFailed(false);
    setItems([]); setNextAfter(null); setSelected(null); setCreating(false);
    try {
      // The list must not wait for editable parent catalogs, especially for Analysts.
      const page = await listMaritime(organizationId, kind, q, status);
      if (serial !== generation.current) return;
      setItems(page[kind] ?? []); setNextAfter(page.nextAfter);
    } catch (cause) {
      if (serial !== generation.current) return;
      setItems([]); setNextAfter(null); setListFailed(true);
      setError(organizationError(cause)); invalidate(cause);
    } finally { if (serial === generation.current) setLoading(false); }
  }, [organizationId, kind, q, status, invalidate]);
  useEffect(() => {
    const serial = ++referenceGeneration.current;
    setPorts([]); setVessels([]); setParentError("");
    if (kind !== "voyages" || !canManage) {
      setParentLoading(false);
      return () => { referenceGeneration.current++; };
    }
    setParentLoading(true);
    void (async () => {
      try {
        const [ports, vessels] = await Promise.all([
          loadActiveReferences(organizationId, "ports"),
          loadActiveReferences(organizationId, "vessels")
        ]);
        if (serial !== referenceGeneration.current) return;
        setPorts(ports); setVessels(vessels);
      } catch (cause) {
        if (serial !== referenceGeneration.current) return;
        setPorts([]); setVessels([]);
        setParentError(organizationError(cause));
        invalidate(cause);
      } finally {
        if (serial === referenceGeneration.current) setParentLoading(false);
      }
    })();
    return () => { referenceGeneration.current++; };
  }, [organizationId, kind, canManage, referenceRefresh, invalidate]);

  useEffect(() => {
    void reload();
    // Coming back to the tab must not discard a form that is being filled in.
    const visible = () => { if (document.visibilityState === "visible" && !draftOpen.current) void reload(); };
    document.addEventListener("visibilitychange", visible);
    return () => { generation.current++; pageToken.current++; document.removeEventListener("visibilitychange", visible); };
  }, [reload]);

  async function more() {
    if (!nextAfter || busy || paging || loading) return;
    const serial = generation.current, token = ++pageToken.current;
    setPaging(true);
    try {
      const page = await listMaritime(organizationId, kind, q, status, nextAfter);
      if (serial !== generation.current || token !== pageToken.current) return;
      setItems(old => [...old, ...(page[kind] ?? [])]);
      setNextAfter(page.nextAfter);
    } catch (cause) {
      if (serial !== generation.current || token !== pageToken.current) return;
      if (accessLost(cause)) { setItems([]); setNextAfter(null); setSelected(null); }
      setError(organizationError(cause)); invalidate(cause);
    } finally { if (token === pageToken.current) setPaging(false); }
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canManage || busy) return;
    const serial = generation.current, token = mutationToken.current;
    setBusy(true); setError(""); setFormError("");
    try {
      if (creating) await createMaritime(organizationId, kind, payload(kind, form, true));
      else if (selected) {
        const data = payload(kind, form, false, selected);
        if (!Object.keys(data).length) return;
        await updateMaritime(organizationId, kind, selected.id,
          { ...data, expectedVersion: selected.version });
      } else return;
      if (serial === generation.current) await reload();
    } catch (cause) {
      if (serial !== generation.current) return;
      if (accessLost(cause)) {
        setItems([]); setSelected(null); setCreating(false); setError(organizationError(cause));
      } else setFormError(creating && cause instanceof OrganizationRequestError && cause.status === 409
        ? "The record was not created. The reference code may already be in use, or a selected record changed."
        : organizationError(cause));
      invalidate(cause);
    } finally { if (token === mutationToken.current) setBusy(false); }
  }
  async function changeStatus(row: MaritimeRow) {
    if (!canManage || busy) return;
    if (row.recordStatus === "Active" && !window.confirm(t("Archive this record?"))) return;
    const serial = generation.current, token = mutationToken.current;
    setBusy(true); setError("");
    try {
      if (row.recordStatus === "Active") await archiveMaritime(organizationId, kind, row.id, row.version);
      else await updateMaritime(organizationId, kind, row.id,
        { recordStatus: "Active", expectedVersion: row.version });
      if (serial === generation.current) await reload();
    } catch (cause) {
      if (serial !== generation.current) return;
      if (accessLost(cause)) { setItems([]); setSelected(null); }
      setError(organizationError(cause)); invalidate(cause);
    } finally { if (token === mutationToken.current) setBusy(false); }
  }
  const input = (name: keyof Form, label: string, disabled = false) => (
    <label className={ui.label} key={name}>{t(label)}
      <input aria-label={t(label)} value={form[name]} disabled={disabled || !canManage}
        onChange={e => setForm(old => ({ ...old, [name]: e.target.value }))}
        className={ui.input} />
    </label>
  );
  return <section className={ui.module}>
    <div className={ui.bar}>
      <h4 className={ui.h4}>{t("Voyages and containers")}</h4>
      <button type="button" disabled={busy || loading || paging} onClick={() => {
        setReferenceRefresh(value => value + 1); void reload();
      }}
        className={ui.secondary}>{t("Refresh maritime records")}</button>
    </div>
    <div className={ui.actions + " mt-3"}>
      {(["voyages", "containers"] as const).map(value =>
        <button key={value} type="button" onClick={() => {
          // Choosing the active tab changes no state, so no new load would replace the
          // pending one this handler would otherwise abandon by advancing the generation.
          if (value === kind) return;
          generation.current++; mutationToken.current++; setBusy(false); setKind(value);
          setQ(""); setStatus("Active"); setItems([]); setSelected(null); setCreating(false);
        }} aria-pressed={kind === value} className={ui.tab + " " + (kind === value ? ui.tabOn : ui.tabOff)}>
          {t(value === "voyages" ? "Voyages" : "Containers")}
        </button>)}
    </div>
    <div className={ui.filters}>
      <label className={ui.filter}>{t(kind === "voyages" ? "Search voyages" : "Search containers")}
        <input value={q} maxLength={80} disabled={busy || paging}
          onChange={e => setQ(e.target.value)} className={ui.input} />
      </label>
      <label className={ui.filter}>{t("Record status")}<select value={status} disabled={busy || paging} onChange={e => setStatus(e.target.value as typeof status)}
          className={ui.input}>
          {["Active", "Archived", "All"].map(v => <option key={v} value={v}>{t(v)}</option>)}
        </select>
      </label>
      {canManage && <button type="button" disabled={busy || paging || loading ||
        (kind === "voyages" && (parentLoading || Boolean(parentError)))}
        onClick={() => { setCreating(true); setSelected(null); setForm(empty); setError(""); setFormError(""); }}
        className={ui.primary}>{t(kind === "voyages" ? "Add voyage" : "Add container")}
      </button>}
    </div>
    {loading && <p className={ui.loading}>{t(kind === "voyages" ? "Loading voyages..." : "Loading containers...")}</p>}
    {kind === "voyages" && canManage && parentLoading &&
      <p className={ui.loading}>{t("Loading voyage references...")}</p>}
    {kind === "voyages" && canManage && parentError &&
      <p role="alert" className={ui.error}>{t("Voyage reference selection is unavailable:")} {t(parentError)}
        <button type="button" className={ui.secondary + " ml-2"}
          onClick={() => setReferenceRefresh(value => value + 1)}>{t("Retry")}</button>
      </p>}
    {error && <ErrorNotice message={error} busy={loading}
      onRetry={listFailed ? () => void reload() : undefined} />}
    {!loading && !listFailed && !items.length && <p className={ui.empty}>{t(kind === "voyages" ? "No matching voyages." : "No matching containers.")}</p>}
    <ul className="mt-4 space-y-2">
      {items.map(row => <li key={row.id} className={ui.row + " flex flex-wrap items-center justify-between gap-3"}>
        <div className="min-w-0">
          <div className="font-medium">{row.referenceCode}</div>
          <div className="text-xs text-slate-400">
            {kind === "voyages"
              ? t(row.voyageStatus ?? "Unknown") + " · " + (row.plannedDepartureAtUtc ? date(row.plannedDepartureAtUtc) + " UTC" : t("Unknown departure")) +
                " / " + (row.plannedArrivalAtUtc ? date(row.plannedArrivalAtUtc) + " UTC" : t("Unknown arrival"))
              : (row.containerIdentifier ?? "") + " · " + (row.equipmentType ?? "") +
                (row.identifierKind === "Synthetic" ? " · " + t("Synthetic") : " · " + t("Format validated"))}
            {" · " + t(row.recordStatus)}
          </div>
        </div>
        <div className={ui.actions}>
          <button type="button" onClick={() => { setSelected(row); setCreating(false); setForm(valueOf(row)); setError(""); setFormError(""); }}
            className={ui.secondary}>
            {t(canManage ? "View or edit" : "Details")}
          </button>
          {canManage && <button type="button" disabled={busy || paging}
            onClick={() => void changeStatus(row)}
            className={ui.secondary}>
            {t(row.recordStatus === "Active" ? "Archive" : "Restore")}
          </button>}
        </div>
      </li>)}
    </ul>
    {nextAfter && <button type="button" disabled={busy || paging || loading}
      onClick={() => void more()} className={ui.secondary + " mt-3"}>{t("Load more maritime records")}</button>}
    {(selected || creating) && <form onSubmit={e => void save(e)} className={ui.detail + " grid gap-3 sm:grid-cols-2"}>
      <h5 className={ui.h5 + " col-span-full"}>{t(creating ? "Add record" : "Record details")}</h5>
      {input("referenceCode", "Reference code", !creating)}
      {kind === "voyages" ? <>
        {(["vesselId", "originPortId", "destinationPortId"] as const).map((field) => {
          const source = field === "vesselId" ? vessels : ports;
          return <label key={field} className={ui.label}>{t(field === "vesselId" ? "Vessel" : field === "originPortId" ? "Origin port" : "Destination port")}
            <select aria-label={t(field === "vesselId" ? "Vessel" : field === "originPortId" ? "Origin port" : "Destination port")} value={form[field]} disabled={!canManage || !creating}
              onChange={e => setForm(old => ({ ...old, [field]: e.target.value }))}
              className={ui.input}>
              <option value="">{t("Select reference")}</option>
              {source.map(ref => <option key={ref.id} value={ref.id}>{ref.referenceCode}: {ref.name}</option>)}
            </select>
          </label>;
        })}
        {input("plannedDepartureAtUtc", "Planned departure UTC (ISO 8601)", !creating && form.voyageStatus !== "Planned")}
        {input("plannedArrivalAtUtc", "Planned arrival UTC (ISO 8601)", !creating && form.voyageStatus !== "Planned")}
        {!creating && <>
          <label className={ui.label}>{t("Voyage progress")}<select aria-label={t("Voyage progress")} value={form.voyageStatus} disabled={!canManage}
              onChange={e => setForm(old => ({ ...old, voyageStatus: e.target.value }))}
              className={ui.input}>
              {progress.map(v => <option key={v} value={v}>{t(v)}</option>)}
            </select>
          </label>
          {input("actualDepartureAtUtc", "Actual departure UTC (ISO 8601)", Boolean(selected?.actualDepartureAtUtc))}
          {input("actualArrivalAtUtc", "Actual arrival UTC (ISO 8601)", Boolean(selected?.actualArrivalAtUtc))}
        </>}
      </> : <>
        <label className={ui.label}>{t("Identifier kind")}<select aria-label={t("Identifier kind")} value={form.identifierKind} disabled={!creating || !canManage}
            onChange={e => setForm(old => ({ ...old, identifierKind: e.target.value as Form["identifierKind"] }))}
            className={ui.input}>
            <option value="ISO6346">{t("ISO 6346 format")}</option><option value="Synthetic">{t("Synthetic")}</option>
          </select>
        </label>
        {input("containerIdentifier", "Container identifier", !creating)}
        <label className={ui.label}>{t("Equipment type")}<select value={form.equipmentType} aria-label={t("Equipment type")} disabled={!creating || !canManage}
            onChange={e => setForm(old => ({ ...old, equipmentType: e.target.value }))}
            className={ui.input}>
            {formats.map(v => <option key={v} value={v}>{t(v)}</option>)}
          </select>
        </label>
        {input("displayName", "Display name")}
        {form.identifierKind === "Synthetic" && <p className="text-xs text-amber-200">{t("Synthetic container reference. No registration is implied.")}</p>}
      </>}
      <div className={ui.actions + " col-span-full"}>
        {canManage && (creating || selected?.recordStatus === "Active") &&
          <button type="submit" disabled={busy || loading} className={ui.primary}>
            {t(creating ? "Create record" : "Save changes")}
          </button>}
        <button type="button" onClick={() => { setSelected(null); setCreating(false); setFormError(""); }}
          className={ui.secondary}>{t("Close")}</button>
      </div>
      {formError && <p role="alert" className={ui.error + " col-span-full"}>{t(formError)}</p>}
    </form>}
  </section>;
}
