import { useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { rovingIndex } from "./interaction.mjs";

// A list whose buttons share one tab stop, so that a long list does not have to be tabbed through.
export default function RovingList({ label, className, children }: {
  label?: string; className: string; children: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const active = useRef(0);
  const sync = () => {
    const buttons = [...list.current!.querySelectorAll("button")];
    active.current = Math.min(active.current, Math.max(0, buttons.length - 1));
    buttons.forEach((button, index) => { button.tabIndex = index === active.current ? 0 : -1; });
    return buttons;
  };
  useLayoutEffect(() => { sync(); });
  const onFocus = (event: FocusEvent) => {
    const index = sync().indexOf(event.target as HTMLButtonElement);
    if (index >= 0) { active.current = index; sync(); }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const buttons = sync();
    const next = rovingIndex(event.key, buttons.indexOf(event.target as HTMLButtonElement), buttons.length);
    if (next === null) return;
    event.preventDefault();
    buttons[next].focus();
  };
  return (
    <ul ref={list} className={className} aria-label={label} onFocus={onFocus} onKeyDown={onKeyDown}>
      {children}
    </ul>
  );
}
