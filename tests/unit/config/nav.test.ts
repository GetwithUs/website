import { describe, expect, it } from "vitest";
import { isDemosPath } from "@/config/demos";
import { visibleNav } from "@/config/site";

const hrefs = (hasWork: boolean, hasPosts: boolean) =>
  visibleNav(hasWork, hasPosts).map((link) => link.href);

describe("visibleNav", () => {
  it("hides Work and Blog while there is nothing to show behind them", () => {
    expect(hrefs(false, false)).toEqual([
      "/process",
      "/demo-websites",
      "/clients",
      "/about",
      "/contact",
    ]);
  });

  it("shows Blog once a post is published", () => {
    expect(hrefs(false, true)).toEqual([
      "/process",
      "/demo-websites",
      "/clients",
      "/blog",
      "/about",
      "/contact",
    ]);
  });

  it("shows Work once a case study is published, independently of Blog", () => {
    expect(hrefs(true, false)).toEqual([
      "/process",
      "/demo-websites",
      "/clients",
      "/work",
      "/about",
      "/contact",
    ]);
    expect(hrefs(true, true)).toContain("/blog");
  });
});

describe("isDemosPath", () => {
  it("is true for the demos index and every page under it", () => {
    expect(isDemosPath("/demos")).toBe(true);
    expect(isDemosPath("/demos/dental-clinic")).toBe(true);
    expect(isDemosPath("/demos/skincare/products/serum")).toBe(true);
    expect(isDemosPath("/demos?ref=home")).toBe(true);
    expect(isDemosPath("/demos#top")).toBe(true);
  });

  it("is false for this site's own pages, even ones that start with the same letters", () => {
    expect(isDemosPath("/")).toBe(false);
    expect(isDemosPath("/demosx")).toBe(false);
    expect(isDemosPath("/services/web-development")).toBe(false);
    expect(isDemosPath("https://example.com/demos")).toBe(false);
  });
});
