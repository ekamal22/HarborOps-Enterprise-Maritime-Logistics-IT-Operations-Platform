import fs from "node:fs";
import path from "node:path";
import { request } from "@playwright/test";

// One sign-in per dataset user per engine, kept in the private folder. The sign-in form itself is covered by the
// accessibility specification; this only stays under the sign-in limiter.
export default async function globalSetup() {
  const fixture = JSON.parse(fs.readFileSync(process.env.HARBOROPS_M24_FIXTURE, "utf8"));
  const dir = process.env.HARBOROPS_M24_STATE_DIR;
  const base = process.env.HARBOROPS_BROWSER_BASE_URL;
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, user] of Object.entries(fixture.users)) {
    const api = await request.newContext({ baseURL: base, extraHTTPHeaders: { Origin: base } });
    const token = async () => ({ "X-HarborOps-CSRF": (await (await api.get("/api/v1/auth/csrf")).json()).token });
    const login = await api.post("/api/v1/auth/login", { data: { email: user.email, password: fixture.password }, headers: await token() });
    if (login.status() !== 200) throw new Error(`fixture sign-in failed for ${name}: ${login.status()}`);
    const selected = await api.put("/api/v1/auth/session/organization",
      { data: { organizationId: fixture.organizations[user.organization] }, headers: await token() });
    if (selected.status() !== 200) throw new Error(`organization selection failed for ${name}: ${selected.status()}`);
    await api.storageState({ path: path.join(dir, name + ".json") });
    await api.dispose();
  }
}
