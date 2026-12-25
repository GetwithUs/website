import { describe, expect, it } from "vitest";
import ClientsScene3D from "@/components/three/ClientsScene3D";
import { render } from "./render";

const clients = ["Acme Dental", "Riverside Bakery", "Zen", "Matasree"].map((name, index) => ({
  name,
  slug: `c${index}`,
  logoUrl: null,
}));

describe("ClientsScene3D before the ring is live", () => {
  it("shows the cards in the scene's box, out of the tab order, instead of an empty panel", () => {
    const html = render(<ClientsScene3D clients={clients} size="large" />);
    const box = html.slice(html.indexOf('aria-hidden="true"'));
    expect(box).toContain('href="/clients/c0"');
    expect(box).toContain("Riverside Bakery");
    // Inside aria-hidden nothing may take focus; the screen-reader list links every client.
    expect(box.match(/<a /g)).toHaveLength(clients.length);
    expect(box.match(/tabindex="-1"/g)).toHaveLength(clients.length);
    expect(html).toContain('<ul class="sr-only" aria-label="Client list">');
  });

  it("lets the cards set the box's height: the ring's height up on desktops, their own on phones", () => {
    const html = render(<ClientsScene3D clients={clients} size="large" />);
    expect(html).toContain("min-h-[520px] max-md:min-h-0 pointer-coarse:min-h-0");
    // No fixed height until the ring is live, so nine clients are never cut off on a phone.
    expect(html).not.toMatch(/[" ]h-\[520px\]/);
  });
});
