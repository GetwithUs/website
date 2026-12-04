import { describe, expect, it } from "vitest";
import { touchesPublicSite } from "@/lib/revalidate";

describe("touchesPublicSite", () => {
  it("is false for draft-only saves, which change nothing public", () => {
    expect(touchesPublicSite(null, "draft")).toBe(false);
    expect(touchesPublicSite("draft", "draft")).toBe(false);
    expect(touchesPublicSite("draft")).toBe(false);
  });

  it("is true when the item is published, before or after the save", () => {
    expect(touchesPublicSite(null, "published")).toBe(true);
    expect(touchesPublicSite("draft", "published")).toBe(true);
    expect(touchesPublicSite("published", "draft")).toBe(true);
    expect(touchesPublicSite("published", "published")).toBe(true);
    expect(touchesPublicSite("published")).toBe(true);
  });
});
