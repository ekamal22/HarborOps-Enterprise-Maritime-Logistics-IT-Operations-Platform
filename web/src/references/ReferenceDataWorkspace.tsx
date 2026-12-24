import { useI18n } from "../i18n/useI18n";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { accessLost, organizationError, OrganizationRequestError } from "../auth/organizationClient";
import {
  listReferences, createReference, updateReference, archiveReference,
  type ReferenceKind, type ReferenceRow, type ReferenceStatus
} from "./referenceClient";
import { parseCoordinatePair } from "../maps/geometry.mjs";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

type FormState = {
  referenceCode: string;
  name: string;
  countryCode: string;
  unLocode: string;
  latitude: string;
  longitude: string;
  imoNumber: string;
  mmsi: string;
  flagCountryCode: string;
};
const empty: FormState = {
  referenceCode: "", name: "", countryCode: "", unLocode: "", latitude: "", longitude: "",
  imoNumber: "", mmsi: "", flagCountryCode: ""
};
function formOf(row: ReferenceRow): FormState {
  return {
    referenceCode: row.referenceCode,
    name: row.name,
    countryCode: row.countryCode ?? "",
    unLocode: row.unLocode ?? "",
    latitude: row.latitude == null ? "" : String(row.latitude),
    longitude: row.longitude == null ? "" : String(row.longitude),
    imoNumber: row.imoNumber ?? "",
    mmsi: row.mmsi ?? "",
    flagCountryCode: row.flagCountryCode ?? ""
  };
}
function payload(kind: ReferenceKind, form: FormState, isNew: boolean): Record<string, unknown> {
  return {
    ...(isNew ? { referenceCode: form.referenceCode.trim() } : {}),
    name: form.name.trim(),
    ...(kind === "ports"
      ? { countryCode: form.countryCode.trim(), unLocode: form.unLocode.trim() || null,
          ...parseCoordinatePair(form.latitude, form.longitude) }
      : { imoNumber: form.imoNumber.trim() || null, mmsi: form.mmsi.trim() || null,
          flagCountryCode: form.flagCountryCode.trim() || null })
  };
}

export default function ReferenceDataWorkspace({ organizationId, canManage, onAccessInvalidated }: {
  organizationId: string;
  canManage: boolean;
  onAccessInvalidated: (message: string) => void;
}) {
  const { t } = useI18n();
  const [kind, setKind] = useState<ReferenceKind>("ports");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ReferenceStatus | "All">("Active");
  const [items, setItems] = useState<ReferenceRow[]>([]);
  const [nextAfter, setNextAfter] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReferenceRow | null>(null);
  const [form, setForm] = useState<FormState>(empty);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paging, setPaging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [listFailed, setListFailed] = useState(false);
  const draftOpen = useRef(false);
  draftOpen.current = creating || selected !== null;
  const generation = useRef(0);
  const mutationGeneration = useRef(0);
  const pagingGeneration = useRef(0);
  const invalidateAccess = useCallback((cause: unknown) => {
    if (accessLost(cause)) onAccessInvalidated(organizationError(cause));
  }, [onAccessInvalidated]);
  useEffect(() => () => { mutationGeneration.current += 1; }, [organizationId, kind]);

  const reload = useCallback(async () => {
    const serial = ++generation.current;
    ++pagingGeneration.current;
    setPaging(false);
    setItems([]); setSelected(null); setCreating(false); setNextAfter(null);
    setLoading(true); setError(""); setFormError(""); setListFailed(false);
    try {
      const page = await listReferences(organizationId, kind, q, status);
      if (serial !== generation.current) return;
      setItems(page[kind] ?? []);
      setNextAfter(page.nextAfter);
    } catch (cause) {
      if (serial !== generation.current) return;
      setError(organizationError(cause));
      setItems([]); setListFailed(true);
      invalidateAccess(cause);
    } finally {
      if (serial === generation.current) setLoading(false);
    }
  }, [organizationId, kind, q, status, invalidateAccess]);

  useEffect(() => {
    void reload();
    const onVisibility = () => {
      // Coming back to the tab must not discard a form that is being filled in.
      if (document.visibilityState === "visible" && !draftOpen.current) void reload();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      generation.current += 1;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reload]);

  const loadMore = async () => {
    if (!nextAfter || busy || paging || loading) return;
    const serial = generation.current;
    const pageSerial = ++pagingGeneration.current;
    setPaging(true); setError("");
    try {
      const page = await listReferences(organizationId, kind, q, status, nextAfter);
      if (serial !== generation.current) return;
      setItems(rows => [...rows, ...(page[kind] ?? [])]);
      setNextAfter(page.nextAfter);
    } catch (cause) {
      if (serial === generation.current) {
        setError(organizationError(cause));
        if (accessLost(cause)) { setItems([]); setNextAfter(null); setSelected(null); }
        invalidateAccess(cause);
      }
    } finally { if (pageSerial === pagingGeneration.current) setPaging(false); }
  };

  const write = async (event: FormEvent) => {
    event.preventDefault();
    if (!canManage || busy) return;
    if (kind === "ports" && !parseCoordinatePair(form.latitude, form.longitude)) {
      setFormError("Enter latitude and longitude together in decimal degrees, or leave both empty.");
      return;
    }
    const serial = generation.current;
    const mutationSerial = mutationGeneration.current;
    setBusy(true); setError(""); setFormError("");
    try {
      if (creating) {
        await createReference(organizationId, kind, payload(kind, form, true));
      } else if (selected) {
        await updateReference(organizationId, kind, selected.id,
          { ...payload(kind, form, false), expectedVersion: selected.version });
      } else return;
      if (serial === generation.current) await reload();
    } catch (cause) {
      if (serial === generation.current) {
        if (accessLost(cause)) {
          setError(organizationError(cause));
          setSelected(null); setCreating(false); setItems([]); setNextAfter(null);
        } else setFormError(creating && cause instanceof OrganizationRequestError && cause.status === 409
          ? "The record was not created. The reference code may already be in use, or a selected record changed."
          : organizationError(cause));
        invalidateAccess(cause);
      }
    } finally { if (mutationSerial === mutationGeneration.current) setBusy(false); }
  };

  const changeStatus = async (row: ReferenceRow) => {
    if (!canManage || busy) return;
    if (row.status === "Active" && !window.confirm(t("Archive this reference?"))) return;
    const serial = generation.current;
    const mutationSerial = mutationGeneration.current;
    setBusy(true); setError("");
    try {
      if (row.status === "Active")
        await archiveReference(organizationId, kind, row.id, row.version);
      else
        await updateReference(organizationId, kind, row.id,
          { status: "Active", expectedVersion: row.version });
      if (serial === generation.current) await reload();
    } catch (cause) {
      if (serial === generation.current) {
        setError(organizationError(cause));
        if (accessLost(cause)) { setSelected(null); setItems([]); setNextAfter(null); }
        invalidateAccess(cause);
      }
    } finally { if (mutationSerial === mutationGeneration.current) setBusy(false); }
  };

  return (
    <section className={ui.module}>
      <div className={ui.bar}>
        <h4 className={ui.h4}>{t("Reference data")}</h4>
        <button className={ui.secondary}
          disabled={loading || busy} onClick={() => void reload()}>{t("Refresh references")}</button>
      </div>
      <div className={ui.actions + " mt-3"} role="group" aria-label={t("Reference type")}>
        {(["ports", "vessels"] as const).map(value =>
          <button key={value} type="button" disabled={busy || paging} onClick={() => {
            generation.current += 1; mutationGeneration.current += 1; setBusy(false);
            setKind(value); setQ(""); setStatus("Active");
            setSelected(null); setCreating(false); setItems([]);
          }} aria-pressed={kind === value} className={ui.tab + " " + (kind === value ? ui.tabOn : ui.tabOff)}>
            {t(value === "ports" ? "Ports" : "Vessels")}
          </button>)}
      </div>
      <div className={ui.filters}>
        <label className={ui.filter}>{t(kind === "ports" ? "Search ports" : "Search vessels")}
          <input value={q} maxLength={80} disabled={busy || paging} onChange={event => setQ(event.target.value)}
            className={ui.input}
            placeholder={t("Name, reference, identifier")} />
        </label>
        <label className={ui.filter}>{t("Reference status")}<select value={status} disabled={busy || paging} onChange={event => setStatus(event.target.value as ReferenceStatus | "All")}
            className={ui.input}>
            <option value="Active">{t("Active")}</option><option value="Archived">{t("Archived")}</option><option value="All">{t("All")}</option>
          </select>
        </label>
        {canManage && <button type="button" disabled={busy || paging || loading}
          onClick={() => { setCreating(true); setSelected(null); setForm(empty); setError(""); setFormError(""); }}
          className={ui.primary}>{t(kind === "ports" ? "Add port" : "Add vessel")}
        </button>}
      </div>
      {error && <ErrorNotice message={error} busy={loading}
        onRetry={listFailed ? () => void reload() : undefined} />}
      {loading && <p className={ui.loading}>{t("Loading references...")}</p>}
      {!loading && !items.length && !listFailed &&
        <p className={ui.empty}>{t(kind === "ports" ? "No matching ports." : "No matching vessels.")}</p>}
      <ul className="mt-3 space-y-2">
        {items.map(item =>
          <li key={item.id} className={ui.row + " flex flex-wrap items-center justify-between gap-3"}>
            <div className="min-w-0">
              <div className="text-sm font-medium">{item.name}</div>
              <p className="text-xs text-slate-400">
                {item.referenceCode} · {t(item.status)}
                {kind === "ports" ? " · " + (item.unLocode || item.countryCode) :
                  " · " + (item.imoNumber || item.mmsi || t("No external identifier"))}
              </p>
            </div>
            <div className={ui.actions}>
              <button type="button" className={ui.secondary}
                onClick={() => { setSelected(item); setCreating(false); setForm(formOf(item)); setError(""); setFormError(""); }}>
                {t(canManage ? "View or edit" : "Details")}
              </button>
              {canManage && <button type="button" disabled={busy || paging}
                className={ui.secondary}
                onClick={() => void changeStatus(item)}>
                {t(item.status === "Active" ? "Archive" : "Restore")}
              </button>}
            </div>
          </li>)}
      </ul>
      {nextAfter && <button type="button" disabled={busy || paging || loading}
        className={ui.secondary + " mt-3"}
        onClick={() => void loadMore()}>{t("Load more references")}</button>}
      {(creating || selected) &&
        <div className={ui.detail}>
          <h5 className={ui.h5}>
            {t(creating ? (kind === "ports" ? "Add port" : "Add vessel") : "Reference details")}
          </h5>
          <form onSubmit={event => void write(event)} className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={ui.label}>{t("Reference code")}<input required value={form.referenceCode} maxLength={32} disabled={!creating}
                onChange={e => setForm(value => ({ ...value, referenceCode: e.target.value }))}
                className={ui.input} />
            </label>
            <label className={ui.label}>{t("Name")}<input required maxLength={160} value={form.name} disabled={!canManage}
                onChange={e => setForm(value => ({ ...value, name: e.target.value }))}
                className={ui.input} />
            </label>
            {kind === "ports" ? <>
              <label className={ui.label}>{t("Country code")}<input required value={form.countryCode} maxLength={2} disabled={!canManage}
                  onChange={e => setForm(value => ({ ...value, countryCode: e.target.value }))}
                  className={ui.input} />
              </label>
              <label className={ui.label}>{t("UN/LOCODE (optional)")}<input value={form.unLocode} maxLength={6} disabled={!canManage}
                  onChange={e => setForm(value => ({ ...value, unLocode: e.target.value }))}
                  className={ui.input} />
              </label>
              <label className={ui.label}>{t("Latitude (optional)")}<input value={form.latitude} maxLength={12} disabled={!canManage}
                  inputMode="decimal" onChange={e => setForm(value => ({ ...value, latitude: e.target.value }))}
                  className={ui.input} />
              </label>
              <label className={ui.label}>{t("Longitude (optional)")}<input value={form.longitude} maxLength={12} disabled={!canManage}
                  inputMode="decimal" onChange={e => setForm(value => ({ ...value, longitude: e.target.value }))}
                  className={ui.input} />
              </label>
            </> : <>
              <label className={ui.label}>{t("IMO number (optional)")}<input value={form.imoNumber} maxLength={11} disabled={!canManage}
                  onChange={e => setForm(value => ({ ...value, imoNumber: e.target.value }))}
                  className={ui.input} />
              </label>
              <label className={ui.label}>{t("MMSI (optional)")}<input value={form.mmsi} maxLength={9} disabled={!canManage}
                  onChange={e => setForm(value => ({ ...value, mmsi: e.target.value }))}
                  className={ui.input} />
              </label>
              <label className={ui.label}>{t("Flag country (optional)")}<input value={form.flagCountryCode} maxLength={2} disabled={!canManage}
                  onChange={e => setForm(value => ({ ...value, flagCountryCode: e.target.value }))}
                  className={ui.input} />
              </label>
            </>}
            <div className="sm:col-span-2 flex flex-wrap gap-2">
              {canManage && <button type="submit" disabled={busy || paging}
                className={ui.primary}>
                {t(creating ? "Create reference" : "Save reference")}
              </button>}
              <button type="button" className={ui.secondary}
                onClick={() => { setSelected(null); setCreating(false); }}>{t("Close details")}</button>
            </div>
          </form>
          {formError && <p role="alert" className={ui.error}>{t(formError)}</p>}
        </div>}
    </section>
  );
}
