import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import OrganizationWorkspace from "./OrganizationWorkspace";
import { useI18n } from "../i18n/useI18n";
import { apiFetch, connectionState, subscribeConnection } from "../lib/connection.mjs";
import { SESSION_EXPIRED_TEXT, clientErrorText, requestErrorText } from "../lib/requestErrors.mjs";
import ErrorNotice from "../ui/ErrorNotice";
import { ui } from "../ui/styles";

type User = { id: string; email: string; displayName: string };
type SessionState = { user: User; session: { expiresAtUtc: string } };
type ServerError = { code?: string; message?: string };
const safeAuthMessages: Record<string, string> = {
  invalid_credentials: "Unable to sign in with these credentials",
  authentication_required: "Authentication required. Sign in again.",
  session_expired: "Your session has expired. Sign in again.",
  csrf_invalid: "Request validation failed",
  confirmation_failed: "Password confirmation failed",
  rate_limited: "Too many sign-in attempts",
  dependency_unavailable: "Authentication service is temporarily unavailable.",
  internal_error: "The request could not be completed."
};

async function csrf(): Promise<string> {
  const response = await apiFetch("/api/v1/auth/csrf", { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) throw new Error("Unable to obtain a secure session token");
  const payload: { token: string } = await response.json();
  return payload.token;
}

async function post(path: string, payload: object): Promise<Response> {
  const token = await csrf();
  return apiFetch("/api/v1/auth/" + path, {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-HarborOps-CSRF": token },
    body: JSON.stringify(payload)
  });
}

async function failure(response: Response): Promise<string> {
  const body = await response.json().catch(() => ({})) as ServerError;
  if (response.status === 429) return "Too many requests. Try again later.";
  if (response.status === 503) return "Authentication service is temporarily unavailable.";
  return (body.code && safeAuthMessages[body.code]) || requestErrorText(response.status, body.code, body.message);
}

export default function AuthPanel() {
  const { t, localDate } = useI18n();
  const [current, setCurrent] = useState<SessionState | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // An unanswered session check is not the same as being signed out.
  const [checkError, setCheckError] = useState("");
  const [accountError, setAccountError] = useState("");

  const refresh = useCallback(async () => {
    setChecking(true); setCheckError("");
    try {
      const response = await apiFetch("/api/v1/auth/session", { credentials: "same-origin", cache: "no-store" });
      if (response.status === 401) { setCurrent(null); return; }
      if (!response.ok) throw new Error(await failure(response));
      setCurrent(await response.json() as SessionState);
    } catch (cause) {
      setCheckError(clientErrorText(cause));
    } finally { setChecking(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const retryCheck = useRef(false);
  retryCheck.current = checkError !== "" && !checking;
  useEffect(() => subscribeConnection(() => {
    if (connectionState() === "online" && retryCheck.current) void refresh();
  }), [refresh]);

  // The server is the authority on the session. Once it rejects the session, no signed-in view
  // may remain on the page.
  const onSessionEnded = useCallback(() => {
    setCurrent(null); setConfirmation(""); setPassword(""); setAccountError("");
    setError(SESSION_EXPIRED_TEXT);
  }, []);

  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const response = await post("login", { email, password });
      if (!response.ok) throw new Error(await failure(response));
      setCurrent(await response.json() as SessionState);
      setPassword("");
    } catch (cause) {
      setError(clientErrorText(cause));
    } finally { setBusy(false); }
  }

  async function operation(action: "logout" | "logout-all" | "account/disable-self") {
    if (action === "account/disable-self" &&
        !window.confirm(t("Disable this account and revoke every session?"))) return;
    setBusy(true); setError(""); setAccountError("");
    try {
      const response = await post(action, action === "account/disable-self"
        ? { password: confirmation } : {});
      if (!response.ok) throw new Error(await failure(response));
      setCurrent(null); setConfirmation(""); setPassword("");
    } catch (cause) {
      (action === "account/disable-self" ? setAccountError : setError)(clientErrorText(cause));
    } finally { setBusy(false); }
  }

  return <>
    <section className={ui.card + " mt-8"}>
      <h2 className={ui.h2}>{t("Secure access")}</h2>
      {checking ? <p className={ui.loading}>{t("Checking session...")}</p>
        : checkError ? <ErrorNotice message={checkError} onRetry={() => void refresh()} />
        : current ? <>
          <p className="mt-4 text-slate-300">{t("Signed in as")} <strong>{current.user.displayName}</strong></p>
          <p className="mt-1 text-sm text-slate-400">{current.user.email}</p>
          <p className="mt-1 break-all text-xs text-slate-400">{t("Account ID:")} {current.user.id}</p>
          <p className="mt-2 text-xs text-slate-400">{t("Session expiration (local time):")} {localDate(current.session.expiresAtUtc)}</p>
          <div className={ui.actions + " mt-5"}>
            <button type="button" disabled={busy} onClick={() => void operation("logout")} className={ui.primary}>{t("Log out")}</button>
            <button type="button" disabled={busy} onClick={() => void operation("logout-all")} className={ui.secondary}>{t("Log out all devices")}</button>
          </div>
        </> : <form onSubmit={e => void signIn(e)} className="mt-5 flex max-w-sm flex-col gap-4">
          <label className={ui.label}>{t("Email")}
            <input required type="email" autoComplete="username" value={email}
              onChange={e => setEmail(e.target.value)} className={ui.input} /></label>
          <label className={ui.label}>{t("Password")}
            <input required type="password" autoComplete="current-password" value={password}
              onChange={e => setPassword(e.target.value)} className={ui.input} /></label>
          <button type="submit" disabled={busy} className={ui.primary}>{t(busy ? "Signing in..." : "Sign in")}</button>
          <p className="text-xs text-slate-400">{t("Accounts are provisioned locally. Public registration is unavailable.")}</p>
        </form>}
      {error && <p role="alert" className={ui.error}>{t(error)}</p>}
    </section>
    {current && !checking && !checkError && <>
      <OrganizationWorkspace currentUserId={current.user.id} onSessionEnded={onSessionEnded} />
      <section className={ui.card + " mt-8"} aria-labelledby="account-heading">
        <h2 id="account-heading" className={ui.h2}>{t("Account")}</h2>
        <label htmlFor="confirmation" className="mt-4 block text-sm">{t("Password confirmation to disable account")}</label>
        <input id="confirmation" type="password" autoComplete="current-password" value={confirmation}
          onChange={e => setConfirmation(e.target.value)} className={ui.input + " max-w-sm"} />
        <button type="button" disabled={busy || !confirmation} onClick={() => void operation("account/disable-self")}
          className={ui.danger + " mt-3"}>{t("Disable my account")}</button>
        {accountError && <p role="alert" className={ui.error}>{t(accountError)}</p>}
      </section>
    </>}
  </>;
}
