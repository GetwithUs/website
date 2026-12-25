type Ordered = { id: string; displayOrder: number };

/**
 * The display_order writes that swap two clients in a list already in display order and number
 * every client 0, 1, 2... from the top. Renumbering is what lets a swap work when clients share a
 * number (every new client starts at 0). Only rows whose number changes are listed. Null when
 * either id is not in the list.
 */
export function swapAndRenumber(ordered: Ordered[], id: string, otherId: string): Ordered[] | null {
  const a = ordered.findIndex((row) => row.id === id);
  const b = ordered.findIndex((row) => row.id === otherId);
  const first = ordered[a];
  const second = ordered[b];
  if (!first || !second) return null;
  const next = [...ordered];
  next[a] = second;
  next[b] = first;
  return next.flatMap((row, position) =>
    row.displayOrder === position ? [] : [{ id: row.id, displayOrder: position }],
  );
}

/**
 * The display_order writes that move one client to a position (0 is first, clamped to the list)
 * in a list already in display order, numbering every client 0, 1, 2... from the top. This is
 * what a number typed in the client form means, so it never ties with the renumbered clients.
 * Only rows whose number changes are listed. Null when the id is not in the list.
 */
export function moveToPosition(ordered: Ordered[], id: string, position: number): Ordered[] | null {
  const moving = ordered.find((row) => row.id === id);
  if (!moving) return null;
  const rest = ordered.filter((row) => row.id !== id);
  const at = Math.max(0, Math.min(Math.trunc(position), rest.length));
  const next = [...rest.slice(0, at), moving, ...rest.slice(at)];
  return next.flatMap((row, index) =>
    row.displayOrder === index ? [] : [{ id: row.id, displayOrder: index }],
  );
}

/**
 * The display_order writes that number a list already in display order 0, 1, 2... with no gaps or
 * ties, keeping the order (after a delete, or for data numbered some other way). Only rows whose
 * number changes are listed.
 */
export function renumber(ordered: Ordered[]): Ordered[] {
  return ordered.flatMap((row, index) =>
    row.displayOrder === index ? [] : [{ id: row.id, displayOrder: index }],
  );
}
