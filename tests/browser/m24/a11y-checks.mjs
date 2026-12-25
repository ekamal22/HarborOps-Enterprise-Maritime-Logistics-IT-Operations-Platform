// Project owned automated accessibility checks. They cover what a script can decide for certain and do not
// replace the manual screen reader and zoom pass of M24-04. Every rule has a failing control in
// checker-controls.spec.mjs. inspectPage runs inside the page and must stay self contained.
export function inspectPage(expectedLanguage) {
  const findings = [];
  const describe = el => {
    const id = el.id ? "#" + el.id : "", test = el.getAttribute("data-testid");
    return el.tagName.toLowerCase() + id + (test ? `[data-testid=${test}]` : "") +
      " " + JSON.stringify((el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60));
  };
  const report = (rule, el, detail = "") => findings.push({ rule, target: typeof el === "string" ? el : describe(el), detail });
  const visible = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true });
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const shown = selector => all(selector).filter(visible);

  // Page language and title
  if (document.documentElement.lang !== expectedLanguage) report("language", "html", `lang is ${document.documentElement.lang || "missing"}`);
  if (!document.title.trim()) report("title", "head");

  // Landmarks and headings
  if (shown("main,[role=main]").length !== 1) report("one-main", "page", `${shown("main,[role=main]").length} found`);
  const headings = shown("h1,h2,h3,h4,h5,h6");
  if (headings.filter(x => x.tagName === "H1").length !== 1) report("one-h1", "page");
  headings.forEach((heading, index) => {
    if (!heading.textContent.trim()) report("empty-heading", heading);
    const level = Number(heading.tagName[1]), before = index ? Number(headings[index - 1].tagName[1]) : 0;
    if (level > before + 1) report("heading-order", heading, `level ${level} follows level ${before}`);
  });

  // Identifiers and references
  const ids = new Map();
  for (const el of all("[id]")) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
  for (const [id, count] of ids) if (count > 1) report("duplicate-id", "#" + id, `${count} elements`);
  for (const attribute of ["aria-labelledby", "aria-describedby", "aria-controls", "aria-errormessage"])
    for (const el of all(`[${attribute}]`))
      for (const id of el.getAttribute(attribute).split(/\s+/).filter(Boolean))
        if (!ids.has(id)) report("broken-reference", el, `${attribute}=${id}`);
  for (const label of all("label[for]")) if (!ids.has(label.htmlFor)) report("broken-reference", label, "for=" + label.htmlFor);
  for (const el of all("[tabindex]")) if (el.tabIndex > 0) report("positive-tabindex", el);

  // Accessible names. A placeholder is not a name.
  const text = el => (el?.textContent ?? "").trim();
  const name = el => {
    const referenced = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map(id => text(document.getElementById(id))).join(" ").trim();
    if (referenced) return referenced;
    const own = (el.getAttribute("aria-label") ?? "").trim();
    if (own) return own;
    if (el.labels?.length) {
      const labelled = [...el.labels].map(label => {
        const copy = label.cloneNode(true);
        copy.querySelectorAll("select,input,textarea").forEach(x => x.remove());
        return text(copy);
      }).join(" ").trim();
      if (labelled) return labelled;
    }
    if (["BUTTON", "A", "SUMMARY"].includes(el.tagName) || el.hasAttribute("role"))
      return text(el) || all("img[alt],svg[aria-label]", el).map(x => x.getAttribute("alt") || x.getAttribute("aria-label")).join(" ").trim() || el.title.trim();
    return (el.title ?? "").trim();
  };
  const controls = shown("a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[role=checkbox]");
  for (const el of controls) if (!name(el)) report("control-name", el);
  for (const el of shown("img:not([alt]),[role=img]:not([aria-label]):not([aria-labelledby])")) report("image-name", el);
  for (const el of shown("[role=alert],[role=status]")) if (!text(el)) report("empty-announcement", el);

  // Lists and tables
  for (const el of shown("ul,ol")) for (const child of el.children) if (!["LI", "SCRIPT", "TEMPLATE"].includes(child.tagName)) report("list-structure", el, child.tagName);
  for (const el of shown("li")) if (!el.parentElement.matches("ul,ol,menu,[role=list]")) report("list-structure", el);
  for (const el of shown("table")) if (!el.querySelector("th")) report("table-headers", el);

  // Text contrast, WCAG 1.4.3. Disabled controls are exempt.
  const parse = value => {
    const canvas = parse.canvas ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const parts = value.match(/^rgba?\(([^)]+)\)$/)?.[1].split(/[\s,/]+/).map(Number);
    if (parts) return [parts[0], parts[1], parts[2], parts[3] ?? 1];
    canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = value; canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, bottom) => [0, 1, 2].map(i => top[i] * top[3] + bottom[i] * (1 - top[3])).concat(1);
  const background = el => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const colour = parse(getComputedStyle(node).backgroundColor);
      if (colour[3] > 0) layers.push(colour);
      if (colour[3] === 1) break;
    }
    return layers.reverse().reduce((below, layer) => over(layer, below), [255, 255, 255, 1]);
  };
  const luminance = colour => colour.slice(0, 3).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const contrast = (el, colour, note) => {
    const style = getComputedStyle(el), size = parseFloat(style.fontSize), below = background(el);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700), needed = large ? 3 : 4.5;
    const value = ratio(over(parse(colour), below), below);
    if (value < needed) report("text-contrast", el, `${value.toFixed(2)}:1 needs ${needed}:1${note}`);
  };
  const measured = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (!walker.currentNode.data.trim() || measured.has(el) || !visible(el) || el.closest("option,script,style,:disabled,[aria-disabled=true],[aria-hidden=true]")) continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 1 || box.height <= 1) continue; // text for screen readers only
    measured.add(el);
    contrast(el, getComputedStyle(el).color, "");
  }
  for (const el of shown("input:not([type=hidden]),textarea,select").filter(x => !x.disabled)) {
    contrast(el, getComputedStyle(el).color, " (value)");
    if (el.placeholder && !el.value) contrast(el, getComputedStyle(el, "::placeholder").color, " (placeholder)");
  }

  // Target size, WCAG 2.5.8: 24 by 24 CSS pixels, or a 24 pixel circle that meets no other target.
  const boxes = controls.map(el => {
    const source = el.labels?.[0]?.contains(el) && ["checkbox", "radio"].includes(el.type) ? el.labels[0] : el;
    return { el, box: source.getBoundingClientRect() };
  });
  for (const { el, box } of boxes) {
    if (box.width >= 24 && box.height >= 24) continue;
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const crowded = boxes.some(other => other.el !== el && !other.el.contains(el) && !el.contains(other.el) &&
      Math.hypot(Math.max(other.box.left - x, 0, x - other.box.right), Math.max(other.box.top - y, 0, y - other.box.bottom)) < 12);
    if (crowded) report("target-size", el, `${Math.round(box.width)}x${Math.round(box.height)}`);
  }
  return findings;
}

// Content must fit a 320 pixel wide viewport, also with the text spacing of WCAG 1.4.12.
export async function reflowFindings(page) {
  const before = page.viewportSize(), findings = [];
  try {
    for (const [width, spacing] of [[640, false], [320, false], [320, true]]) {
      await page.setViewportSize({ width, height: 800 });
      findings.push(...await page.evaluate(spaced => {
        if (spaced) {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync("*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}");
          sheet.m24 = true;
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        }
        const limit = document.documentElement.clientWidth, result = [];
        if (document.documentElement.scrollWidth > limit) {
          const scrolls = el => { for (let p = el.parentElement; p; p = p.parentElement) if (["auto", "scroll"].includes(getComputedStyle(p).overflowX)) return true; return false; };
          const wide = [...document.querySelectorAll("body *")].filter(el => el.getBoundingClientRect().right > limit + 1 && !scrolls(el)).at(-1);
          result.push({ rule: "reflow", target: wide ? wide.tagName.toLowerCase() + " " + JSON.stringify(wide.textContent.trim().slice(0, 60)) : "page",
            detail: `content is ${document.documentElement.scrollWidth} wide at ${limit}${spaced ? " with text spacing" : ""}` });
        }
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(x => !x.m24);
        return result;
      }, spacing));
    }
  } finally { await page.setViewportSize(before); }
  return findings;
}

// Tabs once through the page. Every enabled control must be reached in a visible state with a visible focus
// indicator, must not be hidden behind the sticky header, and must let focus leave again.
export async function keyboardFindings(page) {
  const total = await page.evaluate(() => {
    document.activeElement?.blur?.();
    window.scrollTo(0, 0);
    const selector = "a[href],button,input:not([type=hidden]),select,textarea,summary,[tabindex]";
    const style = el => { const s = getComputedStyle(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join("|"); };
    const targets = [...document.querySelectorAll(selector)].filter(el => !el.disabled && el.tabIndex >= 0 &&
      el.checkVisibility({ visibilityProperty: true }));
    window.m24Focus = { targets, resting: new Map(targets.map(el => [el, style(el)])), style, reached: new Set(), findings: [], last: null, stuck: 0 };
    return targets.length;
  });
  for (let press = 0; press < total * 3 + 20; press++) {
    await page.keyboard.press("Tab");
    const done = await page.evaluate(() => {
      const state = window.m24Focus, el = document.activeElement;
      const label = node => node.tagName.toLowerCase() + " " + JSON.stringify((node.getAttribute("aria-label") || node.labels?.[0]?.textContent || node.textContent || "").trim().slice(0, 60));
      if (!el || el === document.body || el === document.documentElement) return state.reached.size === state.targets.length;
      // Date fields hold several stops of their own, so only a long stay on one control is a trap.
      state.stuck = el === state.last ? state.stuck + 1 : 0;
      state.last = el;
      if (state.stuck > 8) { state.findings.push({ rule: "keyboard-trap", target: label(el), detail: "" }); return true; }
      if (state.reached.has(el)) return state.reached.size === state.targets.length;
      state.reached.add(el);
      const outline = getComputedStyle(el);
      const ring = outline.outlineStyle !== "none" && parseFloat(outline.outlineWidth) > 0;
      if (!ring && state.resting.get(el) === state.style(el)) state.findings.push({ rule: "focus-visible", target: label(el), detail: "no change on focus" });
      const box = el.getBoundingClientRect();
      const points = [[.5, .5], [.1, .2], [.9, .2], [.1, .8], [.9, .8]].map(([x, y]) => document.elementFromPoint(box.left + box.width * x, box.top + box.height * y));
      if (points.every(hit => !hit || !(el.contains(hit) || hit.contains(el)))) state.findings.push({ rule: "focus-obscured", target: label(el), detail: "" });
      return state.reached.size === state.targets.length;
    });
    if (done) break;
  }
  return page.evaluate(() => {
    const { targets, reached, findings } = window.m24Focus;
    delete window.m24Focus;
    return [...findings, ...targets.filter(el => !reached.has(el) && el.isConnected).map(el => ({ rule: "keyboard-unreachable",
      target: el.tagName.toLowerCase() + " " + JSON.stringify((el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60)), detail: "" }))];
  });
}

export const summarise = findings => findings.map(x => `${x.rule}: ${x.target}${x.detail ? " (" + x.detail + ")" : ""}`);
