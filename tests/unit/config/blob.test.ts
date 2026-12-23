import { describe, expect, it } from "vitest";
import { BLOB_STORE_HOST, isSiteBlobUrl } from "@/config/blob";
import { isBlogBlobUrl } from "@/features/blog/blob";
import { isClientBlobUrl } from "@/features/clients/blob";
import { clientWriteSchema } from "@/features/clients/schema";

const ours = (path: string) => `https://${BLOB_STORE_HOST}${path}`;

describe("isSiteBlobUrl", () => {
  it("accepts files in this site's store, in an upload folder", () => {
    expect(isSiteBlobUrl(ours("/blog/a.png"))).toBe(true);
    expect(isSiteBlobUrl(ours("/clients/b.webp"))).toBe(true);
    expect(isSiteBlobUrl(ours("/blog/a.png"), "blog")).toBe(true);
    expect(isSiteBlobUrl(ours("/clients/b.webp"), "blog")).toBe(false);
  });

  it("rejects anyone else's store, even on the same Blob domain", () => {
    expect(isSiteBlobUrl("https://someoneelse.public.blob.vercel-storage.com/blog/a.png")).toBe(
      false,
    );
    expect(isSiteBlobUrl(`https://${BLOB_STORE_HOST}.evil.example/blog/a.png`)).toBe(false);
    expect(isSiteBlobUrl("https://example.com/blog/a.png")).toBe(false);
  });

  it("rejects other folders, other schemes, ports, credentials and junk", () => {
    expect(isSiteBlobUrl(ours("/other/a.png"))).toBe(false);
    expect(isSiteBlobUrl(ours("/blogx/a.png"))).toBe(false);
    expect(isSiteBlobUrl(ours("/blog/../other/a.png"))).toBe(false);
    expect(isSiteBlobUrl(ours("/blog/%2e%2e/other/a.png"))).toBe(false);
    expect(isSiteBlobUrl(`http://${BLOB_STORE_HOST}/blog/a.png`)).toBe(false);
    expect(isSiteBlobUrl(`https://${BLOB_STORE_HOST}:8443/blog/a.png`)).toBe(false);
    expect(isSiteBlobUrl(`https://user:pass@${BLOB_STORE_HOST}/blog/a.png`)).toBe(false);
    expect(isSiteBlobUrl("not a url")).toBe(false);
  });
});

describe("feature helpers", () => {
  it("keep blog and client images to their own folders", () => {
    expect(isBlogBlobUrl(ours("/blog/a.png"))).toBe(true);
    expect(isBlogBlobUrl(ours("/clients/a.png"))).toBe(false);
    expect(isClientBlobUrl(ours("/clients/a.png"))).toBe(true);
    expect(isClientBlobUrl(ours("/blog/a.png"))).toBe(false);
  });
});

describe("client logo and cover", () => {
  it("accept only images uploaded through the admin", () => {
    expect(clientWriteSchema.safeParse({ logoUrl: ours("/clients/logo.png") }).success).toBe(true);
    expect(clientWriteSchema.safeParse({ logoUrl: null }).success).toBe(true);
    for (const url of [
      "https://example.com/logo.png",
      "https://example.com/logo.svg",
      ours("/blog/x.png"),
    ]) {
      expect(clientWriteSchema.safeParse({ logoUrl: url }).success, url).toBe(false);
      expect(clientWriteSchema.safeParse({ coverImageUrl: url }).success, url).toBe(false);
    }
  });
});
