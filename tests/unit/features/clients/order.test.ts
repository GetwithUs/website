import { describe, expect, it } from "vitest";
import { moveToPosition, renumber, swapAndRenumber } from "@/features/clients/order";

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

describe("moveToPosition", () => {
  const numbered = (ids: string[]) => ids.map((id, displayOrder) => ({ id, displayOrder }));

  it("puts a client typed as 0 first instead of tying with the first one", () => {
    const rows = numbered(["a", "b", "c", "d"]);
    const writes = moveToPosition(rows, "d", 0)!;
    expect(reorder(rows, writes)).toEqual(["d", "a", "b", "c"]);
    expect(writes).toEqual([
      { id: "d", displayOrder: 0 },
      { id: "a", displayOrder: 1 },
      { id: "b", displayOrder: 2 },
      { id: "c", displayOrder: 3 },
    ]);
  });

  it("moves a client down to a middle place and shifts the ones it passes", () => {
    const rows = numbered(["a", "b", "c", "d"]);
    expect(reorder(rows, moveToPosition(rows, "a", 2)!)).toEqual(["b", "c", "a", "d"]);
  });

  it("clamps a number past the end to the last place, and numbers ties from all zeros", () => {
    const rows = ["a", "b", "c"].map((id) => ({ id, displayOrder: 0 }));
    const writes = moveToPosition(rows, "a", 99)!;
    expect(reorder(rows, writes)).toEqual(["b", "c", "a"]);
    expect(writes).toContainEqual({ id: "a", displayOrder: 2 });
  });

  it("writes nothing when the client is already in that place, and is null for a missing id", () => {
    const rows = numbered(["a", "b"]);
    expect(moveToPosition(rows, "b", 1)).toEqual([]);
    expect(moveToPosition(rows, "x", 0)).toBeNull();
  });
});

describe("renumber", () => {
  it("closes the gap a delete leaves and keeps the order", () => {
    const rows = [
      { id: "a", displayOrder: 0 },
      { id: "c", displayOrder: 2 },
      { id: "d", displayOrder: 3 },
    ];
    expect(renumber(rows)).toEqual([
      { id: "c", displayOrder: 1 },
      { id: "d", displayOrder: 2 },
    ]);
  });

  it("numbers data seeded from 1 (or all 0) from 0 without changing the order", () => {
    const seeded = ["a", "b", "c"].map((id, index) => ({ id, displayOrder: index + 1 }));
    expect(reorder(seeded, renumber(seeded))).toEqual(["a", "b", "c"]);
    expect(renumber(seeded.map((row, index) => ({ ...row, displayOrder: index })))).toEqual([]);
  });
});
