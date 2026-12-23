import { describe, expect, it } from "vitest";
import { swapAndRenumber } from "@/features/clients/order";

/** Applies the writes and returns the ids in the new display order (ties keep list order). */
function reorder(
  rows: { id: string; displayOrder: number }[],
  writes: { id: string; displayOrder: number }[],
): string[] {
  const order = new Map(rows.map((row) => [row.id, row.displayOrder]));
  for (const write of writes) order.set(write.id, write.displayOrder);
  return rows
    .map((row, index) => ({ id: row.id, order: order.get(row.id)!, index }))
    .sort((x, y) => x.order - y.order || x.index - y.index)
    .map((row) => row.id);
}

describe("swapAndRenumber", () => {
  it("moves a client up even when every client still has order 0", () => {
    const rows = ["a", "b", "c"].map((id) => ({ id, displayOrder: 0 }));
    const writes = swapAndRenumber(rows, "b", "a");
    // b already has 0, the number it moves to, so only a and c are written.
    expect(writes).toEqual([
      { id: "a", displayOrder: 1 },
      { id: "c", displayOrder: 2 },
    ]);
    // The old +/-1 update left "b" tied with "a" (or clamped at 0), so nothing moved.
    expect(reorder(rows, writes!)).toEqual(["b", "a", "c"]);
  });

  it("swaps with the neighbour and writes only the rows whose number changes", () => {
    const rows = [
      { id: "a", displayOrder: 0 },
      { id: "b", displayOrder: 1 },
      { id: "c", displayOrder: 2 },
      { id: "d", displayOrder: 3 },
    ];
    expect(swapAndRenumber(rows, "c", "d")).toEqual([
      { id: "d", displayOrder: 2 },
      { id: "c", displayOrder: 3 },
    ]);
  });

  it("closes gaps and duplicates left by hand-typed orders", () => {
    const rows = [
      { id: "a", displayOrder: 0 },
      { id: "b", displayOrder: 5 },
      { id: "c", displayOrder: 5 },
      { id: "d", displayOrder: 9 },
    ];
    const writes = swapAndRenumber(rows, "c", "b")!;
    expect(reorder(rows, writes)).toEqual(["a", "c", "b", "d"]);
    expect(writes).toContainEqual({ id: "d", displayOrder: 3 });
  });

  it("swaps two rows a filtered admin view shows side by side, leaving hidden rows in place", () => {
    // The table filtered to published clients shows a and c; b is a hidden draft between them.
    const rows = ["a", "b", "c"].map((id, displayOrder) => ({ id, displayOrder }));
    expect(reorder(rows, swapAndRenumber(rows, "c", "a")!)).toEqual(["c", "b", "a"]);
  });

  it("is null when either client is gone", () => {
    const rows = [{ id: "a", displayOrder: 0 }];
    expect(swapAndRenumber(rows, "a", "x")).toBeNull();
    expect(swapAndRenumber(rows, "x", "a")).toBeNull();
  });
});
