import { useI18n } from "../i18n/useI18n";
import { useEffect, useState, type FormEvent } from "react";
import { accessLost, organizationError, OrganizationRequestError, type Membership } from "../auth/organizationClient";
import { auditorGrants, setAuditorGrant, type KpiGrant } from "./analyticsClient";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

export default function KpiGrantPanel({ organizationId, members, onAccessInvalidated }: {
  organizationId: string; members: Membership[];
  onAccessInvalidated: (message: string) => void;
}) {
  const { t, number } = useI18n();
  const [grants, setGrants] = useState<KpiGrant[]>([]);
  const [target, setTarget] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setListError("");
    void auditorGrants(organizationId, controller.signal)
      .then(r => { if (!controller.signal.aborted) setGrants(r.grants); })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setListError(organizationError(cause));
        if (accessLost(cause)) onAccessInvalidated(organizationError(cause));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [organizationId, onAccessInvalidated, attempt]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target.trim())) {
      setError("Choose an Auditor account"); return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await setAuditorGrant(organizationId, target.trim(), enabled);
      if (!result) throw new Error("Grant operation did not return a result");
      setGrants(previous => [...previous.filter(g => g.userId !== target.trim()),
        { userId: target.trim(), active: enabled, version: result.version }]
        .sort((a, b) => a.userId.localeCompare(b.userId)));
      setNotice(enabled ? "Read-only grant enabled." : "Read-only grant revoked.");
    } catch (cause) {
      setError(organizationError(cause));
      if (cause instanceof OrganizationRequestError &&
        (cause.status === 401 || cause.status === 403))
        onAccessInvalidated(organizationError(cause));
    } finally { setBusy(false); }
  }
  return <section className={ui.module} aria-label={t("KPI Auditor grants")}>
    <h4 className={ui.h4}>{t("KPI read-only Auditor grants")}</h4>
    <p className={ui.hint}>{t("Only active Auditors with an explicit grant can view operational reports. This does not grant exports, edits or notification access.")}</p>
    <form onSubmit={e => void submit(e)} className={ui.filters}>
      <label className={ui.filter}>{t("Auditor account")}<select value={target} onChange={e => setTarget(e.target.value)}
          className={ui.input}>
          <option value="">{t("Select Auditor")}</option>
          {members.filter(m => m.role === "Auditor" && m.status === "Active").map(m =>
            <option key={m.userId} value={m.userId}>{m.displayName} ({m.email})</option>)}
        </select>
      </label>
      <label className={ui.filter}>{t("Or enter Auditor UUID")}<input type="text" value={target} placeholder={t("Account UUID")}
          onChange={e => setTarget(e.target.value)}
          className={ui.input} />
      </label>
      <label className={ui.filter}>{t("Access")}<select value={enabled ? "enable" : "disable"}
          onChange={e => setEnabled(e.target.value === "enable")}
          className={ui.input}>
          <option value="enable">{t("Grant read-only")}</option>
          <option value="disable">{t("Revoke")}</option>
        </select>
      </label>
      <button type="submit" disabled={busy || !target}
        className={ui.primary}>
        {t(busy ? "Saving..." : "Save grant")}
      </button>
    </form>
    {error && <p role="alert" className={ui.error}>{t(error)}</p>}
    {notice && <p role="status" className={ui.success}>{t(notice)}</p>}
    {loading && <p className={ui.loading}>{t("Loading grants...")}</p>}
    {listError && <ErrorNotice message={listError} busy={loading} onRetry={() => setAttempt(value => value + 1)} />}
    {!loading && !listError && grants.length === 0 && <p className={ui.empty}>{t("No Auditor has a KPI grant.")}</p>}
    <ul className="mt-3 space-y-2 text-xs">
      {grants.map(g => <li key={g.userId} className="break-all text-slate-400">
        {members.find(m => m.userId === g.userId)?.displayName ?? g.userId}:
        <strong className={g.active ? "text-cyan-300" : "text-slate-400"}>
          {t(g.active ? " Enabled" : " Revoked")}
        </strong>
        <span>{t("(version")} {number(g.version)})</span>
      </li>)}
    </ul>
  </section>;
}