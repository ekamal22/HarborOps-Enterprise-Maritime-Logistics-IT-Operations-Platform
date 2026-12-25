import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "../i18n/useI18n";
import { apiFetch, connectionState, dismissFailure, failureReference, reportConnection, subscribeConnection,
  subscribeFailure } from "../lib/connection.mjs";
import { ui } from "./styles";

// Any HTTP answer proves that the service is reachable, whatever its status. The probe reads the
// public baseline endpoint, needs no session and consumes no quota.
async function probe(): Promise<void> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    await apiFetch("/api/v1/system/baseline", { signal: controller.signal, cache: "no-store" });
  } catch { /* The connection state already records the failure. */ }
  finally { window.clearTimeout(timer); }
}

// The live region is always present, so its text is announced when it changes. It carries no alert
// or status role: the affected module reports the failed action itself.
export default function ConnectionBanner() {
  const { t } = useI18n();
  const state = useSyncExternalStore(subscribeConnection, connectionState);
  const reference = useSyncExternalStore(subscribeFailure, failureReference);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const lost = () => reportConnection("unreachable");
    const back = () => { void probe(); };
    window.addEventListener("offline", lost);
    window.addEventListener("online", back);
    return () => {
      window.removeEventListener("offline", lost);
      window.removeEventListener("online", back);
    };
  }, []);

  async function check() {
    setChecking(true);
    try { await probe(); } finally { setChecking(false); }
  }

  return <div aria-live="polite" data-testid="connection-banner" data-state={state}
    data-notice={state === "unreachable" || reference ? "shown" : "none"}>
    {state === "unreachable" && <div className="border-b border-amber-700 bg-amber-950 px-4 py-3 sm:px-6">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-sm text-amber-100">
          {t("Connection lost. Values on this page may be out of date and changes cannot be saved until the service answers again.")}</p>
        <button type="button" disabled={checking} onClick={() => void check()}
          className={ui.secondary}>{t(checking ? "Checking connection..." : "Check connection")}</button>
      </div>
    </div>}
    {reference && <div className="border-b border-slate-700 bg-slate-900 px-4 py-3 sm:px-6" data-testid="failure-reference">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 break-words text-sm text-slate-200">
          {t("A request failed in the service. Reference for support: {reference}", { reference })}</p>
        <button type="button" onClick={dismissFailure} className={ui.secondary}>{t("Dismiss")}</button>
      </div>
    </div>}
  </div>;
}
