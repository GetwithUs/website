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
  ])("drops a trailing site name from %j", (input, expected) => {
    expect(withoutSiteName(input)).toBe(expected);
  });

  it("keeps the name anywhere but the end", () => {
    expect(withoutSiteName("GetwithUs | Pricing")).toBe("GetwithUs | Pricing");
    expect(withoutSiteName("Why GetwithUs builds in your accounts")).toBe(
      "Why GetwithUs builds in your accounts",
    );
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
