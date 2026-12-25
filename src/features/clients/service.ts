import { and, asc, count, eq, getTableColumns, ilike, not, or, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "@/server/db/client";
import {
  clients,
  clientMilestones,
  type Client,
  type NewClient,
  type ClientMilestone,
  type NewClientMilestone,
} from "@/server/db/schema/clients";
import { slugify, slugWithSuffix } from "@/features/blog/slug";
import { moveToPosition, renumber, swapAndRenumber } from "@/features/clients/order";

export const CLIENTS_TAG = "clients";
export { slugify };

/**
 * Every case study page, for revalidatePath when the order (and so each page's "Next story")
 * changes. The page sits in the (marketing) route group, which a route pattern must include.
 */
export const CASE_STUDY_PAGES = "/(marketing)/clients/[slug]";

/**
 * The one client order, for the public site and the admin list alike: display_order, then oldest
 * first, then id so equal rows never swap places between queries.
 */
const CLIENT_ORDER = [asc(clients.displayOrder), asc(clients.createdAt), asc(clients.id)];

// ---------------------------------------------------------------------------
// Public cached reads - invalidated by CLIENTS_TAG
//
// A successful read is cached for hours. A failed one (the database is down or timing out)
// caches its empty fallback for minutes only, so an outage never hides the clients, or turns a
// case study into a 404, for long. One cacheLife call runs per path (see the cacheLife docs,
// "Conditional cache lifetimes").
// ---------------------------------------------------------------------------

async function cachedPublished(limit: number): Promise<Client[]> {
  "use cache";
  cacheTag(CLIENTS_TAG);
  try {
    const rows = await db
      .select()
      .from(clients)
      .where(eq(clients.status, "published"))
      .orderBy(...CLIENT_ORDER)
      .limit(limit);
    cacheLife("hours");
    return rows;
  } catch {
    cacheLife("minutes");
    return [];
  }
}

async function cachedFeatured(): Promise<Client[]> {
  "use cache";
  cacheTag(CLIENTS_TAG);
  try {
    const rows = await db
      .select()
      .from(clients)
      .where(and(eq(clients.status, "published"), eq(clients.isFeatured, true)))
      .orderBy(...CLIENT_ORDER);
    cacheLife("hours");
    return rows;
  } catch {
    cacheLife("minutes");
    return [];
  }
}

async function cachedBySlug(slug: string): Promise<
  | (Client & { milestones: ClientMilestone[] })
  | null
> {
  "use cache";
  cacheTag(CLIENTS_TAG);
  try {
    const rows = await db
      .select()
      .from(clients)
      .where(and(eq(clients.slug, slug), eq(clients.status, "published")))
      .limit(1);
    const client = rows[0];
    const milestones = client
      ? await db
          .select()
          .from(clientMilestones)
          .where(eq(clientMilestones.clientId, client.id))
          .orderBy(asc(clientMilestones.sortOrder))
      : [];
    cacheLife("hours");
    return client ? { ...client, milestones } : null;
  } catch {
    cacheLife("minutes");
    return null;
  }
}

async function cachedSlugs(): Promise<string[]> {
  "use cache";
  cacheTag(CLIENTS_TAG);
  try {
    const rows = await db
      .select({ slug: clients.slug })
      .from(clients)
      .where(eq(clients.status, "published"))
      .orderBy(...CLIENT_ORDER);
    cacheLife("hours");
    return rows.map((r) => r.slug);
  } catch {
    cacheLife("minutes");
    return [];
  }
}

/** Published clients' slugs and last edit, for the sitemap (no bodies or images). */
async function cachedSitemapEntries(): Promise<{ slug: string; updatedAt: Date }[]> {
  "use cache";
  cacheTag(CLIENTS_TAG);
  try {
    const rows = await db
      .select({ slug: clients.slug, updatedAt: clients.updatedAt })
      .from(clients)
      .where(eq(clients.status, "published"))
      .orderBy(...CLIENT_ORDER);
    cacheLife("hours");
    return rows;
  } catch {
    cacheLife("minutes");
    return [];
  }
}

export type ClientStats = {
  /** Published clients. */
  clientCount: number;
  /** Published clients whose project has an end date that has passed. */
  deliveredCount: number;
  /** Year of the earliest published project start, or null when no client has a start date. */
  firstYear: number | null;
};

async function cachedStats(): Promise<ClientStats> {
  "use cache";
  cacheTag(CLIENTS_TAG);
  try {
    const [totals] = await db
      .select({
        clientCount: count(),
        deliveredCount: sql<string>`count(*) filter (where ${clients.endDate} <= now())`,
        firstYear: sql<string | null>`extract(year from min(${clients.startDate}))`,
      })
      .from(clients)
      .where(eq(clients.status, "published"));
    cacheLife("hours");
    return {
      clientCount: Number(totals?.clientCount ?? 0),
      deliveredCount: Number(totals?.deliveredCount ?? 0),
      firstYear: totals?.firstYear == null ? null : Number(totals.firstYear),
    };
  } catch {
    cacheLife("minutes");
    return { clientCount: 0, deliveredCount: 0, firstYear: null };
  }
}

/** All published clients, ordered by display_order. */
export function listPublishedClients(limit = 100): Promise<Client[]> {
  return cachedPublished(limit);
}

/** Published + featured clients. */
export function listFeaturedClients(): Promise<Client[]> {
  return cachedFeatured();
}

/** Published client by slug, with its milestones. */
export function getClientBySlug(
  slug: string,
): Promise<(Client & { milestones: ClientMilestone[] }) | null> {
  return cachedBySlug(slug);
}

/** Published client slugs for generateStaticParams. */
export function listPublishedClientSlugs(): Promise<string[]> {
  return cachedSlugs();
}

/** Published clients' slugs and last edit, for the sitemap. */
export function listClientSitemapEntries(): Promise<{ slug: string; updatedAt: Date }[]> {
  return cachedSitemapEntries();
}

/** Counts from published clients, for the home page counters. */
export function getClientStats(): Promise<ClientStats> {
  return cachedStats();
}

/**
 * The published client after this one in display order, wrapping to the first, so "Next story"
 * walks through every client. Null when this is the only one. Reuses the /clients page's list.
 */
export async function getNextClient(slug: string): Promise<Client | null> {
  const list = await cachedPublished(100);
  if (list.length < 2) return null;
  const index = list.findIndex((client) => client.slug === slug);
  return list[(index + 1) % list.length] ?? null;
}

// ---------------------------------------------------------------------------
// Admin uncached reads and writes
// ---------------------------------------------------------------------------

type AdminListOptions = { q?: string; status?: "draft" | "published"; page?: number };

/**
 * Every client with its place in the whole list (0 first) as `position`, computed in the same
 * statement as the rows it is read with, so the two always agree.
 */
function placedClients() {
  return db.$with("placed").as(
    db
      .select({
        ...getTableColumns(clients),
        position:
          sql<number>`(row_number() over (order by ${clients.displayOrder}, ${clients.createdAt}, ${clients.id}) - 1)::int`.as(
            "position",
          ),
      })
      .from(clients),
  );
}

type AdminNeighbour = { id: string; name: string; position: number };

/**
 * The admin list, each client with its place in the whole list (0 first), which is what a typed
 * display order means. The stored display_order only matches it after a renumbering; seeded or
 * older data can be numbered from 1, all 0, or have gaps. `before` and `after` are the clients
 * just beyond this page in the same view, so the first and last rows can move across the edge.
 */
export async function listClientsAdmin(opts: AdminListOptions = {}): Promise<{
  clients: (Client & { position: number })[];
  before: AdminNeighbour | null;
  after: AdminNeighbour | null;
  total: number;
  page: number;
  pageCount: number;
}> {
  const pageSize = 20;
  const page = Math.max(1, opts.page ?? 1);
  const placed = placedClients();
  const where = and(
    opts.status ? eq(placed.status, opts.status) : undefined,
    opts.q
      ? or(ilike(placed.name, `%${opts.q}%`), ilike(placed.industry, `%${opts.q}%`))
      : undefined,
  );
  const start = (page - 1) * pageSize;
  // One row more on each side of the page (none before the first page).
  const skip = start > 0 ? 1 : 0;
  const [window, totals] = await Promise.all([
    db
      .with(placed)
      .select()
      .from(placed)
      .where(where)
      .orderBy(asc(placed.position))
      .limit(pageSize + skip + 1)
      .offset(start - skip),
    db.with(placed).select({ value: count() }).from(placed).where(where),
  ]);
  const neighbour = (row: (typeof window)[number] | undefined): AdminNeighbour | null =>
    row ? { id: row.id, name: row.name, position: row.position } : null;
  const total = Number(totals[0]?.value ?? 0);
  return {
    clients: window.slice(skip, skip + pageSize),
    before: skip ? neighbour(window[0]) : null,
    after: neighbour(window[skip + pageSize]),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** A client's place in the whole list (0 first), or null when it does not exist. */
export async function getClientPosition(id: string): Promise<number | null> {
  const placed = placedClients();
  const [row] = await db
    .with(placed)
    .select({ position: placed.position })
    .from(placed)
    .where(eq(placed.id, id));
  return row?.position ?? null;
}

export async function getClientById(
  id: string,
): Promise<(Client & { milestones: ClientMilestone[] }) | null> {
  const rows = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
  const client = rows[0];
  if (!client) return null;
  const milestones = await db
    .select()
    .from(clientMilestones)
    .where(eq(clientMilestones.clientId, id))
    .orderBy(asc(clientMilestones.sortOrder));
  return { ...client, milestones };
}

/** Whether another client already has this slug. */
export async function isSlugTaken(slug: string, excludeId?: string): Promise<boolean> {
  const rows = await db
    .select({ id: clients.id })
    .from(clients)
    .where(
      excludeId
        ? and(eq(clients.slug, slug), not(eq(clients.id, excludeId)))
        : eq(clients.slug, slug),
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
  const root = slugify(base) || "client";
  let candidate = root;
  let suffix = 2;
  while (await isSlugTaken(candidate)) {
    candidate = slugWithSuffix(root, suffix++);
  }
  return candidate;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Serializes every write to the client order (a create, a typed position, a move) until the
 * transaction ends. Without it a create could read the highest number, a move could then renumber
 * the list, and the create would land in the middle of it.
 */
async function lockClientOrder(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('clients.display_order'))`);
}

/**
 * Every client in CLIENT_ORDER, with all client rows locked first, always in id order (one lock
 * order for every request, so they cannot deadlock). The order is read in a second statement:
 * under READ COMMITTED a locking SELECT that had to wait returns the rows' newest values but keeps
 * the order it sorted them in before waiting, and renumbering from that would undo the other
 * write. A new statement sees everything committed before it.
 */
async function lockedClientOrder(tx: Tx) {
  await tx.select({ id: clients.id }).from(clients).orderBy(asc(clients.id)).for("update");
  return tx
    .select({
      id: clients.id,
      slug: clients.slug,
      status: clients.status,
      displayOrder: clients.displayOrder,
    })
    .from(clients)
    .orderBy(...CLIENT_ORDER);
}

/** Writes new display_order values (from swapAndRenumber or moveToPosition). */
async function writeOrder(tx: Tx, writes: { id: string; displayOrder: number }[]): Promise<void> {
  for (const write of writes) {
    await tx
      .update(clients)
      // Order is not an edit to the case study, so updated_at (the sitemap's lastModified) stays.
      .set({ displayOrder: write.displayOrder, updatedAt: sql`${clients.updatedAt}` })
      .where(eq(clients.id, write.id));
  }
}

/** Moves a client to a position (0 is first) and returns the display_order it ends up with. */
async function placeClient(tx: Tx, id: string, position: number): Promise<number> {
  const rows = await lockedClientOrder(tx);
  await writeOrder(tx, moveToPosition(rows, id, position) ?? []);
  return Math.max(0, Math.min(Math.trunc(position), rows.length - 1));
}

/**
 * Inserts a client. Without a displayOrder it goes last; with one it is moved to that position
 * and the others are renumbered around it. Holds the order lock, so it cannot interleave with a
 * move or another create.
 */
export async function createClient(data: NewClient): Promise<Client> {
  return db.transaction(async (tx) => {
    await lockClientOrder(tx);
    const [last] = await tx
      .select({ next: sql<number>`coalesce(max(${clients.displayOrder}), -1) + 1` })
      .from(clients);
    const [row] = await tx
      .insert(clients)
      .values({ ...data, displayOrder: Number(last?.next ?? 0) })
      .returning();
    if (data.displayOrder === undefined) return row!;
    return { ...row!, displayOrder: await placeClient(tx, row!.id, data.displayOrder) };
  });
}

/**
 * Updates a client. A displayOrder is a position, like a create's: the client is moved there and
 * the others renumbered, under the order lock. Without one, a plain update.
 */
export async function updateClient(id: string, data: Partial<NewClient>): Promise<Client | null> {
  const { displayOrder, ...fields } = data;
  if (displayOrder === undefined) {
    const rows = await db
      .update(clients)
      .set({ ...fields, updatedAt: new Date() })
      .where(eq(clients.id, id))
      .returning();
    return rows[0] ?? null;
  }
  return db.transaction(async (tx) => {
    await lockClientOrder(tx);
    const [row] = await tx
      .update(clients)
      .set({ ...fields, updatedAt: new Date() })
      .where(eq(clients.id, id))
      .returning();
    if (!row) return null;
    return { ...row, displayOrder: await placeClient(tx, id, displayOrder) };
  });
}

type OrderedClient = Pick<Client, "id" | "slug" | "status">;

/**
 * Swaps two clients' places in CLIENT_ORDER (the admin's "move up" and "move down" pass the
 * neighbour shown in the table) and renumbers every client (swapAndRenumber), in one transaction
 * under the order lock, reading the order fresh (lockedClientOrder). Returns the two clients, or
 * null when either does not exist.
 */
export async function swapClientOrder(
  id: string,
  otherId: string,
): Promise<[OrderedClient, OrderedClient] | null> {
  return db.transaction(async (tx) => {
    await lockClientOrder(tx);
    const rows = await lockedClientOrder(tx);
    const writes = swapAndRenumber(rows, id, otherId);
    const first = rows.find((row) => row.id === id);
    const second = rows.find((row) => row.id === otherId);
    if (!writes || !first || !second) return null;
    await writeOrder(tx, writes);
    return [first, second];
  });
}

/**
 * Deletes a client and numbers the rest 0, 1, 2... again under the order lock, so stored numbers
 * stay the same as places (no gap where the client was).
 */
export async function deleteClient(id: string): Promise<Client | null> {
  return db.transaction(async (tx) => {
    await lockClientOrder(tx);
    const [row] = await tx.delete(clients).where(eq(clients.id, id)).returning();
    if (!row) return null;
    await writeOrder(tx, renumber(await lockedClientOrder(tx)));
    return row;
  });
}

/**
 * Replaces all milestones for a client atomically. Null when the client does not exist (or is
 * deleted while this waits).
 *
 * The client row is locked first (FOR KEY SHARE: it blocks a delete, not an edit), the same row a
 * client delete locks first. Otherwise this could delete the old milestones, a client delete could
 * then wait on those rows, and this insert's foreign key check would wait on the deleted client:
 * a deadlock, and the delete failed with a 500.
 */
export async function upsertMilestones(
  clientId: string,
  milestones: Omit<NewClientMilestone, "clientId">[],
): Promise<ClientMilestone[] | null> {
  return db.transaction(async (tx) => {
    const [client] = await tx
      .select({ id: clients.id })
      .from(clients)
      .where(eq(clients.id, clientId))
      .for("key share");
    if (!client) return null;
    await tx.delete(clientMilestones).where(eq(clientMilestones.clientId, clientId));
    if (milestones.length === 0) return [];
    return tx
      .insert(clientMilestones)
      .values(milestones.map((m, i) => ({ ...m, clientId, sortOrder: m.sortOrder ?? i })))
      .returning();
  });
}
