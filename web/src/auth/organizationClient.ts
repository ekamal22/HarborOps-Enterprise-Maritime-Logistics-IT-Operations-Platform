import { apiFetch, ServiceUnreachableError } from "../lib/connection.mjs";
import { clientErrorText, requestErrorText, transientStatus } from "../lib/requestErrors.mjs";

export type OrganizationItem = {
  id: string;
  slug: string;
  displayName: string;
  role: "Analyst" | "Manager" | "Support" | "Administrator" | "Auditor";
  membershipVersion: number;
};

export type OrganizationProfile = {
  id: string;
  slug: string;
  displayName: string;
  status: string;
  version: number;
};

export type Membership = {
  userId: string;
  email: string;
  displayName: string;
  role: OrganizationItem["role"];
  status: "Active" | "Suspended" | "Removed";
  version: number;
};

export class OrganizationRequestError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
    this.name = "OrganizationRequestError";
  }
}

const jsonHeaders = { "Content-Type": "application/json" };

async function checked<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: { code?: string; message?: string } = await response.json().catch(() => ({}));
    throw new OrganizationRequestError(response.status, body.code ?? "request_failed",
      body.message ?? "Request could not be completed");
  }
  return response.json() as Promise<T>;
}

export async function getJson<T>(path: string): Promise<T> {
  const response = await apiFetch(path, { credentials: "same-origin", cache: "no-store" });
  return checked<T>(response);
}

async function csrf(): Promise<string> {
  const result = await getJson<{ token: string }>("/api/v1/auth/csrf");
  return result.token;
}

export async function mutate<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string,
  body?: object, extraHeaders?: Record<string, string>): Promise<T | null> {
  const token = await csrf();
  const response = await apiFetch(path, {
    method, credentials: "same-origin", cache: "no-store",
    headers: { ...jsonHeaders, "X-HarborOps-CSRF": token, ...extraHeaders },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (response.status === 204) return null;
  return checked<T>(response);
}

export function organizationError(error: unknown): string {
  return error instanceof OrganizationRequestError
    ? requestErrorText(error.status, error.code, error.message) : clientErrorText(error);
}

// The service could not be asked or could not answer. Nothing is known to have changed, so views
// that already passed an access check may stay on screen with a notice.
export function isTransient(error: unknown): boolean {
  return error instanceof ServiceUnreachableError ||
    (error instanceof OrganizationRequestError && transientStatus(error.status));
}

// The answers after which protected data and drafts must leave the page.
export function accessLost(error: unknown): boolean {
  return error instanceof OrganizationRequestError &&
    (error.status === 401 || error.code === "access_denied" ||
      error.code === "organization_access_revoked" || error.code === "organization_selection_required");
}
