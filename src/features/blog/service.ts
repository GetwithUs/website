import { and, count, desc, eq, ilike, not, or, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "@/server/db/client";
import { slugify, slugWithSuffix } from "@/features/blog/slug";
import {
  blogPosts,
  type BlogPost,
  type NewBlogPost,
} from "@/server/db/schema/blog-posts";

export const BLOG_TAG = "blog-posts";
const BLOG_PAGE_SIZE = 9;
export { slugify };

/**
 * Newest published first. A post with no publish date goes last instead of first
 * (Postgres puts NULL first in DESC), and the creation time then the ID break ties,
 * so pages never repeat or skip a post. The first key is blog_posts_published_at_idx's order.
 */
export const newestPublishedFirst = [
  sql`${blogPosts.publishedAt} desc nulls last`,
  desc(blogPosts.createdAt),
  desc(blogPosts.id),
];

// Public reads, cached until a publish/edit/delete invalidates BLOG_TAG. A successful read is
// cached for hours; a failed one (the database is down or timing out) caches its empty fallback
// for minutes only. The header, footer and sitemap read these too, so one timeout must not hide
// the blog for long. One cacheLife call runs per path (cacheLife docs, "Conditional cache
// lifetimes").

async function cachedPublished(limit: number): Promise<BlogPost[]> {
  "use cache";
  cacheTag(BLOG_TAG);
  try {
    const rows = await db
      .select()
      .from(blogPosts)
      .where(eq(blogPosts.status, "published"))
      .orderBy(...newestPublishedFirst)
      .limit(limit);
    cacheLife("hours");
    return rows;
  } catch {
    cacheLife("minutes");
    return [];
  }
}

async function cachedPage(page: number): Promise<{
  posts: BlogPost[];
  total: number;
  pageCount: number;
}> {
  "use cache";
  cacheTag(BLOG_TAG);
  const offset = (page - 1) * BLOG_PAGE_SIZE;
  try {
    const [posts, totals] = await Promise.all([
      db
        .select()
        .from(blogPosts)
        .where(eq(blogPosts.status, "published"))
        .orderBy(...newestPublishedFirst)
        .limit(BLOG_PAGE_SIZE)
        .offset(offset),
      db.select({ value: count() }).from(blogPosts).where(eq(blogPosts.status, "published")),
    ]);
    const total = Number(totals[0]?.value ?? 0);
    cacheLife("hours");
    return { posts, total, pageCount: Math.max(1, Math.ceil(total / BLOG_PAGE_SIZE)) };
  } catch {
    cacheLife("minutes");
    return { posts: [], total: 0, pageCount: 1 };
  }
}

async function cachedBySlug(slug: string): Promise<BlogPost | null> {
  "use cache";
  cacheTag(BLOG_TAG);
  try {
    const rows = await db
      .select()
      .from(blogPosts)
      .where(and(eq(blogPosts.slug, slug), eq(blogPosts.status, "published")))
      .limit(1);
    cacheLife("hours");
    return rows[0] ?? null;
  } catch {
    cacheLife("minutes");
    return null;
  }
}

async function cachedSlugs(): Promise<string[]> {
  "use cache";
  cacheTag(BLOG_TAG);
  try {
    const rows = await db
      .select({ slug: blogPosts.slug })
      .from(blogPosts)
      .where(eq(blogPosts.status, "published"))
      .orderBy(...newestPublishedFirst);
    cacheLife("hours");
    return rows.map((row) => row.slug);
  } catch {
    cacheLife("minutes");
    return [];
  }
}

async function cachedHasPublished(): Promise<boolean> {
  "use cache";
  cacheTag(BLOG_TAG);
  try {
    const rows = await db
      .select({ id: blogPosts.id })
      .from(blogPosts)
      .where(eq(blogPosts.status, "published"))
      .limit(1);
    cacheLife("hours");
    return rows.length > 0;
  } catch {
    cacheLife("minutes");
    return false;
  }
}

/** Published posts' slugs and last change, for the sitemap (no bodies). */
async function cachedSitemapEntries(): Promise<{ slug: string; lastModified: Date }[]> {
  "use cache";
  cacheTag(BLOG_TAG);
  try {
    const rows = await db
      .select({
        slug: blogPosts.slug,
        updatedAt: blogPosts.updatedAt,
        publishedAt: blogPosts.publishedAt,
        createdAt: blogPosts.createdAt,
      })
      .from(blogPosts)
      .where(eq(blogPosts.status, "published"))
      .orderBy(...newestPublishedFirst);
    cacheLife("hours");
    return rows.map((row) => ({
      slug: row.slug,
      lastModified: row.updatedAt ?? row.publishedAt ?? row.createdAt,
    }));
  } catch {
    cacheLife("minutes");
    return [];
  }
}

export function latestPosts(): Promise<BlogPost[]> {
  return cachedPublished(3);
}

/** Whether any post is published. The Blog nav link and the sitemap's /blog depend on it. */
export function hasPublishedPosts(): Promise<boolean> {
  return cachedHasPublished();
}

/** Published posts' slugs and last change, for the sitemap. */
export function listPostSitemapEntries(): Promise<{ slug: string; lastModified: Date }[]> {
  return cachedSitemapEntries();
}

export function listPublishedPage(page: number): Promise<{
  posts: BlogPost[];
  total: number;
  pageCount: number;
}> {
  return cachedPage(Math.max(1, page));
}

export function getPostBySlug(slug: string): Promise<BlogPost | null> {
  return cachedBySlug(slug);
}

export function listPublishedSlugs(): Promise<string[]> {
  return cachedSlugs();
}

// Admin reads and writes are deliberately uncached.

type AdminListOptions = { q?: string; status?: "draft" | "published"; page?: number };

export async function listPostsAdmin(opts: AdminListOptions = {}): Promise<{
  posts: BlogPost[];
  total: number;
  page: number;
  pageCount: number;
}> {
  const pageSize = 20;
  const page = Math.max(1, opts.page ?? 1);
  const where = and(
    opts.status ? eq(blogPosts.status, opts.status) : undefined,
    opts.q
      ? or(ilike(blogPosts.title, `%${opts.q}%`), ilike(blogPosts.excerpt, `%${opts.q}%`))
      : undefined,
  );
  const [posts, totals] = await Promise.all([
    db
      .select()
      .from(blogPosts)
      .where(where)
      .orderBy(desc(blogPosts.createdAt), desc(blogPosts.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(blogPosts).where(where),
  ]);
  const total = Number(totals[0]?.value ?? 0);
  return { posts, total, page, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function getPostById(id: string): Promise<BlogPost | null> {
  const rows = await db.select().from(blogPosts).where(eq(blogPosts.id, id)).limit(1);
  return rows[0] ?? null;
}

/** Whether another post already has this slug. */
export async function isSlugTaken(slug: string, excludeId?: string): Promise<boolean> {
  const rows = await db
    .select({ id: blogPosts.id })
    .from(blogPosts)
    .where(
      excludeId
        ? and(eq(blogPosts.slug, slug), not(eq(blogPosts.id, excludeId)))
        : eq(blogPosts.slug, slug),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * A free slug from a base, suffixed -2, -3... when taken (the root is shortened so the result
 * stays within the 80-character limit). Only for slugs the server generates (a create without
 * one); a slug the admin chose is checked with isSlugTaken and never renamed.
 */
export async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base) || "post";
  let candidate = root;
  let suffix = 2;
  while (await isSlugTaken(candidate)) {
    candidate = slugWithSuffix(root, suffix++);
  }
  return candidate;
}

export async function createPost(data: NewBlogPost): Promise<BlogPost> {
  const rows = await db.insert(blogPosts).values(data).returning();
  return rows[0]!;
}

export async function updatePost(id: string, data: Partial<NewBlogPost>): Promise<BlogPost | null> {
  const rows = await db
    .update(blogPosts)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(blogPosts.id, id))
    .returning();
  return rows[0] ?? null;
}

/** Deletes the row first; the API removes the Blob once the row is gone. */
export async function deletePost(id: string): Promise<BlogPost | null> {
  const rows = await db.delete(blogPosts).where(eq(blogPosts.id, id)).returning();
  return rows[0] ?? null;
}
