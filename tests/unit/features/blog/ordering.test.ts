import { describe, expect, it } from "vitest";
import { newestPublishedFirst } from "@/features/blog/service";
import { db } from "@/server/db/client";
import { blogPosts } from "@/server/db/schema";

describe("blog ordering", () => {
  it("puts posts without a publish date last and breaks ties", () => {
    // Builds the SQL only; nothing connects to a database.
    const { sql } = db
      .select()
      .from(blogPosts)
      .orderBy(...newestPublishedFirst)
      .toSQL();
    expect(sql).toMatch(
      /order by "blog_posts"\."published_at" desc nulls last, "blog_posts"\."created_at" desc, "blog_posts"\."id" desc$/,
    );
  });
});
