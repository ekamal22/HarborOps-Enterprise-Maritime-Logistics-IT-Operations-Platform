import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { Actor, alpha, beta, combined, control, DAY, fixture, HOUR, LOCALES, MINUTE, nonce, orgUrl, simulate, sleep, todayWindow, utc }
  from "./support.mjs";

// The steps and the wording follow docs/DEMO_SCENARIOS.md. Every event here is simulated.
const reference = (scenario, locale, info) =>
  [scenario, info.project.name.slice(0, 2), locale.slice(0, 2), nonce()].join("-").toUpperCase();

for (const [locale, language] of LOCALES) {
  test.describe(`demonstration scenarios in ${language}`, () => {
    test(`D01 registration to arrival (${language})`, async ({ browser }, info) => {
      const window = todayWindow(), ref = reference("D01", locale, info);
      const manager = await Actor.open(browser, "alphaManager", locale);
      const box = await manager.createContainer(ref + "-B");
      const before = await manager.kpis(window);

      // Steps 1 and 2: the analyst registers the shipment and links the container and the voyage.
      const analyst = await Actor.open(browser, "alphaAnalyst", locale), { t } = analyst;
      const page = await analyst.workspace();
      await analyst.shipments.getByRole("button", { name: t("Create shipment"), exact: true }).click();
      await page.getByLabel(t("Shipment reference code"), { exact: true }).fill(ref);
      const form = page.getByRole("button", { name: t("Save new shipment"), exact: true }).locator("xpath=ancestor::form[1]");
      await form.getByLabel(t("Origin port"), { exact: true }).selectOption(fixture.ids["ALPHA-ISTANBUL"]);
      await form.getByLabel(t("Destination port"), { exact: true }).selectOption(fixture.ids["ALPHA-ROTTERDAM"]);
      await form.getByLabel(t("Planned departure UTC (ISO 8601)"), { exact: true }).fill(utc(Date.now() - DAY));
      const plannedArrival = utc(Date.now() + 4 * DAY);
      await form.getByLabel(t("Planned arrival UTC (ISO 8601)"), { exact: true }).fill(plannedArrival);
      await form.getByRole("button", { name: t("Save new shipment"), exact: true }).click();
      await expect(form).toHaveCount(0);
      await analyst.openShipment(ref);
      const shipment = (await analyst.ok("GET", `${orgUrl(alpha)}/shipments?q=${ref}`)).shipments[0];
      expect(shipment).toMatchObject({ referenceCode: ref, workflowStatus: "Draft", originPortId: fixture.ids["ALPHA-ISTANBUL"],
        destinationPortId: fixture.ids["ALPHA-ROTTERDAM"] });
      expect(Date.parse(shipment.plannedArrivalAtUtc)).toBe(Date.parse(plannedArrival));
      const assignFrom = utc(Date.now() - DAY);
      await page.getByLabel(t("Assign container"), { exact: true }).selectOption(box.id);
      await page.getByLabel(t("Start container assignment UTC"), { exact: true }).fill(assignFrom);
      await page.getByRole("button", { name: t("Attach container"), exact: true }).click();
      await expect(analyst.shipments.getByText(box.identifier, { exact: false }).first()).toBeVisible();
      await page.getByLabel(t("Assign voyage"), { exact: true }).selectOption(fixture.ids["ALPHA-VOYAGE-1"]);
      await page.getByLabel(t("Start voyage assignment UTC"), { exact: true }).fill(assignFrom);
      await page.getByRole("button", { name: t("Attach voyage"), exact: true }).click();
      await expect.poll(async () => (await analyst.ok("GET", analyst.shipmentUrl(shipment.id) + "/voyage-assignments")).assignments
        .map(x => x.voyageId)).toEqual([fixture.ids["ALPHA-VOYAGE-1"]]);

      // Step 3: the simulator submits gate, departure and transshipment events. All are durably received.
      const receipts = await simulate({ scenario: "journey", seed: ref, startUtc: utc(Date.now() - 10 * HOUR),
        equipment: box.identifier, transport: "SIM-" + ref });
      expect(receipts.map(x => [x.eventCode, x.duplicate])).toEqual(
        [["GTIN", false], ["DEPA", false], ["ARRI", false], ["DEPA", false], ["GTOT", false]]);
      const equipment = receipts.filter(x => x.eventFamily === "Equipment"), transport = receipts.filter(x => x.eventFamily === "Transport");
      for (const x of equipment) await manager.waitForWork(x.receiptId, "Processed");
      // Accepted M9 decision: transport events are kept, visibly waiting for reconciliation, and never guessed at.
      for (const x of transport) await manager.waitForWork(x.receiptId, "NeedsReconciliation");

      // Step 4: provenance, order and state agree between the API and the page.
      await page.getByRole("button", { name: t("Refresh tracking"), exact: true }).click();
      const timeline = await analyst.events(shipment.id);
      expect(timeline.map(x => [x.sourceEventId, x.eventCode, x.receiptId, x.sourceId])).toEqual(
        equipment.map(x => [x.sourceEventId, x.eventCode, x.receiptId, fixture.sources.alphaSimulator.id]));
      const shown = page.getByRole("listitem").filter({ hasText: t("Source event:") });
      await expect(shown).toHaveCount(2);
      for (const [index, x] of equipment.entries()) await expect(shown.nth(index)).toContainText(x.sourceEventId);
      const projection = await analyst.projection(shipment.id);
      expect(projection).toMatchObject({ observedTrackingState: "EquipmentOut", eventCount: 2, etaUtc: null });
      await expect(page.getByText(t("Observed:")).locator("strong")).toHaveText(t("EquipmentOut"));
      for (const x of transport) await expect(page.getByText(x.sourceEventId)).toHaveCount(0);

      // Steps 5 and 6: the workflow is recorded by a person and the documented counts follow.
      await analyst.moveTo(ref, "Booked");
      await analyst.moveTo(ref, "InTransit");
      expect((await manager.kpis(window)).K01).toBe(before.K01 + 1);
      await analyst.applyKpiWindow(window);
      await analyst.expectKpi("Active shipments", before.K01 + 1);
      await analyst.expectKpi("Completed workflows", before.K03);
      await analyst.moveTo(ref, "Arrived");
      await analyst.moveTo(ref, "Completed");
      const after = await manager.kpis(window);
      expect(after).toMatchObject({ K01: before.K01, K03: before.K03 + 1, D05: before.D05 + 1, K05: before.K05 + 1,
        "K02:Completed": before["K02:Completed"] + 1 });
      await analyst.refreshKpis();
      await analyst.expectKpi("Active shipments", before.K01);
      await analyst.expectKpi("Completed workflows", before.K03 + 1);
      const { changes } = await analyst.ok("GET", analyst.shipmentUrl(shipment.id) + "/history");
      expect(changes.map(x => x.toStatus)).toEqual(["Draft", "Booked", "InTransit", "Arrived", "Completed"]);
      await analyst.close(); await manager.close();
    });

    test(`D02 late recorded arrival and alert (${language})`, async ({ browser }, info) => {
      const ref = reference("D02", locale, info);
      const manager = await Actor.open(browser, "alphaManager", locale), { t } = manager;
      // Step 1: still inside the documented 60 minute tolerance, which ends in real time during this test.
      const toleranceEnds = Date.now() + 75_000;
      const id = await manager.createShipment(ref, Date.now() - 5 * DAY, toleranceEnds - HOUR, ["Booked", "InTransit"]);
      const page = await manager.workspace();
      await manager.openShipment(ref);
      const panel = manager.region("Shipment exceptions");
      await panel.getByRole("button", { name: t("Reevaluate rules"), exact: true }).click();
      await expect(panel.getByText(t("No recorded exception occurrences. This does not prove that no risk exists."))).toBeVisible();
      expect(Date.now(), "the on-time evaluation must finish inside the tolerance").toBeLessThan(toleranceEnds);
      expect(await manager.exceptions(id)).toEqual([]);

      // Step 2: a real arrival is recorded after the tolerance. No arrival estimate is invented.
      await sleep(toleranceEnds - Date.now() + 2_000);
      await manager.moveTo(ref, "Arrived");
      expect((await manager.projection(id)).etaUtc).toBeNull();

      // Step 3: one exception with its explanation.
      await panel.getByRole("button", { name: t("Reevaluate rules"), exact: true }).click();
      const row = panel.getByRole("listitem").filter({ hasText: t("Arrival was recorded in the manual workflow after the grace period") });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(t("recorded_arrival_after_grace"));
      await expect(row).toContainText(t("Rule threshold:"));
      const [exception] = await manager.exceptions(id);
      expect(exception).toMatchObject({ ruleCode: "RecordedArrivalLate", condition: "Active", state: "Open", severity: "High", occurrence: 1 });
      expect(Math.abs(Date.parse(exception.thresholdAtUtc) - toleranceEnds)).toBeLessThan(1_000);

      // Step 4: personal notifications reach the shipment roles of Alpha only.
      const others = {};
      for (const user of ["alphaAnalyst", "alphaAuditor", "alphaSupport", "alphaAdministrator", "betaManager"])
        others[user] = await Actor.open(browser, user);
      const opened = async actor => (await actor.ok("GET", orgUrl(alpha) + "/notifications?state=All&limit=50")).items
        .filter(x => x.shipmentId === id && x.eventType === "ExceptionOpened");
      for (const actor of [manager, others.alphaAnalyst, others.alphaAuditor])
        await expect.poll(async () => (await opened(actor)).length, { timeout: 60_000, intervals: [2_000] }).toBe(1);
      for (const user of ["alphaSupport", "alphaAdministrator"])
        expect((await others[user].call("GET", orgUrl(alpha) + "/notifications?state=All&limit=50")).status()).toBe(403);
      expect((await others.betaManager.call("GET", orgUrl(alpha) + "/notifications?state=All&limit=50")).status()).toBe(404);
      const betaFeed = await others.betaManager.ok("GET", orgUrl(beta) + "/notifications?state=All&limit=50");
      expect(JSON.stringify(betaFeed)).not.toContain(id);
      const feed = manager.region("In-app shipment notifications");
      await feed.getByRole("button", { name: t("Refresh notifications"), exact: true }).click();
      await feed.getByRole("button", { name: t("Open shipment exception"), exact: true }).first().click();

      // Step 5: acknowledge and inspect.
      const reason = "Carrier contacted about the late arrival";
      await row.getByLabel(t("Disposition reason"), { exact: true }).fill(reason);
      await row.getByRole("button", { name: t("Acknowledge"), exact: true }).click();
      await expect(panel.getByRole("status")).toContainText(t("Exception disposition saved."));
      await row.getByRole("button", { name: t("View history"), exact: true }).click();
      await expect(panel.getByText(reason, { exact: false }).last()).toBeVisible();
      expect((await manager.exceptions(id))[0]).toMatchObject({ id: exception.id, state: "Acknowledged" });

      // Step 6: the same evaluation and the same recorded transition again.
      for (let i = 0; i < 2; i++) await manager.ok("POST", manager.shipmentUrl(id) + "/exceptions/evaluate");
      const { version } = await manager.ok("GET", manager.shipmentUrl(id));
      expect((await manager.call("PATCH", manager.shipmentUrl(id), { workflowStatus: "Arrived", expectedVersion: version - 1 })).status()).toBe(409);
      await sleep(20_000); // longer than one delivery interval
      expect((await manager.exceptions(id)).map(x => [x.id, x.occurrence, x.state])).toEqual([[exception.id, 1, "Acknowledged"]]);
      for (const actor of [manager, others.alphaAnalyst, others.alphaAuditor]) expect(await opened(actor)).toHaveLength(1);
      expect(page.isClosed()).toBe(false);
      for (const actor of [manager, ...Object.values(others)]) await actor.close();
    });

    test(`D03 ordering and correction (${language})`, async ({ browser }, info) => {
      const ref = reference("D03", locale, info), start = Date.now() - 10 * HOUR, window = todayWindow();
      const manager = await Actor.open(browser, "alphaManager", locale), { t } = manager;
      const before = await manager.kpis(window);
      const box = await manager.createContainer(ref + "-B");
      const id = await manager.createShipment(ref, Date.now() - DAY, Date.now() + 4 * DAY, ["Booked", "InTransit"]);
      await manager.ok("POST", manager.shipmentUrl(id) + "/container-assignments", { containerId: box.id, startsAtUtc: utc(Date.now() - DAY) });

      // Step 1: the later occurrence is received first. Step 2: occurrence order wins.
      const [out, gateIn] = await simulate({ scenario: "reversed", seed: ref, startUtc: utc(start), equipment: box.identifier });
      for (const x of [out, gateIn]) await manager.waitForWork(x.receiptId, "Processed");
      const first = await manager.events(id);
      expect(first.map(x => x.receiptId)).toEqual([gateIn.receiptId, out.receiptId]);
      expect(Date.parse(first[0].receivedAtUtc)).toBeGreaterThan(Date.parse(first[1].receivedAtUtc));
      expect((await manager.projection(id)).observedTrackingState).toBe("EquipmentOut");
      const page = await manager.workspace();
      await manager.openShipment(ref);
      const shown = page.getByRole("listitem").filter({ hasText: t("Source event:") });
      await expect(shown).toHaveCount(2);
      await expect(shown.first()).toContainText(gateIn.sourceEventId);
      await expect(page.getByText(t("Observed:")).locator("strong")).toHaveText(t("EquipmentOut"));

      // Step 3: the earlier milestone is corrected to a time after the gate-out; the original stays.
      const [replacement] = await simulate({ scenario: "corrected-gate-in", seed: ref, startUtc: utc(start), equipment: box.identifier });
      await manager.waitForWork(replacement.receiptId, "Processed");
      const { correctionGeneration } = await manager.projection(id);
      await manager.ok("POST", manager.shipmentUrl(id) + "/tracking-corrections", { targetReceiptId: gateIn.receiptId,
        replacementReceiptId: replacement.receiptId, expectedGeneration: correctionGeneration, reason: "Simulated gate-in time was corrected" },
      { "Idempotency-Key": randomUUID() });
      const corrected = await manager.events(id);
      expect(corrected.map(x => [x.receiptId, x.superseded, x.replacedByReceiptId])).toEqual([
        [gateIn.receiptId, true, replacement.receiptId], [out.receiptId, false, null], [replacement.receiptId, false, null]]);
      expect(corrected[0]).toMatchObject({ occurredAtUtc: first[0].occurredAtUtc, receivedAtUtc: first[0].receivedAtUtc });

      // Steps 4 and 5: two independent rebuilds give the same state, and it is the expected one.
      const view = async () => {
        const { observedTrackingState, eventCount, lastEventId, lastOccurredAtUtc, correctionGeneration: generation, containerObservations } =
          await manager.projection(id);
        return { observedTrackingState, eventCount, lastEventId, lastOccurredAtUtc, generation, containerObservations };
      };
      const rebuild = key => manager.ok("POST", manager.shipmentUrl(id) + "/tracking-projection/rebuild", undefined, { "Idempotency-Key": key });
      const key = randomUUID();
      await rebuild(key);
      const rebuilt = await view();
      expect(rebuilt).toMatchObject({ observedTrackingState: "EquipmentIn", generation: correctionGeneration + 1, lastEventId: corrected[2].eventId });
      expect((await rebuild(key)).replayed).toBe(true);
      await rebuild(randomUUID());
      expect(await view()).toEqual(rebuilt);
      expect((await manager.projection(id)).materializationStale).toBe(false);
      await manager.ok("POST", manager.shipmentUrl(id) + "/exceptions/evaluate");
      expect(await manager.kpis(window)).toEqual({ ...before, D01: before.D01 + 1, K01: before.K01 + 1,
        "K02:InTransit": before["K02:InTransit"] + 1, D13: before.D13 + 1, K13: before.K13 + 1 });
      await page.getByRole("button", { name: t("Refresh tracking"), exact: true }).click();
      await expect(page.getByText(t("Observed:")).locator("strong")).toHaveText(t("EquipmentIn"));
      await expect(shown).toHaveCount(3);
      await expect(shown.first()).toContainText(t("Corrected"));
      await manager.close();
    });

    test(`D04 cross-organization isolation (${language})`, async ({ browser }, info) => {
      const ref = reference("D04", locale, info);
      const owner = await Actor.open(browser, "alphaManager");
      const id = await owner.createShipment(ref, Date.now() - DAY, Date.now() + 4 * DAY);
      const original = await owner.ok("GET", owner.shipmentUrl(id));
      const intruder = await Actor.open(browser, "betaManager", locale), { t } = intruder;

      const page = await intruder.workspace();
      await page.getByLabel(t("Search shipments"), { exact: true }).fill(ref);
      await expect(page.getByText(t("No shipments match this filter."))).toBeVisible();
      await expect(page.locator("#current-organization option")).toHaveCount(2); // the placeholder and Beta
      await expect(page.getByText(ref)).toHaveCount(0);

      const change = { displayName: "Changed by another organization", expectedVersion: original.version };
      const attempts = [];
      // The Alpha record through both organizations' addresses.
      for (const org of [alpha, beta]) {
        const url = `${orgUrl(org)}/shipments/${id}`;
        for (const suffix of ["", "/history", "/events", "/tracking-projection", "/exceptions", "/container-assignments", "/voyage-assignments"])
          attempts.push(["GET", url + suffix]);
        attempts.push(["PATCH", url, change], ["DELETE", url, { expectedVersion: original.version }],
          ["POST", url + "/exceptions/evaluate"], ["POST", url + "/tracking-projection/rebuild", undefined, { "Idempotency-Key": randomUUID() }],
          ["POST", url + "/container-assignments", { containerId: fixture.ids["BETA-BOX-1"], startsAtUtc: utc(Date.now()) }]);
      }
      const window = todayWindow();
      attempts.push(["GET", orgUrl(alpha) + "/shipments?q=" + ref], ["GET", orgUrl(alpha) + "/exports/shipments?q=" + ref],
        ["GET", `${orgUrl(alpha)}/analytics/overview?fromUtc=${window.fromUtc}&beforeUtc=${window.beforeUtc}&bucket=day`]);
      if (combined) attempts.push(["GET", orgUrl(alpha) + "/route-map"]);
      for (const [method, url, body, headers] of attempts) {
        const response = await intruder.call(method, url, body, headers), content = await response.text();
        expect(response.status(), `${method} ${url}`).toBe(404);
        for (const secret of [ref, original.displayName, "ALPHA-"]) expect(content, `${method} ${url}`).not.toContain(secret);
      }
      const list = await intruder.ok("GET", `${orgUrl(beta)}/shipments?recordStatus=All&q=${ref}`);
      expect(list.shipments).toEqual([]);
      const exported = await intruder.call("GET", `${orgUrl(beta)}/exports/shipments?recordStatus=All`);
      expect(exported.status()).toBe(200);
      const csv = await exported.text();
      expect(csv).toContain("BETA-ONTIME");
      for (const secret of [ref, id, "ALPHA-"]) expect(csv).not.toContain(secret);
      if (combined) {
        const map = await intruder.call("GET", orgUrl(beta) + "/route-map"), content = await map.text();
        expect(map.status()).toBe(200);
        expect(content).toContain("BETA-");
        for (const secret of [ref, id, "ALPHA-"]) expect(content).not.toContain(secret);
      }

      // Step 4: nothing changed. Step 5: the audit trail holds the owner's change and nothing by the other tenant.
      expect(await owner.ok("GET", owner.shipmentUrl(id))).toEqual(original);
      const auditor = await Actor.open(browser, "alphaAuditor");
      const audit = JSON.stringify(await auditor.ok("GET", orgUrl(alpha) + "/audit-events?limit=100"));
      expect(audit).toContain(id);
      expect(audit).not.toContain(fixture.users.betaManager.id);
      expect((await intruder.call("GET", orgUrl(alpha) + "/audit-events?limit=10")).status()).toBe(404);
      for (const actor of [owner, intruder, auditor]) await actor.close();
    });

    test(`D05 worker interruption and incident (${language})`, async ({ browser }, info) => {
      const ref = reference("D05", locale, info);
      const manager = await Actor.open(browser, "alphaManager", locale);
      const box = await manager.createContainer(ref + "-B");
      const id = await manager.createShipment(ref, Date.now() - DAY, Date.now() + 4 * DAY, ["Booked", "InTransit"]);
      await manager.ok("POST", manager.shipmentUrl(id) + "/container-assignments", { containerId: box.id, startsAtUtc: utc(Date.now() - DAY) });
      const simulation = { scenario: "single-gate-in", seed: ref, startUtc: utc(Date.now() - 2 * HOUR), equipment: box.identifier };
      try {
        // Step 2: with the worker stopped the API still records the receipt durably, and it waits.
        expect((await control("stop-worker")).running).toBe(false);
        const [receipt] = await simulate(simulation);
        await sleep(8_000);
        const waiting = await manager.work(receipt.receiptId);
        expect(waiting).toMatchObject({ state: "Pending", attemptCount: 0 });
        expect(await control("effects", receipt.receiptId)).toMatchObject({ count: 0 });
        expect(await manager.events(id)).toEqual([]);

        // Step 3: a person opens the incident. No alert or ticket is claimed.
        const support = await Actor.open(browser, "alphaSupport", locale), { t } = support;
        const page = await support.workspace(), detail = page.getByTestId("incident-detail"), title = "Tracking queue " + ref;
        const form = page.getByTestId("incident-create");
        await form.getByLabel(t("Incident title")).fill(title);
        await form.getByLabel(t("Service code")).selectOption("tracking_held");
        await form.getByLabel(t("Severity")).selectOption("SEV-3");
        await form.getByRole("button", { name: t("Create incident"), exact: true }).click();
        let version = 1;
        const state = page.getByTestId("incident-state");
        await expect(state).toContainText(`${t("Version")}: 1`);
        const act = async click => { await click(); version += 1; await expect(state).toContainText(`${t("Version")}: ${version}`); };
        const move = async to => { await act(() => page.getByTestId("move-" + to).click()); await expect(state).toContainText(t(to)); };
        await move("Triage");
        await act(() => detail.getByRole("button", { name: t("Assign"), exact: true }).click());
        await move("Investigating");

        // Step 4: the processing lag comes from the product queue, and the note ties it to the receipt.
        const lagSeconds = Math.round((Date.now() - Date.parse(waiting.updatedAtUtc)) / 1_000);
        expect(lagSeconds).toBeGreaterThanOrEqual(8);
        await detail.getByLabel(t("Investigation note")).fill(`Receipt ${receipt.receiptId} pending for ${lagSeconds} seconds`);
        await act(() => detail.getByRole("button", { name: t("Add note"), exact: true }).click());

        // Steps 5 and 6: restore, then exactly one business effect, also after a replay.
        expect((await control("start-worker")).running).toBe(true);
        await manager.waitForWork(receipt.receiptId, "Processed");
        expect((await control("worker-log")).lines.some(x => x.includes("Tracking worker disposition"))).toBe(true);
        const [replay] = await simulate(simulation);
        expect(replay).toMatchObject({ receiptId: receipt.receiptId, duplicate: true });
        await sleep(6_000); // three polling intervals
        expect(await control("effects", receipt.receiptId)).toMatchObject({ count: 1 });
        expect((await manager.events(id)).map(x => x.receiptId)).toEqual([receipt.receiptId]);

        // Step 7: the root cause is recorded, but recovery of this service cannot be verified, so it stays open.
        await move("Mitigated");
        await act(() => detail.getByRole("button", { name: t("Record observation"), exact: true }).click());
        await move("Monitoring");
        await detail.getByLabel(t("Root cause code")).fill("worker_stopped");
        await act(() => page.getByTestId("record-root-cause").click());
        await expect(page.getByTestId("incident-root-cause")).toContainText("worker_stopped");
        await expect(page.getByTestId("recovery-limitation")).toBeVisible();
        for (const absent of ["verify-recovery", "move-Resolved", "move-Closed"]) await expect(page.getByTestId(absent)).toHaveCount(0);
        const incidents = await support.ok("GET", orgUrl(alpha) + "/incidents");
        const incident = incidents.items.find(x => x.title === title);
        const refused = await support.call("POST", `${orgUrl(alpha)}/incidents/${incident.id}/recovery`,
          { expectedVersion: version, rootCauseCode: "worker_stopped" }, { "X-HarborOps-Operation-Id": randomUUID() });
        expect(refused.status()).toBe(409);
        expect((await refused.json()).code).toBe("recovery_unsupported");
        await expect(page.getByTestId("incident-history").getByRole("listitem")).toHaveCount(version);
        await support.close();
      } finally {
        await control("start-worker");
      }
      await manager.close();
    });
  });
}
