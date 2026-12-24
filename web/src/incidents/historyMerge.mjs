// Merges an older history page into what is already shown. A list requested without a cursor returns
// its newest entries again, possibly including entries added since, so the result is deduplicated by
// identifier and ordered oldest first instead of relying on which page an entry arrived in.
export function mergeHistory(page, current, position) {
  const byId = new Map();
  for (const entry of [...page, ...current]) byId.set(entry.id, entry);
  return [...byId.values()].sort((a, b) => position(a) - position(b));
}
