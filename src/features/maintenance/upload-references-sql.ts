import { sql, type SQL } from "drizzle-orm";

/*
 * The SQL behind findReferencedUploadIds, kept free of app imports so the
 * end-to-end suite can run exactly this query against a real database.
 */

/**
 * An upload's file name as the upload routes create it: a random UUID and an
 * extension, for example `3f6c2a7e-0d1b-4a8e-9c55-2b1f0e7d4a10.jpg`. Postgres
 * regex syntax; captures the UUID.
 */
const UPLOAD_NAME = String.raw`([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[a-z0-9]`;

/** The tables in the app's schema, as `{ name }` rows. */
export const appTablesQuery = sql`select tablename as name from pg_tables where schemaname = current_schema()`;

/**
 * The distinct lowercased UUIDs of every upload file name in `tables`, as `{ id }`
 * rows. Each table is read once, every row as text, so every column counts, and
 * only the matches leave the database.
 */
export function uploadIdsQuery(tables: readonly string[]): SQL {
  const rows = sql.join(
    tables.map((name) => sql`select t::text as body from ${sql.identifier(name)} as t`),
    sql` union all `,
  );
  return sql`select distinct lower(m[1]) as id
    from (${rows}) as everything
    cross join lateral regexp_matches(everything.body, ${UPLOAD_NAME}, 'gi') as m`;
}
