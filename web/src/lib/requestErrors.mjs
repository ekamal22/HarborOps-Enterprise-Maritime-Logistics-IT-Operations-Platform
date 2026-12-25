import { TURKISH } from "../i18n/messages.mjs";

// One place decides which text a failed request shows. Every text returned here is a catalogued
// message, so server wording that has no translation never reaches the page.
export const SESSION_EXPIRED_TEXT = "Your session has expired. Sign in again.";
export const UNAVAILABLE_TEXT = "The service is temporarily unavailable. Try again shortly.";
const REJECTED_TEXT = "The request was not accepted. Check the entered values and try again.";
const FAILED_TEXT = "The request could not be completed.";

export const CODE_TEXT = Object.freeze({
  authentication_required: SESSION_EXPIRED_TEXT,
  session_expired: SESSION_EXPIRED_TEXT,
  organization_access_revoked: "Your organization access has changed. Refresh the organization list.",
  organization_selection_required: "Select an active organization first.",
  access_denied: "Your account does not have access to this operation.",
  mutation_denied: "Your account does not have access to this operation.",
  resource_not_found: "The record was not found. It may have been removed or belong to another organization.",
  conflict: "The record changed. Refresh and try again.",
  exception_conflict: "The record changed. Refresh and try again.",
  grant_conflict: "Grant eligibility changed",
  invalid_exception_transition: "This change is not allowed in the current state. Refresh and try again.",
  stale_or_invalid_cursor: "The list changed while it was open. Refresh to load it again.",
  invalid_cursor: "The list changed while it was open. Refresh to load it again.",
  csrf_invalid: "Request validation failed",
  origin_denied: "Request validation failed",
  origin_invalid: "Request validation failed",
  export_in_progress: "Another export is already being prepared. Wait for it to finish.",
  report_expired: "This report has expired. Refresh the overview",
  audit_unavailable: "The change was not saved because it could not be recorded for audit. Try again shortly.",
  rate_limited: "Too many requests. Try again later."
});

const catalogued = text => typeof text === "string" && Object.hasOwn(TURKISH, text);

export function requestErrorText(status, code, message) {
  if (status === 401) return SESSION_EXPIRED_TEXT;
  if (Object.hasOwn(CODE_TEXT, code ?? "")) return CODE_TEXT[code];
  // A catalogued server message is more specific than anything derived from the status.
  if (catalogued(message) && message !== "Request could not be completed") return message;
  if (status === 429) return CODE_TEXT.rate_limited;
  if (transientStatus(status)) return UNAVAILABLE_TEXT;
  if (status >= 500) return FAILED_TEXT;
  if (status === 403) return CODE_TEXT.access_denied;
  if (status === 404) return CODE_TEXT.resource_not_found;
  if (status === 409) return CODE_TEXT.conflict;
  return status >= 400 ? REJECTED_TEXT : FAILED_TEXT;
}

// For errors raised in the browser: client-side validation text is catalogued, anything else is
// reported without its internal wording.
export function clientErrorText(error) {
  return error instanceof Error && catalogued(error.message) ? error.message : FAILED_TEXT;
}

// A service that cannot be reached or answers 502, 503 or 504 has made no statement about access.
export function transientStatus(status) {
  return status === 502 || status === 503 || status === 504;
}
