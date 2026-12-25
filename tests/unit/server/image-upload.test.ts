import { afterEach, describe, expect, it, vi } from "vitest";
import type * as EnvModule from "@/config/env";

const put = vi.hoisted(() => vi.fn());
const del = vi.hoisted(() => vi.fn(async () => undefined));
const getAdmin = vi.hoisted(() => vi.fn());
const blobToken = vi.hoisted(() => ({
  value: "vercel_blob_rw_teststore_secret" as string | undefined,
}));

vi.mock("@vercel/blob", () => ({ del, put }));
vi.mock("@/features/admin/auth", () => ({ getAdmin }));
vi.mock("@/config/env", async (importOriginal) => {
  const { env } = await importOriginal<typeof EnvModule>();
  return {
    env: new Proxy(env, {
      get: (target, key) =>
        key === "BLOB_READ_WRITE_TOKEN" ? blobToken.value : Reflect.get(target, key),
    }),
  };
});

const { sniffImageType, uploadImage } = await import("@/server/image-upload");

// The store the mocked token belongs to ("vercel_blob_rw_teststore_..."), trusted next to production.
const TOKEN_STORE = "teststore.public.blob.vercel-storage.com";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 0x10];
const WEBP = [0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
const SVG = [
  ...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
];

function upload(bytes: number[], type: string, origin: string | null = "http://localhost:3000") {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], "picture", { type }));
  return new Request("http://localhost:3000/api/v1/blog/upload", {
    method: "POST",
    body: form,
    headers: origin ? { origin } : {},
  });
}

afterEach(() => {
  put.mockReset();
  del.mockClear();
  getAdmin.mockReset();
  blobToken.value = "vercel_blob_rw_teststore_secret";
});

describe("sniffImageType", () => {
  it("recognises JPEG, PNG and WebP by their first bytes", () => {
    expect(sniffImageType(new Uint8Array(JPEG))?.contentType).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array(PNG))?.contentType).toBe("image/png");
    expect(sniffImageType(new Uint8Array(WEBP))?.contentType).toBe("image/webp");
  });

  it("rejects SVG, HTML, truncated files and anything else", () => {
    expect(sniffImageType(new Uint8Array(SVG))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffImageType(new Uint8Array(PNG.slice(0, 4)))).toBeNull();
    expect(sniffImageType(new Uint8Array(WEBP.slice(0, 10)))).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });
});

describe("uploadImage", () => {
  it("stores the file under the folder with the type its bytes show, not the one sent", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    put.mockResolvedValue({ url: `https://${TOKEN_STORE}/blog/x.png` });

    const response = await uploadImage(upload(PNG, "image/svg+xml"), "blog");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      url: `https://${TOKEN_STORE}/blog/x.png`,
    });
    const [name, , options] = put.mock.calls[0] as [string, unknown, { contentType: string }];
    expect(name).toMatch(/^blog\/[0-9a-f-]{36}\.png$/);
    expect(options).toMatchObject({ access: "public", contentType: "image/png" });
  });

  it("refuses an SVG (or anything that isn't JPEG, PNG or WebP), whatever its declared type", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    const response = await uploadImage(upload(SVG, "image/png"), "clients");
    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({ error: "Only JPEG, PNG and WebP images are allowed" });
    expect(put).not.toHaveBeenCalled();
  });

  it("refuses requests from other sites and from people who aren't signed in", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    expect(
      (await uploadImage(upload(PNG, "image/png", "https://evil.example"), "blog")).status,
    ).toBe(403);
    expect((await uploadImage(upload(PNG, "image/png", null), "blog")).status).toBe(403);

    getAdmin.mockResolvedValue(null);
    expect((await uploadImage(upload(PNG, "image/png"), "blog")).status).toBe(401);
    expect(put).not.toHaveBeenCalled();
  });

  it("answers in JSON when the Blob store or the session check fails", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    put.mockRejectedValue(new Error("Blob is down"));
    const stored = await uploadImage(upload(JPEG, "image/jpeg"), "blog");
    expect(stored.status).toBe(502);
    expect(await stored.json()).toEqual({
      error: "Could not store the image. Try again in a minute.",
    });

    getAdmin.mockRejectedValue(new Error("database is down"));
    const session = await uploadImage(upload(JPEG, "image/jpeg"), "blog");
    expect(session.status).toBe(503);
    expect(session.headers.get("content-type")).toContain("application/json");
  });

  it("removes the file and says so when the token writes to a store this site doesn't trust", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    put.mockResolvedValue({ url: "https://elsewhere.public.blob.vercel-storage.com/blog/x.png" });
    const response = await uploadImage(upload(PNG, "image/png"), "blog");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "The image store is not set up for this site. Check BLOB_READ_WRITE_TOKEN and BLOB_STORE_ID.",
    });
    expect(del).toHaveBeenCalledWith("https://elsewhere.public.blob.vercel-storage.com/blog/x.png");
  });

  it("refuses empty files and files over 4 MB, before storing anything", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    expect((await uploadImage(upload([], "image/png"), "blog")).status).toBe(400);

    const big = [...PNG, ...new Array<number>(4 * 1024 * 1024).fill(0)];
    const tooBig = await uploadImage(upload(big, "image/png"), "blog");
    expect(tooBig.status).toBe(413);
    expect(await tooBig.json()).toEqual({ error: "Image must be 4 MB or smaller" });

    // A declared body far over the limit is refused before the body is read.
    const declared = new Request("http://localhost:3000/api/v1/blog/upload", {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-length": String(50 * 1024 * 1024) },
      body: "x",
    });
    const formData = vi.spyOn(declared, "formData");
    expect((await uploadImage(declared, "blog")).status).toBe(413);
    expect(formData).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("says so when the Blob store isn't configured", async () => {
    getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
    blobToken.value = undefined;
    expect((await uploadImage(upload(PNG, "image/png"), "blog")).status).toBe(503);
  });
});
