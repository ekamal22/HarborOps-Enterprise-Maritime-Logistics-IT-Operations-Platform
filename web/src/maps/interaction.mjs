// Keyboard and pointer decisions of the map, kept free of the document so that they can be tested.

// Each list of the map is one tab stop. Arrow keys, Home and End move between its entries.
export function rovingIndex(key, index, length) {
  if (length < 1) return null;
  switch (key) {
    case "ArrowRight": case "ArrowDown": return (index + 1) % length;
    case "ArrowLeft": case "ArrowUp": return (index - 1 + length) % length;
    case "Home": return 0;
    case "End": return length - 1;
    default: return null;
  }
}

// Plain wheel input belongs to the page. Only the wheel with Ctrl or Command, which is also what a
// trackpad pinch reports, zooms the map.
export function wheelZoomFactor(event) {
  if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return null;
  return event.deltaY > 0 ? 1.25 : 0.8;
}
