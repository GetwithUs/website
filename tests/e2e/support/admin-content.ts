import postgres from "postgres";
import { sql } from "./db";
import { databaseUrl } from "./env";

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

export async function setDisplayOrder(id: string, displayOrder: number): Promise<void> {
  await sql()`update clients set display_order = ${displayOrder} where id = ${id}`;
}

/** Names of the clients whose name starts with the prefix, in the site's display order. */
export async function clientOrder(namePrefix: string): Promise<string[]> {
  const rows = await sql()<{ name: string }[]>`
    select name from clients where name like ${namePrefix + "%"}
    order by display_order, created_at, id
  `;
  return rows.map((row) => row.name);
}

/**
 * Runs a statement in a transaction on a separate connection and keeps the transaction open (its
 * locks held) until the returned function is called, then rolls it back. Requests that need what
 * it holds queue behind it in a known order.
 */
async function holdOpen(
  statement: (tx: postgres.TransactionSql) => Promise<unknown>,
): Promise<() => Promise<void>> {
  const holder = postgres(databaseUrl, { max: 1, onnotice: () => undefined });
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let held!: () => void;
  const isHeld = new Promise<void>((resolve) => (held = resolve));
  const done = holder
    .begin(async (tx) => {
      await statement(tx);
      held();
      await released;
      throw new Error("roll back");
    })
    .catch(() => undefined);
  await isHeld;
  return async () => {
    release();
    await done;
    await holder.end();
  };
}

/** Locks one client row until released. */
export function holdClientLock(id: string): Promise<() => Promise<void>> {
  return holdOpen((tx) => tx`select id from clients where id = ${id} for update`);
}

/**
 * Inserts (without committing) a client with this slug until released, so a create with the same
 * slug waits on the slug's unique index, in the middle of its transaction.
 */
export function holdClientSlug(slug: string): Promise<() => Promise<void>> {
  return holdOpen(
    (tx) => tx`insert into clients (name, slug, industry, tagline)
      values ('E2E slug holder', ${slug}, 'Retail', 'Held for a test.')`,
  );
}

/** Waits until at least this many queries in the test database are waiting for a lock. */
export async function waitForLockWaiters(count: number): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [row] = await sql()<{ waiting: number }[]>`
      select count(*)::int as waiting from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'
    `;
    if (row.waiting >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Fewer than ${count} queries ever waited for a lock`);
}

/** The stored display_order of the clients whose name starts with the prefix, in display order. */
export async function displayOrders(namePrefix: string): Promise<number[]> {
  const rows = await sql()<{ display_order: number }[]>`
    select display_order from clients where name like ${namePrefix + "%"}
    order by display_order, created_at, id
  `;
  return rows.map((row) => row.display_order);
}

export async function clientIdByName(name: string): Promise<string | undefined> {
  const [row] = await sql()<{ id: string }[]>`select id from clients where name = ${name}`;
  return row?.id;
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
