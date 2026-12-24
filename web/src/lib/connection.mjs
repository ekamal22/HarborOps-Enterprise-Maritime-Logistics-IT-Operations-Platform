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
  return response;
}
