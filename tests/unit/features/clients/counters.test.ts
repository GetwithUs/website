import { describe, expect, it } from "vitest";
import { CLIENTS_STATS_MIN } from "@/content/clients";
import { clientCounters } from "@/features/clients/counters";

describe("clientCounters", () => {
  it("shows nothing below the minimum number of clients", () => {
    expect(
      clientCounters({ clientCount: CLIENTS_STATS_MIN - 1, deliveredCount: 3, firstYear: 2026 }),
    ).toEqual([]);
  });

  it("shows exact figures: clients, finished projects and the first project's year", () => {
    expect(clientCounters({ clientCount: 6, deliveredCount: 4, firstYear: 2025 })).toEqual([
      { label: "Clients", value: 6 },
      { label: "Projects delivered", value: 4 },
      { label: "Building since", value: 2025 },
    ]);
  });

  it("leaves out a counter it cannot state truthfully", () => {
    expect(clientCounters({ clientCount: 5, deliveredCount: 0, firstYear: null })).toEqual([
      { label: "Clients", value: 5 },
    ]);
  });
});
