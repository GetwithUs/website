import { describe, expect, it } from "vitest";
import ClientsScene3D from "@/components/three/ClientsScene3D";
import { render } from "./render";

const client = (name: string, slug: string) => ({ name, slug, logoUrl: null });

describe("ClientsScene3D", () => {
  it("shows plain, reachable cards instead of a near-empty ring while there are few clients", () => {
    const html = render(
      <ClientsScene3D clients={[client("MATASREE SUPER MASALE", "matasree")]} size="large" />,
    );
    expect(html).toContain(
      '<ul class="flex flex-wrap justify-center gap-3" aria-label="Client list">',
    );
    expect(html).toContain('href="/clients/matasree"');
    expect(html).toContain(">MS</span>MATASREE SUPER MASALE</a>");
    // Not the scene's box: no fixed 520 px height, nothing hidden from assistive technology.
    expect(html).not.toContain("h-[520px]");
    expect(html).not.toContain('aria-hidden="true" style');
    expect(html).not.toContain('tabindex="-1"');
  });

  it("keeps the scene box, with the screen-reader list, once there are enough for a ring", () => {
    const clients = ["Acme Dental", "Riverside Bakery", "Zen", "Matasree"].map((name, index) =>
      client(name, `c${index}`),
    );
    const html = render(<ClientsScene3D clients={clients} size="large" />);
    expect(html).toContain("min-h-[520px]");
    expect(html).toContain('<ul class="sr-only" aria-label="Client list">');
  });
});
