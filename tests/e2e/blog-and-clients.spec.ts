import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { backdatePost, createAdminSession, idBySlug } from "./support/db";
import { baseUrl } from "./support/env";
import { expect, test } from "./support/test";

/*
 * The public blog and client pages, with content created the way the admin creates it
 * (through the admin API, which expires the caches), then deleted again so the specs that
 * follow see the site as before. The browser runs in India's time zone and the server in
 * whatever zone the machine has (UTC on CI), as for most visitors.
 */
test.use({ timezoneId: "Asia/Kolkata" });

const headers = { origin: baseUrl };

async function signIn(context: BrowserContext): Promise<void> {
  const token = await createAdminSession();
  await context.addCookies([{ name: "authjs.session-token", value: token, url: baseUrl }]);
}

async function create(request: APIRequestContext, kind: "blog" | "clients", data: object) {
  const response = await request.post(`/api/v1/${kind}`, { data, headers });
  expect(response.status(), await response.text()).toBe(201);
}

async function remove(request: APIRequestContext, kind: "blog" | "clients", slug: string) {
  const id = await idBySlug(kind === "blog" ? "blog_posts" : "clients", slug);
  const response = await request.delete(`/api/v1/${kind}/${id}`, { headers });
  expect(response.ok(), await response.text()).toBe(true);
}

async function jsonLd(page: Page, type: string): Promise<Record<string, unknown>> {
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const found = blocks
    .map((text) => JSON.parse(text) as Record<string, unknown>)
    .find((data) => data["@type"] === type);
  expect(found, `${type} structured data`).toBeDefined();
  return found!;
}

test("a published post: the brand once in its title, its date in India, and plain cards", async ({
  page,
  context,
}) => {
  const slug = `e2e-post-${Date.now()}`;
  const title = "Notes from an end-to-end post";
  await signIn(context);
  await create(page.request, "blog", {
    title,
    slug,
    excerpt: "A short excerpt for the card.",
    contentMarkdown: "## Why\n\nA paragraph of body text.",
    tags: ["Testing"],
    status: "published",
  });
  // 19:00 UTC is 00:30 the next day in India; the SEO title is one saved before the trim.
  await backdatePost(slug, "2030-01-14T19:00:00Z", "End-to-end notes |  GetWithUs ");

  try {
    await page.goto(`/blog/${slug}`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page).toHaveTitle("End-to-end notes | GetwithUs");
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      "End-to-end notes | GetwithUs",
    );
    await expect(page.getByText("15 January 2030 · GetwithUs")).toBeVisible();
    expect(await jsonLd(page, "BlogPosting")).toMatchObject({
      headline: title,
      description: "A short excerpt for the card.",
      url: `https://getwithus.in/blog/${slug}`,
      datePublished: "2030-01-14T19:00:00.000Z",
      keywords: "Testing",
    });

    // /blog: the card is a link named by its own text, with no empty image block.
    await page.goto("/blog");
    const card = page.getByRole("link", { name: new RegExp(title) });
    await expect(card).not.toHaveAttribute("aria-label");
    await expect(card).toContainText("15 January 2030");
    await expect(card.locator("img")).toHaveCount(0);
    await card.focus();
    await expect(card).toHaveCSS("outline-style", "solid");
    await expect(card).toHaveCSS("outline-width", "2px");

    // Home: the same day as /blog, rendered on the server and kept after hydration.
    await page.goto("/");
    const latest = page.getByRole("region", { name: "Latest Blogs" });
    const homeCard = latest.getByRole("link", { name: new RegExp(title) });
    await expect(homeCard).toContainText("15 January 2030");
    await expect(homeCard.locator("img")).toHaveCount(0);
  } finally {
    await remove(page.request, "blog", slug);
  }
});

test("a case study: one Project Overview heading, a written description, and Article data", async ({
  page,
  context,
}) => {
  const slug = `e2e-client-${Date.now()}`;
  const name = "End-to-end Spice Co";
  await signIn(context);
  await create(page.request, "clients", {
    name,
    slug,
    industry: "Spices",
    tagline: "An online store for a family spice brand",
    projectBrief: "## Project Overview\n\nThe brand needed a catalogue its team could edit.",
    techStack: ["Next.js"],
    status: "published",
  });

  try {
    await page.goto(`/clients/${slug}`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Project Overview" })).toHaveCount(1);
    await expect(page.getByText("The brand needed a catalogue its team could edit.")).toBeVisible();
    const description =
      "An online store for a family spice brand. The brand needed a catalogue its team could edit.";
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      "content",
      `${description} What GetwithUs built for ${name} (Spices), and why.`,
    );
    expect(await jsonLd(page, "Article")).toMatchObject({
      headline: `${name} case study`,
      url: `https://getwithus.in/clients/${slug}`,
      about: { "@type": "Organization", name },
    });

    // /clients: the client is linked from the banner, and WhatsApp opens a chat with our number.
    await page.goto("/clients");
    await expect(
      page.getByRole("list", { name: "Client list" }).getByRole("link", { name }),
    ).toBeAttached();
    await expect(page.getByRole("link", { name: "Chat on WhatsApp" })).toHaveAttribute(
      "href",
      /^https:\/\/wa\.me\/\d{10,}\?text=/,
    );
  } finally {
    await remove(page.request, "clients", slug);
  }
});

test("the 404 page sends one robots tag, and the home URL is written one way", async ({
  page,
  request,
}) => {
  // Fetched, not visited: the browser would log the 404 itself as a console error.
  const missing = await request.get("/no-such-page");
  expect(missing.status()).toBe(404);
  const robots = (await missing.text()).match(/<meta name="robots"[^>]*>/g);
  expect(robots).toEqual(['<meta name="robots" content="noindex"/>']);

  // The raw attributes, not link.href (which a browser normalizes to end in "/").
  await page.goto("/");
  const canonical = await page.locator('link[rel="canonical"]').getAttribute("href");
  const ogUrl = await page.locator('meta[property="og:url"]').getAttribute("content");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  const firstLoc = /<loc>([^<]+)<\/loc>/.exec(sitemap)?.[1];
  expect(canonical).toBe("https://getwithus.in");
  expect(ogUrl).toBe(canonical);
  expect(firstLoc).toBe(canonical);
});
