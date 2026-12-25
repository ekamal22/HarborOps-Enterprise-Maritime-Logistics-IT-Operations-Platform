import type { ReactNode } from "react";
import { useI18n } from "../i18n/useI18n";
import { followSection, sectionAnchor } from "./SectionNavigation";

// The place of one module on the page: a link target below the fixed header and a way back.
export default function WorkspaceSection({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useI18n();
  return <div id={sectionAnchor(id)} data-section={id} className="min-w-0">
    {children}
    <p className="mt-3 text-right text-xs">
      <a href="#section-list" onClick={event => followSection(event, "section-list")}
        className="text-cyan-300 underline underline-offset-2">{t("Back to section list")}</a>
    </p>
  </div>;
}
