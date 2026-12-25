// Cookie and CSRF aware client for the public API, used by the loader and the state export.
export class ApiClient {
  #cookies = new Map();
  constructor(baseUrl) { this.baseUrl = baseUrl; }

  async raw(method, url, data, headers = {}) {
    const sent = { Origin: this.baseUrl, ...headers };
    if (method !== "GET") {
      const csrf = await this.request("GET", "/api/v1/auth/csrf");
      sent["X-HarborOps-CSRF"] = csrf.token;
    }
    if (this.#cookies.size) sent.Cookie = [...this.#cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (data !== undefined) sent["Content-Type"] = "application/json";
    const response = await fetch(this.baseUrl + url, {
      method, headers: sent, signal: AbortSignal.timeout(40_000),
      ...(data === undefined ? {} : { body: JSON.stringify(data) })
    });
    for (const value of response.headers.getSetCookie()) {
      const pair = value.split(";")[0];
      const index = pair.indexOf("=");
      if (index > 0) this.#cookies.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return { status: response.status, body: await response.json().catch(() => null) };
  }

  async request(method, url, data, headers) {
    const { status, body } = await this.raw(method, url, data, headers);
    if (status < 200 || status > 299) throw new Error(`${method} ${url} returned HTTP ${status} ${body?.code ?? ""}`);
    return body;
  }

  async signIn(email, password) {
    await this.request("POST", "/api/v1/auth/login", { email, password });
    return this.request("GET", "/api/v1/auth/session");
  }

  select(organizationId) {
    return this.request("PUT", "/api/v1/auth/session/organization", { organizationId });
  }

  async all(url, key) {
    const rows = [];
    let after = null;
    do {
      const page = await this.request("GET", url + (url.includes("?") ? "&" : "?") + "limit=100" + (after ? "&after=" + after : ""));
      rows.push(...page[key]);
      after = page.nextAfter ?? null;
    } while (after);
    return rows;
  }
}
