import { describe, expect, it } from "vitest";
import { blogPostingJsonLd, caseStudyJsonLd } from "@/lib/json-ld";

const post = {
  title: "How we built a WhatsApp bot",
  slug: "whatsapp-bot",
  author: "GetwithUs",
  tags: ["WhatsApp", "Automation"],
  coverImageUrl: null,
  publishedAt: new Date("2026-12-09T19:00:00Z"),
  createdAt: new Date("2026-12-01T10:00:00Z"),
  updatedAt: new Date("2026-12-10T08:00:00Z"),
};

describe("blogPostingJsonLd", () => {
  it("describes the post from its fields, with the site as author and publisher", () => {
    expect(blogPostingJsonLd(post, "A walk through the build.")).toMatchObject({
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: "How we built a WhatsApp bot",
      description: "A walk through the build.",
      url: "https://getwithus.in/blog/whatsapp-bot",
      mainEntityOfPage: "https://getwithus.in/blog/whatsapp-bot",
      datePublished: "2026-12-09T19:00:00.000Z",
      dateModified: "2026-12-10T08:00:00.000Z",
      author: { "@type": "Organization", name: "GetwithUs" },
      publisher: { "@type": "Organization", name: "GetwithUs" },
      image: "https://getwithus.in/blog/whatsapp-bot/opengraph-image",
      keywords: "WhatsApp, Automation",
    });
  });

  it("names a person author, uses the cover, and falls back to the creation date", () => {
    const data = blogPostingJsonLd(
      {
        ...post,
        author: "Pranav Maheshwari",
        tags: [],
        publishedAt: null,
        coverImageUrl: "https://example.public.blob.vercel-storage.com/blog/cover.png",
      },
      "Text.",
    );
    expect(data.author).toEqual({ "@type": "Person", name: "Pranav Maheshwari" });
    expect(data.image).toBe("https://example.public.blob.vercel-storage.com/blog/cover.png");
    expect(data.datePublished).toBe("2026-12-01T10:00:00.000Z");
    expect(data).not.toHaveProperty("keywords");
  });
});

describe("caseStudyJsonLd", () => {
  it("describes the case study as an article about the client", () => {
    const data = caseStudyJsonLd(
      {
        name: "Matasree Super Masale",
        slug: "matasree-super-masale",
        industry: "Spices",
        coverImageUrl: null,
        logoUrl: null,
        techStack: ["Next.js", "MongoDB"],
        createdAt: new Date("2026-11-30T09:00:00Z"),
        updatedAt: new Date("2026-12-20T00:00:00Z"),
      },
      "An online catalogue for a family spice brand.",
    );
    expect(data).toMatchObject({
      "@type": "Article",
      headline: "Matasree Super Masale case study",
      description: "An online catalogue for a family spice brand.",
      url: "https://getwithus.in/clients/matasree-super-masale",
      datePublished: "2026-11-30T09:00:00.000Z",
      dateModified: "2026-12-20T00:00:00.000Z",
      about: { "@type": "Organization", name: "Matasree Super Masale" },
      keywords: "Spices, Next.js, MongoDB",
    });
    expect(data).not.toHaveProperty("image");
  });
});
