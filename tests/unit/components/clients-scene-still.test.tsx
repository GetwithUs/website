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
});
