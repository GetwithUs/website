import { describe, expect, it } from "vitest";
import { visibleNav } from "@/config/site";

const hrefs = (hasWork: boolean, hasPosts: boolean) =>
  visibleNav(hasWork, hasPosts).map((link) => link.href);

describe("visibleNav", () => {
  it("hides Work and Blog while there is nothing to show behind them", () => {
    expect(hrefs(false, false)).toEqual(["/process", "/clients", "/about", "/contact"]);
  });

  it("shows Blog once a post is published", () => {
    expect(hrefs(false, true)).toEqual(["/process", "/clients", "/blog", "/about", "/contact"]);
  });

  it("shows Work once a case study is published, independently of Blog", () => {
    expect(hrefs(true, false)).toEqual(["/process", "/clients", "/work", "/about", "/contact"]);
    expect(hrefs(true, true)).toContain("/blog");
  });
});
