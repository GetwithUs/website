import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { databaseUrl } from "./support/env";

/*
 * The query the daily cleanup uses to decide which uploads the database still
 * mentions (src/features/maintenance/upload-references-sql.ts), run against the
 * e2e database with seeded drafts. No server or browser is involved.
 */

const client = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => undefined });
const db = drizzle(client);
test.afterAll(async () => {
  await client.end();
});

const url = (folder: string, id: string, extension = "jpg") =>
  `https://store.public.blob.vercel-storage.com/${folder}/${id}.${extension}`;

test("every kind of column counts, and only upload file names match", async () => {
  // Loaded here, not at the top: the suite's runner maps @/ for dynamic imports.
  const { appTablesQuery, uploadIdsQuery } =
    await import("@/features/maintenance/upload-references-sql");
  const ids = Array.from({ length: 7 }, () => randomUUID());
  const slug = `e2e-refs-${Date.now()}`;
  const [post] = await client<{ id: string }[]>`
    insert into blog_posts (title, slug, cover_image_url, content_markdown)
    values ('E2E references', ${slug}, ${url("blog", ids[0])},
      ${`Intro\n\n![chart](${url("blog", ids[1].toUpperCase(), "PNG")})`})
    returning id
  `;
  const [owner] = await client<{ id: string }[]>`
    insert into clients (name, slug, industry, tagline, logo_url, project_brief, result_highlights)
    values ('E2E References', ${slug}, 'Testing', 'Draft only', ${url("clients", ids[2], "webp")},
      ${`![screen](${url("clients", ids[3])})`}, ${[`See ${url("clients", ids[4])}`]})
    returning id
  `;
  await client`
    insert into client_milestones (client_id, title, description)
    values (${owner.id}, 'Launch', ${`Photo: ${url("clients", ids[5])}`})
  `;
  try {
    const tables = await db.execute<{ name: string }>(appTablesQuery);
    const names = tables.map((table) => table.name);
    expect(names).toEqual(expect.arrayContaining(["blog_posts", "clients", "client_milestones"]));
    const rows = await db.execute<{ id: string }>(uploadIdsQuery(names));
    const referenced = new Set(rows.map((row) => row.id));

    // Cover, Markdown body (any case), logo, case study, array column, milestone.
    for (const id of ids.slice(0, 6)) expect(referenced.has(id), id).toBe(true);
    // Never mentioned; and a row's own id is not a file name.
    expect(referenced.has(ids[6])).toBe(false);
    expect(referenced.has(post.id)).toBe(false);
    expect(referenced.has(owner.id)).toBe(false);
  } finally {
    await client`delete from clients where id = ${owner.id}`;
    await client`delete from blog_posts where id = ${post.id}`;
  }
});
