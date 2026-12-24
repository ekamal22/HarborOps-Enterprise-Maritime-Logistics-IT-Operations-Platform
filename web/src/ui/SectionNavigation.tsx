import { useEffect, useState } from "react";
import { useI18n } from "../i18n/useI18n";

export type SectionItem = { id: string; label: string };
export const sectionAnchor = (id: string) => "section-" + id;

// Links to the modules of the open organization. Every module stays on the page, so following a
// link never unmounts a form or discards a draft; it only moves the view and the keyboard focus.
export default function SectionNavigation({ items }: { items: SectionItem[] }) {
  const { t } = useI18n();
  const [current, setCurrent] = useState("");
  const ids = items.map(item => item.id).join(" ");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const visible = new Set<string>();
    const order = ids.split(" ");
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = entry.target.getAttribute("data-section") ?? "";
        if (entry.isIntersecting) visible.add(id); else visible.delete(id);
      }
      setCurrent(order.find(id => visible.has(id)) ?? "");
    }, { rootMargin: "-20% 0px -60% 0px" });
    for (const id of order) {
      const element = document.getElementById(sectionAnchor(id));
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [ids]);

  function focusHeading(id: string) {
    const heading = document.getElementById(sectionAnchor(id))?.querySelector<HTMLElement>("h4");
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  return <nav id="section-list" aria-label={t("Workspace sections")} data-testid="section-navigation"
    className="mt-4 scroll-mt-28 rounded-lg border border-slate-700 bg-slate-950/60 p-3">
    <ul className="flex flex-wrap gap-2">
      {items.map(item => <li key={item.id}>
        <a href={"#" + sectionAnchor(item.id)} onClick={() => focusHeading(item.id)}
          aria-current={current === item.id ? "location" : undefined}
          className={"block rounded-lg border px-3 py-2 text-sm hover:border-cyan-400 " +
            (current === item.id ? "border-cyan-300 text-cyan-200" : "border-slate-600 text-slate-200")}>
          {t(item.label)}</a>
      </li>)}
    </ul>
  </nav>;
}
