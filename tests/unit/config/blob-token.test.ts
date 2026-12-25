import { afterEach, describe, expect, it, vi } from "vitest";

// Which Blob stores are trusted depends on BLOB_READ_WRITE_TOKEN when the modules load, so each
// case sets it and loads the modules afresh.
async function load(token: string) {
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", token);
  vi.resetModules();
  const blob = await import("@/config/blob");
  // next.config.ts sits at the repository root, outside src/, so the @/ alias cannot reach it.
  const { default: nextConfig } = await import("../../../next.config");
  const rules = (await nextConfig.headers?.()) ?? [];
  const csp =
    rules
      .find((r) => r.source === "/:path*")
      ?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
  return { blob, csp, patterns: nextConfig.images?.remotePatterns ?? [] };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("trusted Blob stores", () => {
  it("are only production when no token is set", async () => {
    const { blob, csp, patterns } = await load("");
    expect(blob.BLOB_STORE_HOSTS).toEqual([blob.BLOB_STORE_HOST]);
    expect(csp).not.toContain("devstore123");
    expect(patterns).toHaveLength(2);
  });

  it("add the token's own store, in the URL checks, the CSP and the image optimizer", async () => {
    const { blob, csp, patterns } = await load("vercel_blob_rw_DevStore123_secretPart");
    const dev = "devstore123.public.blob.vercel-storage.com";
    expect(blob.BLOB_STORE_HOSTS).toEqual([blob.BLOB_STORE_HOST, dev]);
    expect(blob.isSiteBlobUrl(`https://${dev}/blog/a.png`, "blog")).toBe(true);
    expect(blob.isSiteBlobUrl(`https://${blob.BLOB_STORE_HOST}/blog/a.png`, "blog")).toBe(true);
    expect(csp).toContain(`https://${dev}/blog/ https://${dev}/clients/`);
    expect(patterns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ hostname: dev, pathname: "/blog/**" }),
        expect.objectContaining({ hostname: dev, pathname: "/clients/**" }),
      ]),
    );
    // Only the store id reaches the headers, never the token's secret part.
    expect(csp).not.toContain("secretPart");
  });

  it("stay production only for a token that isn't a read-write token", async () => {
    const { blob } = await load("not_a_real_token");
    expect(blob.BLOB_STORE_HOSTS).toEqual([blob.BLOB_STORE_HOST]);
  });
});
