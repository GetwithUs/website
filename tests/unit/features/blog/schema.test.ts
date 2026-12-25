import { describe, expect, it } from "vitest";
import { blogCreateSchema, blogWriteSchema } from "@/features/blog/schema";

describe("blogWriteSchema seoTitle", () => {
  it("drops a trailing site name on save, since the title template adds it", () => {
    expect(blogWriteSchema.parse({ seoTitle: "WhatsApp bot for retail | GetwithUs" })).toEqual({
      seoTitle: "WhatsApp bot for retail",
    });
    expect(
      blogCreateSchema.parse({ title: "A post", seoTitle: "A post  |  GetWithUs" }).seoTitle,
    ).toBe("A post");
  });

  it("stores no SEO title when only the site name was typed", () => {
    expect(blogWriteSchema.parse({ seoTitle: " | GetwithUs" }).seoTitle).toBeNull();
    expect(blogWriteSchema.parse({ seoTitle: "" }).seoTitle).toBeNull();
  });

  it("keeps null and a missing value as they were", () => {
    expect(blogWriteSchema.parse({ seoTitle: null }).seoTitle).toBeNull();
    expect("seoTitle" in blogWriteSchema.parse({})).toBe(false);
  });
});
