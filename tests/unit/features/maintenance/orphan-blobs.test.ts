import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbError } from "@/lib/errors";

const blob = vi.hoisted(() => ({ list: vi.fn(), del: vi.fn() }));
const findReferencedUploadIds = vi.hoisted(() => vi.fn());
const env = vi.hoisted(() => ({
  BLOB_READ_WRITE_TOKEN: "test-blob-token" as string | undefined,
  VERCEL_ENV: "production" as string | undefined,
}));
vi.mock("@vercel/blob", () => blob);
vi.mock("@/features/maintenance/blob-references", () => ({ findReferencedUploadIds }));
vi.mock("@/config/env", () => ({ env }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { blobDeletionEnabled, sweepOrphanBlobs, uploadId } =
  await import("@/features/maintenance/orphan-blobs");

const STORE = "https://store.public.blob.vercel-storage.com";
const now = new Date("2026-12-23T03:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

function upload(pathname: string, uploadedAt: Date) {
  return {
    url: `${STORE}/${pathname}`,
    downloadUrl: `${STORE}/${pathname}?download=1`,
    pathname,
    size: 1000,
    uploadedAt,
    etag: "etag",
  };
}

/** An upload the database mentions that is not in the store (for example under another folder). */
const ELSEWHERE = "99999999-0000-4000-8000-000000000999";

const inUse = upload("blog/aaaaaaaa-0000-4000-8000-000000000001.jpg", daysAgo(30));
const abandoned = upload("blog/bbbbbbbb-0000-4000-8000-000000000002.png", daysAgo(30));
const recent = upload("clients/cccccccc-0000-4000-8000-000000000003.webp", daysAgo(2));
const oldLogo = upload("clients/dddddddd-0000-4000-8000-000000000004.png", daysAgo(9));

function storeWith(...uploads: ReturnType<typeof upload>[]) {
  blob.list.mockImplementation(async ({ prefix }: { prefix: string }) => ({
    blobs: uploads.filter((item) => item.pathname.startsWith(prefix)),
    hasMore: false,
  }));
}

beforeEach(() => {
  env.BLOB_READ_WRITE_TOKEN = "test-blob-token";
  env.VERCEL_ENV = "production";
  blob.del.mockResolvedValue(undefined);
  storeWith(inUse, abandoned, recent, oldLogo);
  // The database mentions the in-use cover and the client logo.
  findReferencedUploadIds.mockResolvedValue({
    ok: true,
    data: new Set([
      "aaaaaaaa-0000-4000-8000-000000000001",
      "dddddddd-0000-4000-8000-000000000004",
      "ffffffff-0000-4000-8000-000000000099",
    ]),
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("sweepOrphanBlobs", () => {
  it("never deletes a blob whose name appears in the database", async () => {
    const result = await sweepOrphanBlobs(now, true);

    expect(result).toEqual({
      ok: true,
      data: { mode: "delete", candidates: 3, orphans: [abandoned.pathname], deleted: 1 },
    });
    expect(blob.del).toHaveBeenCalledTimes(1);
    expect(blob.del).toHaveBeenCalledWith([abandoned.url]);
    const deleted = blob.del.mock.calls.flatMap(([urls]) => urls as string[]);
    expect(deleted).not.toContain(inUse.url);
    expect(deleted).not.toContain(oldLogo.url);
  });

  it("only lists orphans unless deletion is switched on", async () => {
    const result = await sweepOrphanBlobs(now, false);
    expect(result.ok && result.data).toMatchObject({
      mode: "report",
      orphans: [abandoned.pathname],
      deleted: 0,
    });
    expect(blob.del).not.toHaveBeenCalled();
  });

  it("leaves uploads younger than 7 days alone, even unreferenced", async () => {
    findReferencedUploadIds.mockResolvedValue({ ok: true, data: new Set([ELSEWHERE]) });
    const result = await sweepOrphanBlobs(now, true);
    const deleted = blob.del.mock.calls.flatMap(([urls]) => urls as string[]);
    expect(deleted).not.toContain(recent.url);
    expect(result.ok && result.data?.candidates).toBe(3);
  });

  it("only looks under blog/ and clients/", async () => {
    blob.list.mockImplementation(async () => ({
      blobs: [upload("team/eeeeeeee-0000-4000-8000-000000000005.jpg", daysAgo(90))],
      hasMore: false,
    }));
    findReferencedUploadIds.mockResolvedValue({ ok: true, data: new Set([ELSEWHERE]) });
    const result = await sweepOrphanBlobs(now, true);
    expect(result.ok && result.data).toMatchObject({ candidates: 0, deleted: 0 });
    expect(blob.list.mock.calls.map(([options]) => options.prefix)).toEqual(["blog/", "clients/"]);
    expect(blob.del).not.toHaveBeenCalled();
  });

  it("never sweeps a file that the upload routes did not name", async () => {
    storeWith(upload("clients/logo-final.png", daysAgo(90)), abandoned);
    findReferencedUploadIds.mockResolvedValue({ ok: true, data: new Set([ELSEWHERE]) });
    const result = await sweepOrphanBlobs(now, true);
    expect(result.ok && result.data).toMatchObject({ candidates: 1, deleted: 1 });
    expect(blob.del).toHaveBeenCalledWith([abandoned.url]);
  });

  it("deletes nothing when the database mentions no upload at all", async () => {
    // A migrated but empty database (a restore or a branch swap) would make every image look unused.
    findReferencedUploadIds.mockResolvedValue({ ok: true, data: new Set() });
    const result = await sweepOrphanBlobs(now, true);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("INTERNAL");
    expect(blob.del).not.toHaveBeenCalled();
  });

  it("deletes nothing when the database check fails", async () => {
    findReferencedUploadIds.mockResolvedValue({ ok: false, error: dbError(new Error("down")) });
    const result = await sweepOrphanBlobs(now, true);
    expect(result.ok).toBe(false);
    expect(blob.del).not.toHaveBeenCalled();
  });

  it("deletes at most 50 blobs in one run", async () => {
    storeWith(
      ...Array.from({ length: 60 }, (_, index) =>
        upload(
          `blog/${String(index).padStart(8, "0")}-0000-4000-8000-000000000000.jpg`,
          daysAgo(10),
        ),
      ),
    );
    findReferencedUploadIds.mockResolvedValue({ ok: true, data: new Set([ELSEWHERE]) });
    const result = await sweepOrphanBlobs(now, true);
    expect(result.ok && result.data).toMatchObject({ candidates: 60, deleted: 50 });
    expect(blob.del.mock.calls[0][0]).toHaveLength(50);
  });

  it("follows the listing across pages", async () => {
    blob.list.mockImplementation(async ({ prefix, cursor }: { prefix: string; cursor?: string }) =>
      prefix === "blog/" && !cursor
        ? { blobs: [inUse], hasMore: true, cursor: "page-2" }
        : prefix === "blog/"
          ? { blobs: [abandoned], hasMore: false }
          : { blobs: [], hasMore: false },
    );
    const result = await sweepOrphanBlobs(now, true);
    expect(result.ok && result.data).toMatchObject({
      candidates: 2,
      orphans: [abandoned.pathname],
    });
  });

  it("does nothing without a Blob token", async () => {
    env.BLOB_READ_WRITE_TOKEN = undefined;
    expect(await sweepOrphanBlobs(now, true)).toEqual({ ok: true, data: null });
    expect(blob.list).not.toHaveBeenCalled();
  });
});

describe("blobDeletionEnabled", () => {
  it("needs BLOB_CLEANUP_DELETE=1 on the production deployment", () => {
    vi.stubEnv("BLOB_CLEANUP_DELETE", "1");
    expect(blobDeletionEnabled()).toBe(true);
    env.VERCEL_ENV = "preview";
    expect(blobDeletionEnabled()).toBe(false);
    env.VERCEL_ENV = undefined;
    expect(blobDeletionEnabled()).toBe(false);
    env.VERCEL_ENV = "production";
    vi.stubEnv("BLOB_CLEANUP_DELETE", "true");
    expect(blobDeletionEnabled()).toBe(false);
    vi.stubEnv("BLOB_CLEANUP_DELETE", "");
    expect(blobDeletionEnabled()).toBe(false);
  });
});

describe("uploadId", () => {
  it("reads the UUID of a file the upload routes stored, and nothing else", () => {
    expect(uploadId("blog/AAAAAAAA-0000-4000-8000-000000000001.JPG")).toBe(
      "aaaaaaaa-0000-4000-8000-000000000001",
    );
    expect(uploadId("clients/my logo.png")).toBeNull();
    expect(uploadId("blog/aaaaaaaa-0000-4000-8000-000000000001")).toBeNull();
    expect(uploadId("blog/aaaaaaaa-0000-4000-8000-000000000001.jpg.bak")).toBeNull();
  });
});
