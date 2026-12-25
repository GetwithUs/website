import { afterEach, describe, expect, it, vi } from "vitest";
import { originUrl, productionSettingIssues } from "@/config/env";

describe("originUrl (DEMOS_ORIGIN)", () => {
  it("keeps only the origin of an http(s) address", () => {
    expect(originUrl.parse("http://localhost:3100/")).toBe("http://localhost:3100");
    expect(originUrl.parse("https://demos-blond-pi.vercel.app")).toBe(
      "https://demos-blond-pi.vercel.app",
    );
    expect(originUrl.parse("https://example.com/demos?x=1")).toBe("https://example.com");
  });

  it("rejects addresses without http or https, which would break the rewrite", () => {
    expect(originUrl.safeParse("localhost:3100").success).toBe(false);
    expect(originUrl.safeParse("ftp://example.com").success).toBe(false);
    expect(originUrl.safeParse("example.com").success).toBe(false);
  });
});

describe("productionSettingIssues", () => {
  const live = { VERCEL_ENV: "production", EMAIL_TRANSPORT: "resend" };

  it("accepts the console transport and one Turnstile key outside Vercel production", () => {
    for (const VERCEL_ENV of [undefined, "preview", "development"]) {
      expect(
        productionSettingIssues({
          VERCEL_ENV,
          EMAIL_TRANSPORT: "console",
          TURNSTILE_SECRET_KEY: "secret",
        }),
      ).toEqual([]);
    }
  });

  it("refuses the console transport in Vercel production", () => {
    expect(productionSettingIssues({ ...live, EMAIL_TRANSPORT: "console" })).toEqual([
      expect.objectContaining({ path: "EMAIL_TRANSPORT" }),
    ]);
    expect(productionSettingIssues({ ...live, EMAIL_TRANSPORT: "smtp" })).toEqual([]);
  });

  it("refuses only one Turnstile key in Vercel production, naming the missing one", () => {
    expect(productionSettingIssues({ ...live, TURNSTILE_SECRET_KEY: "secret" })).toEqual([
      expect.objectContaining({ path: "NEXT_PUBLIC_TURNSTILE_SITE_KEY" }),
    ]);
    expect(productionSettingIssues({ ...live, NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site" })).toEqual([
      expect.objectContaining({ path: "TURNSTILE_SECRET_KEY" }),
    ]);
  });

  it("accepts both Turnstile keys or neither", () => {
    expect(productionSettingIssues(live)).toEqual([]);
    expect(
      productionSettingIssues({
        ...live,
        TURNSTILE_SECRET_KEY: "secret",
        NEXT_PUBLIC_TURNSTILE_SITE_KEY: "site",
      }),
    ).toEqual([]);
  });
});

// The env module validates on import, as next.config.ts does at build time. The test
// settings (vitest.config.mts) use the console transport, as CI and the e2e build do.
describe("env validation", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  async function loadEnv() {
    vi.resetModules();
    return import("@/config/env");
  }

  it("stops a Vercel production build that uses the console transport", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("VERCEL_ENV", "production");
    await expect(loadEnv()).rejects.toThrow("Invalid environment variables");
    expect(JSON.stringify(report.mock.calls)).toContain("EMAIL_TRANSPORT=console sends no email");
  });

  it("stops a Vercel production build with only one Turnstile key", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("EMAIL_TRANSPORT", "smtp");
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site-key");
    await expect(loadEnv()).rejects.toThrow("Invalid environment variables");
    expect(JSON.stringify(report.mock.calls)).toContain("set TURNSTILE_SECRET_KEY too");
  });

  it("builds previews and CI with the console transport", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const { env } = await loadEnv();
    expect(env.EMAIL_TRANSPORT).toBe("console");
  });

  it("accepts a production build that sends real email", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("EMAIL_TRANSPORT", "smtp");
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    const { env } = await loadEnv();
    expect(env.EMAIL_TRANSPORT).toBe("smtp");
  });
});
