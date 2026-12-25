import { test, expect } from "@playwright/test";
import { inspectPage, keyboardFindings, reflowFindings } from "./a11y-checks.mjs";

// Negative controls: a checker that cannot fail proves nothing. The clean page gives no finding and each seeded
// defect gives exactly its own rule.
const clean = (body = "", head = "<title>Control</title>", lang = "en") => `<!doctype html><html lang="${lang}"><head>${head}
  <style>body{background:#fff;color:#111;font:16px sans-serif}button,input{min-height:28px;min-width:28px;margin:8px}</style></head>
  <body><main><h1>Control page</h1><h2>Section</h2><p>Readable text</p><button>Save</button>
  <label>Name <input></label><ul><li>One</li></ul>${body}</main></body></html>`;
const rules = findings => [...new Set(findings.map(x => x.rule))];

test("the checks accept a clean page", async ({ page }) => {
  await page.setContent(clean());
  expect(await page.evaluate(inspectPage, "en")).toEqual([]);
  expect(await reflowFindings(page)).toEqual([]);
  expect(await keyboardFindings(page)).toEqual([]);
});

for (const [rule, html] of [
  ["language", clean("", "<title>Control</title>", "de")],
  ["title", clean("", "")],
  ["one-main", clean("</main><main>")],
  ["one-h1", clean("<h1>Second</h1>")],
  ["heading-order", clean("<h4>Skipped a level</h4>")],
  ["empty-heading", clean("<h2><span></span>&nbsp;</h2>").replace("&nbsp;", "")],
  ["duplicate-id", clean('<p id="same">a</p><p id="same">b</p>')],
  ["broken-reference", clean('<p aria-describedby="missing">a</p>')],
  ["positive-tabindex", clean('<p tabindex="3">a</p>')],
  ["control-name", clean('<input placeholder="Only a placeholder" style="color:#111">')],
  ["image-name", clean('<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">')],
  ["empty-announcement", clean('<p role="alert" style="height:10px"></p>')],
  ["list-structure", clean("<ul><div>Not an item</div></ul>")],
  ["table-headers", clean("<table><tr><td>Cell</td></tr></table>")],
  ["text-contrast", clean('<p style="color:#999">Too faint</p>')],
  ["target-size", clean('<div style="display:flex"><button style="min-height:0;min-width:0;width:14px;height:14px;margin:0;padding:0" aria-label="a"></button><button style="min-height:0;min-width:0;width:14px;height:14px;margin:0;padding:0" aria-label="b"></button></div>')]
]) test(`the checks detect ${rule}`, async ({ page }) => {
  await page.setContent(html);
  expect(rules(await page.evaluate(inspectPage, "en"))).toEqual([rule]);
});

test("translucent layers are composited before contrast is measured", async ({ page }) => {
  await page.setContent(clean('<div style="background:#000"><div style="background:rgba(255,255,255,.5)"><p style="color:#777">Grey on grey</p></div></div>'));
  expect(rules(await page.evaluate(inspectPage, "en"))).toEqual(["text-contrast"]);
});
test("the reflow check detects fixed width content", async ({ page }) => {
  await page.setContent(clean('<p style="width:500px">Fixed</p>'));
  expect(rules(await reflowFindings(page))).toEqual(["reflow"]);
});
for (const [rule, body] of [
  ["focus-visible", '<button style="outline:none">Silent</button>'],
  ["keyboard-trap", `<button id="trap" onkeydown="if(event.key==='Tab')event.preventDefault()">Trap</button>`],
  ["focus-obscured", '<div style="position:fixed;inset:0;background:#fff;z-index:9"></div>']
]) test(`the keyboard check detects ${rule}`, async ({ page }) => {
  await page.setContent(clean(body));
  expect(rules(await keyboardFindings(page))).toContain(rule);
});
