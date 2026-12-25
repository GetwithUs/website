import { and, asc, count, eq, ilike, not, or, sql } from "drizzle-orm";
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
import { slugify } from "@/features/blog/slug";
import { swapAndRenumber } from "@/features/clients/order";

export const CLIENTS_TAG = "clients";
export { slugify };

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

export async function listClientsAdmin(opts: AdminListOptions = {}): Promise<{
  clients: Client[];
  total: number;
  page: number;
  pageCount: number;
}> {
  const pageSize = 20;
  const page = Math.max(1, opts.page ?? 1);
  const where = and(
    opts.status ? eq(clients.status, opts.status) : undefined,
    opts.q
      ? or(ilike(clients.name, `%${opts.q}%`), ilike(clients.industry, `%${opts.q}%`))
      : undefined,
  );
  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(clients)
      .where(where)
      .orderBy(...CLIENT_ORDER)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(clients).where(where),
  ]);
  const total = Number(totals[0]?.value ?? 0);
  return { clients: rows, total, page, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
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
 * A free slug from a base, suffixed -2, -3... when taken. Only for slugs the server generates (a
 * create without one); a slug the admin chose is checked with isSlugTaken and never renamed.
 */
export async function uniqueSlug(base: string): Promise<string> {
  const root = slugify(base) || "client";
  let candidate = root;
  let suffix = 2;
  while (await isSlugTaken(candidate)) {
    candidate = `${root}-${suffix++}`;
  }
  return candidate;
}

/** The display_order that puts a new client after every existing one. */
export async function nextDisplayOrder(): Promise<number> {
  const [row] = await db
    .select({ next: sql<number>`coalesce(max(${clients.displayOrder}), -1) + 1` })
    .from(clients);
  return Number(row?.next ?? 0);
}

export async function createClient(data: NewClient): Promise<Client> {
  const rows = await db.insert(clients).values(data).returning();
  return rows[0]!;
}

export async function updateClient(id: string, data: Partial<NewClient>): Promise<Client | null> {
  const rows = await db
    .update(clients)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(clients.id, id))
    .returning();
  return rows[0] ?? null;
}

type OrderedClient = Pick<Client, "id" | "slug" | "status">;

/**
 * Swaps two clients' places in CLIENT_ORDER (the admin's "move up" and "move down" pass the
 * neighbour shown in the table) and renumbers every client (swapAndRenumber), in one transaction.
 *
 * Two admins reordering at once must queue, and the second must work from the order the first
 * wrote. So every client row is locked first, always in id order (one lock order for every
 * request, so they cannot deadlock), and the order is read in a second statement. Under READ
 * COMMITTED a locking SELECT that had to wait returns the rows' newest values but keeps the order
 * it sorted them in before waiting; renumbering from that stale order would undo the other move.
 * A new statement sees everything committed before it. Returns the two clients, or null when
 * either does not exist.
 */
export async function swapClientOrder(
  id: string,
  otherId: string,
): Promise<[OrderedClient, OrderedClient] | null> {
  return db.transaction(async (tx) => {
    await tx.select({ id: clients.id }).from(clients).orderBy(asc(clients.id)).for("update");
    const rows = await tx
      .select({
        id: clients.id,
        slug: clients.slug,
        status: clients.status,
        displayOrder: clients.displayOrder,
      })
      .from(clients)
      .orderBy(...CLIENT_ORDER);
    const writes = swapAndRenumber(rows, id, otherId);
    const first = rows.find((row) => row.id === id);
    const second = rows.find((row) => row.id === otherId);
    if (!writes || !first || !second) return null;
    for (const write of writes) {
      await tx
        .update(clients)
        // Order is not an edit to the case study, so updated_at (the sitemap's lastModified) stays.
        .set({ displayOrder: write.displayOrder, updatedAt: sql`${clients.updatedAt}` })
        .where(eq(clients.id, write.id));
    }
    return [first, second];
  });
}

export async function deleteClient(id: string): Promise<Client | null> {
  const rows = await db.delete(clients).where(eq(clients.id, id)).returning();
  return rows[0] ?? null;
}

/** Replaces all milestones for a client atomically. */
export async function upsertMilestones(
  clientId: string,
  milestones: Omit<NewClientMilestone, "clientId">[],
): Promise<ClientMilestone[]> {
  return db.transaction(async (tx) => {
    await tx.delete(clientMilestones).where(eq(clientMilestones.clientId, clientId));
    if (milestones.length === 0) return [];
    return tx
      .insert(clientMilestones)
      .values(milestones.map((m, i) => ({ ...m, clientId, sortOrder: m.sortOrder ?? i })))
      .returning();
  });
}
