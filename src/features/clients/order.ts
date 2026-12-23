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
