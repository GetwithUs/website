import { describe, expect, it } from "vitest";
import { absoluteUrl, pageMetadata, withoutSiteName } from "@/lib/seo";

describe("withoutSiteName", () => {
  it.each([
    ["WhatsApp bot for retail | GetwithUs", "WhatsApp bot for retail"],
    [
      "How AI Automation Can Transform Your Business |  GetWithUs ",
      "How AI Automation Can Transform Your Business",
    ],
    ["Pricing|getwithus", "Pricing"],
    ["Pricing | GETWITHUS | GetwithUs", "Pricing"],
    ["Pricing - GetwithUs", "Pricing"],
    ["Pricing-getwithus", "Pricing"],
    ["Pricing \u2013 GetwithUs", "Pricing"],
    ["Pricing\u2014  GETWITHUS ", "Pricing"],
    ["Pricing \u2014 GetwithUs | GetwithUs", "Pricing"],
  ])("drops a trailing site name from %j", (input, expected) => {
    expect(withoutSiteName(input)).toBe(expected);
  });

  it.each([
    "GetwithUs | Pricing",
    "Why GetwithUs builds in your accounts",
    "Why we started GetwithUs",
    "Pricing | GetwithUs Pro",
    "Notes | getwithus.in",
    "Pricing - GetwithUs Pro",
  ])("keeps %j, where the name is not a trailing suffix", (title) => {
    expect(withoutSiteName(title)).toBe(title);
  });

  it("stays fast on a crafted title with runs of spaces between repeated names", () => {
    // With the trailing space inside the repeated group this took about 5 seconds, doubling with each repeat.
    const crafted = "|GetwithUs     ".repeat(10) + "x";
    const started = performance.now();
    expect(withoutSiteName(crafted)).toBe(crafted.trim());
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("pageMetadata", () => {
  it("shows the site name once in the title, og:title and twitter title", () => {
    const metadata = pageMetadata({
      title: "WhatsApp bot for retail | GetwithUs",
      description: "A description.",
      path: "/blog/whatsapp-bot",
    });
    expect(metadata.title).toBe("WhatsApp bot for retail");
    expect(metadata.openGraph?.title).toBe("WhatsApp bot for retail | GetwithUs");
    expect(metadata.twitter?.title).toBe("WhatsApp bot for retail | GetwithUs");
  });

  it("leaves an absolute title as written", () => {
    const metadata = pageMetadata({
      title: "GetwithUs: software your business runs on",
      description: "A description.",
      path: "/",
      absoluteTitle: true,
    });
    expect(metadata.title).toEqual({ absolute: "GetwithUs: software your business runs on" });
  });
});

describe("absoluteUrl", () => {
  it("gives the home page as the bare origin, the same form the canonical and og:url use", () => {
    expect(absoluteUrl("/")).toBe("https://getwithus.in");
    expect(absoluteUrl("/blog")).toBe("https://getwithus.in/blog");
  });
});
