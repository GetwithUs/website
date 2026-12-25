import { describe, expect, it } from "vitest";
import JsonLd from "@/components/layout/JsonLd";
import { render } from "./render";

describe("JsonLd", () => {
  const data = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: "Ends early </script><script>alert(1)</script> and <!-- here",
  } as const;

  it("cannot be closed or commented out by text inside the data", () => {
    const html = render(<JsonLd data={data} />);
    // Exactly one closing tag (its own) and no other "<" between the tags.
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    const inner = html.slice(html.indexOf(">") + 1, html.lastIndexOf("</script>"));
    expect(inner).not.toContain("<");
    expect(inner).toContain("\\u003c/script>");
  });

  it("keeps the data exactly as given", () => {
    const html = render(<JsonLd data={data} />);
    const inner = html.slice(html.indexOf(">") + 1, html.lastIndexOf("</script>"));
    expect(JSON.parse(inner)).toEqual(data);
  });
});
