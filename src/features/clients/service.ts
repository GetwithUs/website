import { and, asc, count, desc, eq, ilike, not, or, sql } from "drizzle-orm";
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

export const CLIENTS_TAG = "clients";
export { slugify };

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
      .orderBy(asc(clients.displayOrder), asc(clients.createdAt))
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
      .orderBy(asc(clients.displayOrder), asc(clients.createdAt));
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
      .orderBy(asc(clients.displayOrder));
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
      .orderBy(asc(clients.displayOrder), asc(clients.createdAt));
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
      .orderBy(asc(clients.displayOrder), desc(clients.createdAt))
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

async function isSlugTaken(slug: string, excludeId?: string): Promise<boolean> {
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

/** Keeps an auto-generated slug unique without throwing away the requested base. */
export async function uniqueSlug(base: string, excludeId?: string): Promise<string> {
  const root = slugify(base) || "client";
  let candidate = root;
  let suffix = 2;
  while (await isSlugTaken(candidate, excludeId)) {
    candidate = `${root}-${suffix++}`;
  }
  return candidate;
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
