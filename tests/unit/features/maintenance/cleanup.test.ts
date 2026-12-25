import { afterEach, describe, expect, it, vi } from "vitest";
import { internal } from "@/lib/errors";

const deleteUnverifiedLeadsBefore = vi.hoisted(() => vi.fn());
const sweepOrphanBlobs = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());
vi.mock("@/features/leads/repository", () => ({ deleteUnverifiedLeadsBefore }));
vi.mock("@/features/verification/repository", () => ({
  deleteSpentVerificationsBefore: async () => ({ ok: true, data: 5 }),
}));
vi.mock("@/server/rate-limit-store", () => ({
  deleteRateLimitsBefore: async () => ({ ok: true, data: 7 }),
}));
vi.mock("@/features/maintenance/orphan-blobs", () => ({
  blobDeletionEnabled: () => false,
  sweepOrphanBlobs,
}));
vi.mock("@/lib/logger", () => ({ logger: { error: logError, warn: vi.fn(), info: vi.fn() } }));

const { runCleanup } = await import("@/features/maintenance/cleanup");

const now = new Date("2026-12-23T03:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

afterEach(() => {
  vi.clearAllMocks();
});

describe("runCleanup", () => {
  it("keeps unconfirmed leads whose code email failed for 30 days instead of 7", async () => {
    deleteUnverifiedLeadsBefore.mockResolvedValue({ ok: true, data: 2 });
    sweepOrphanBlobs.mockResolvedValue({ ok: true, data: null });
    await runCleanup(now);
    expect(deleteUnverifiedLeadsBefore).toHaveBeenCalledWith(
      new Date(now.getTime() - 7 * DAY),
      new Date(now.getTime() - 30 * DAY),
    );
  });

  it("reports the database cleanup even when the Blob sweep fails", async () => {
    deleteUnverifiedLeadsBefore.mockResolvedValue({ ok: true, data: 2 });
    sweepOrphanBlobs.mockResolvedValue({ ok: false, error: internal(new Error("Blob down")) });
    expect(await runCleanup(now)).toEqual({
      ok: true,
      data: { leads: 2, verifications: 5, rateLimits: 7, orphanBlobs: null },
    });
    expect(sweepOrphanBlobs).toHaveBeenCalledWith(now, false);
    expect(logError).toHaveBeenCalled();
  });
});
