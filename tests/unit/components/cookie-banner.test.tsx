import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "./render";

const publicEnv = vi.hoisted(() => ({ posthogKey: "phc_test" as string | undefined }));
vi.mock("@/config/public-env", () => ({ publicEnv }));

afterEach(() => {
  publicEnv.posthogKey = "phc_test";
  vi.resetModules();
});

async function serverHtml(): Promise<string> {
  const { default: CookieBanner } = await import("@/components/analytics/CookieBanner");
  return render(<CookieBanner />);
}

describe("CookieBanner", () => {
  it("is in the server HTML, shown by CSS only when the <head> script found no choice", async () => {
    const html = await serverHtml();
    expect(html).toContain('aria-labelledby="cookie-banner-title"');
    expect(html).toContain("hidden in-data-[consent=ask]:grid");
    // The <head> script recognises these to catch a tap before hydration.
    expect(html).toMatch(/data-consent-choice="accept"[^>]*>Accept</);
    expect(html).toMatch(/data-consent-choice="decline"[^>]*>Decline</);
  });

  it("is not rendered at all while analytics is off", async () => {
    publicEnv.posthogKey = undefined;
    expect(await serverHtml()).toBe("");
  });
});
