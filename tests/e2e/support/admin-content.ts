import { sql } from "./db";

/*
 * Clients and blog posts for the admin specs, written straight to the test database. Every row is
 * a draft, so nothing here reaches the public pages (or their caches) that later specs check, and
 * each spec deletes what it created.
 */

/** A draft client with the given name and slug, and optionally a stored logo address. */
export async function insertClient(
  name: string,
  slug: string,
  logoUrl: string | null = null,
): Promise<string> {
  const [row] = await sql()<{ id: string }[]>`
    insert into clients (name, slug, industry, tagline, logo_url)
    values (${name}, ${slug}, 'Retail', 'A short line about the client.', ${logoUrl})
    returning id
  `;
  return row.id;
}

export async function clientRow(id: string) {
  const [row] = await sql()<{ slug: string; display_order: number; logo_url: string | null }[]>`
    select slug, display_order, logo_url from clients where id = ${id}
  `;
  return row;
}

export async function milestoneTitles(clientId: string): Promise<string[]> {
  const rows = await sql()<{ title: string }[]>`
    select title from client_milestones where client_id = ${clientId} order by sort_order
  `;
  return rows.map((row) => row.title);
}

export async function deleteClients(ids: string[]): Promise<void> {
  if (ids.length) await sql()`delete from clients where id in ${sql()(ids)}`;
}

/** A draft blog post with the given title and slug. */
export async function insertPost(title: string, slug: string): Promise<string> {
  const [row] = await sql()<{ id: string }[]>`
    insert into blog_posts (title, slug, content_markdown)
    values (${title}, ${slug}, 'A draft for the admin spec.')
    returning id
  `;
  return row.id;
}

export async function postSlug(id: string): Promise<string | undefined> {
  const [row] = await sql()<{ slug: string }[]>`select slug from blog_posts where id = ${id}`;
  return row?.slug;
}

export async function deletePosts(ids: string[]): Promise<void> {
  if (ids.length) await sql()`delete from blog_posts where id in ${sql()(ids)}`;
}
