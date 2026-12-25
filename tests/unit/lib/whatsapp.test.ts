import { afterEach, describe, expect, it, vi } from "vitest";
import type * as SiteModule from "@/config/site";
import { siteContent } from "@/content/site";
import { whatsAppUrl } from "@/lib/whatsapp";

describe("whatsAppUrl", () => {
  const digits = siteContent.phone.replace(/\D/g, "");

  afterEach(() => {
    vi.doUnmock("@/config/site");
    vi.resetModules();
  });

  it("opens a chat with the site's own number and the default message", () => {
    const url = new URL(whatsAppUrl()!);
    expect(digits.length).toBeGreaterThanOrEqual(10);
    expect(url.origin).toBe("https://wa.me");
    expect(url.pathname).toBe(`/${digits}`);
    expect(url.searchParams.get("text")).toBe(
      "Hi GetwithUs, I would like to talk about a project.",
    );
  });

  it("encodes a custom message", () => {
    expect(whatsAppUrl("Hi & hello?")).toBe(`https://wa.me/${digits}?text=Hi%20%26%20hello%3F`);
  });

  it("gives no link while the number is still an owner placeholder", async () => {
    vi.resetModules();
    vi.doMock("@/config/site", async (importOriginal) => {
      const actual = await importOriginal<typeof SiteModule>();
      return {
        ...actual,
        site: { ...actual.site, contact: { ...actual.site.contact, phone: "[OWNER: phone]" } },
      };
    });
    const { whatsAppUrl: withoutNumber } = await import("@/lib/whatsapp");
    expect(withoutNumber()).toBeUndefined();
  });
});
