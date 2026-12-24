// The visual vocabulary of the product, described in docs/M23_INTERFACE_SYSTEM.md. Components use
// these names instead of repeating utility classes, so one kind of control looks and behaves the
// same everywhere. Only static class names are used: the content security policy forbids inline
// styles.
const control = "max-w-full rounded-lg text-sm disabled:cursor-not-allowed disabled:opacity-50 ";

export const ui = {
  // Containers
  card: "rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-7",
  module: "mt-6 min-w-0 border-t border-slate-700 pt-5",
  panel: "mt-4 min-w-0 rounded-lg border border-slate-700 p-3 sm:p-4",
  detail: "mt-5 min-w-0 rounded-lg border border-slate-500 p-3 sm:p-4",
  row: "min-w-0 rounded-lg border border-slate-700 p-3 text-sm",
  // Headings: card h2, organization h3, module h4, detail h5, part h6
  h2: "text-xl font-semibold",
  h3: "text-lg font-semibold",
  h4: "text-base font-semibold",
  h5: "text-sm font-semibold",
  h6: "text-sm font-medium",
  bar: "flex flex-wrap items-center justify-between gap-3",
  actions: "flex flex-wrap items-center gap-2",
  filters: "mt-4 flex flex-wrap items-end gap-3",
  // Controls
  primary: control + "bg-cyan-300 px-4 py-2 font-semibold text-slate-950 hover:bg-cyan-200",
  secondary: control + "border border-slate-500 px-3 py-2 hover:border-cyan-400",
  danger: control + "border border-rose-500 px-3 py-2 text-rose-200 hover:border-rose-300",
  tab: control + "px-3 py-2",
  tabOn: "bg-cyan-300 font-semibold text-slate-950",
  tabOff: "border border-slate-500 hover:border-cyan-400",
  input: "mt-1 block w-full min-w-0 rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:cursor-not-allowed disabled:opacity-60",
  label: "block min-w-0 text-sm",
  filter: "block w-full min-w-0 text-sm sm:w-auto sm:min-w-52",
  // Text
  hint: "mt-1 text-xs text-slate-400",
  empty: "mt-3 text-sm text-slate-400",
  loading: "mt-3 text-sm text-slate-300",
  error: "mt-3 text-sm text-rose-300",
  warning: "mt-3 text-sm text-amber-300",
  success: "mt-3 text-sm text-cyan-300",
  notice: "mt-3 rounded-lg border border-amber-700 p-3 text-sm text-amber-200"
} as const;
