import { sql } from "drizzle-orm";
import { dbError } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { db } from "@/server/db/client";

/**
 * Which of `keys` appear anywhere in the database, ignoring case. Every row of
 * every table in the app's schema is read as text, so a URL counts wherever it
 * is kept: blog covers and Markdown bodies, client logos, covers, case studies
 * and milestones, and any column added later. Over-matching only keeps a file,
 * which is the safe direction for a cleanup.
 */
export async function findReferencedKeys(keys: readonly string[]): Promise<Result<Set<string>>> {
  if (keys.length === 0) return ok(new Set());
  try {
    const tables = await db.execute<{ name: string }>(
      sql`select tablename as name from pg_tables where schemaname = current_schema()`,
    );
    if (tables.length === 0) return ok(new Set(keys));
    const appearsIn = sql.join(
      tables.map(
        ({ name }) =>
          sql`exists (select 1 from ${sql.identifier(name)} as t where strpos(lower(t::text), lower(k.key)) > 0)`,
      ),
      sql` or `,
    );
    const list = sql.join(
      keys.map((key) => sql`${key}`),
      sql`, `,
    );
    const rows = await db.execute<{ key: string }>(
      sql`select k.key from unnest(array[${list}]::text[]) as k(key) where ${appearsIn}`,
    );
    return ok(new Set(rows.map((row) => row.key)));
  } catch (error) {
    return err(dbError(error));
  }
}
