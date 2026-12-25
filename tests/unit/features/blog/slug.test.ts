import { describe, expect, it } from "vitest";
import { slugify, slugWithSuffix } from "@/features/blog/slug";

describe("slugWithSuffix", () => {
  it("adds the suffix to a short root", () => {
    expect(slugWithSuffix("acme", 2)).toBe("acme-2");
  });

  it("shortens an 80-character root so the result still fits in 80", () => {
    const root = slugify("a".repeat(100));
    expect(root).toHaveLength(80);
    expect(slugWithSuffix(root, 2)).toBe(`${"a".repeat(78)}-2`);
    expect(slugWithSuffix(root, 12)).toHaveLength(80);
  });

  it("never leaves a double hyphen where the root was cut", () => {
    const root = `${"word-".repeat(15)}word`.slice(0, 80);
    const result = slugWithSuffix(root, 2);
    expect(result.length).toBeLessThanOrEqual(80);
    expect(result).not.toMatch(/--/);
    expect(result).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });
});

describe("slugify", () => {
  it("never ends in a hyphen where it cuts at 80 characters", () => {
    const slug = slugify(`${"a".repeat(79)} b`);
    expect(slug).toBe("a".repeat(79));
    expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });
});
