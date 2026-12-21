import { describe, expect, it, vi } from "vitest";
import Button from "@/components/ui/Button";
import SiteLink from "@/components/ui/SiteLink";
import { render } from "./render";

// next/link renders a plain <a> on the server too, so mark it to tell the two apart.
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: ({ href, ...rest }: { href: string }) =>
      createElement("a", { ...rest, href, "data-next-link": "" }),
  };
});

describe("links into the demos app (another zone)", () => {
  it("SiteLink renders a plain <a> for the demos and next/link for this site's pages", () => {
    expect(render(<SiteLink href="/demos/skincare">Skincare</SiteLink>)).toBe(
      '<a href="/demos/skincare">Skincare</a>',
    );
    expect(render(<SiteLink href="/demos">Demos</SiteLink>)).not.toContain("data-next-link");
    expect(render(<SiteLink href="/process">Process</SiteLink>)).toContain("data-next-link");
  });

  it("Button renders a plain <a> for the demos and next/link for this site's pages", () => {
    expect(render(<Button href="/demos/dental-clinic">Open</Button>)).not.toContain(
      "data-next-link",
    );
    expect(render(<Button href="/start">Start</Button>)).toContain("data-next-link");
  });
});
