// Tracks whether the HarborOps service answers at all. An HTTP status of any kind is an answer;
// only a request that never got one, or a browser that reports it is offline, counts as
// unreachable. No request is repeated from here, so quotas are not affected.
export const UNREACHABLE_TEXT = "The service cannot be reached. Check your connection and try again.";

export class ServiceUnreachableError extends Error {
  constructor() {
    super(UNREACHABLE_TEXT);
    this.name = "ServiceUnreachableError";
  }
}

let state = "online";
const listeners = new Set();

export function connectionState() { return state; }

export function reportConnection(next) {
  if (next !== "online" && next !== "unreachable") return;
  if (next === state) return;
  state = next;
  for (const listener of [...listeners]) listener();
}

export function subscribeConnection(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// The reference of the last answer that reported a failure of the service. The same value is in the
// structured log of that request, so a user can quote it and support can find the cause.
let reference = "";
// Separate from the connection listeners: a failed request must not look like a restored connection,
// which makes the workspace check its access again.
const failureListeners = new Set();

export function failureReference() { return reference; }

export function reportFailure(value) {
  const next = typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : "";
  if (!next || next === reference) return;
  reference = next;
  for (const listener of [...failureListeners]) listener();
}

export function subscribeFailure(listener) {
  failureListeners.add(listener);
  return () => { failureListeners.delete(listener); };
}

export function dismissFailure() {
  if (!reference) return;
  reference = "";
  for (const listener of [...failureListeners]) listener();
}

// fetch with one difference: a transport failure becomes a ServiceUnreachableError with catalogued
// text instead of the wording of the browser engine. A cancelled request is not a failure.
export async function apiFetch(input, init) {
  let response;
  try {
    response = await fetch(input, init);
  } catch (cause) {
    if (init?.signal?.aborted || cause?.name === "AbortError") throw cause;
    reportConnection("unreachable");
    throw new ServiceUnreachableError();
  }
  reportConnection("online");
  if (response.status >= 500) reportFailure(response.headers?.get("X-Correlation-ID"));
  return response;
}
