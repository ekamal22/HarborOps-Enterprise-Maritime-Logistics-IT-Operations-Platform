import { useI18n } from "../i18n/useI18n";
import { ui } from "./styles";

// A failed read always says what happened and offers the action that repeats it.
export default function ErrorNotice({ message, onRetry, busy = false, retryLabel = "Retry" }: {
  message: string; onRetry?: () => void; busy?: boolean; retryLabel?: string;
}) {
  const { t } = useI18n();
  return <div role="alert" className={ui.error}>
    <p>{t(message)}</p>
    {onRetry && <button type="button" disabled={busy} onClick={onRetry}
      className={ui.secondary + " mt-2 text-slate-100"}>{t(retryLabel)}</button>}
  </div>;
}
