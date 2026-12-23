import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime } from "@/lib/dates";

describe("formatDate", () => {
  it("gives the day in India, so a late-evening UTC post shows the next day everywhere", () => {
    // 19:00 UTC is 00:30 the next day in India.
    expect(formatDate(new Date("2026-12-09T19:00:00Z"))).toBe("10 December 2026");
    expect(formatDate("2026-12-09T18:29:00Z")).toBe("9 December 2026");
  });

  it("keeps a date-only string on its own day", () => {
    expect(formatDate("2026-11-06")).toBe("6 November 2026");
    expect(formatDate("2026-01-01")).toBe("1 January 2026");
  });
});

describe("formatDateTime", () => {
  it("labels admin timestamps with their zone", () => {
    expect(formatDateTime(new Date("2026-10-31T14:05:00Z"))).toBe("31 Oct 2026, 14:05 UTC");
  });
});
