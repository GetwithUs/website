import { appTablesQuery, uploadIdsQuery } from "@/features/maintenance/upload-references-sql";
import { dbError, internal } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { db } from "@/server/db/client";

/** Tables that must exist for this to be the app's own database. */
const CONTENT_TABLES = ["blog_posts", "clients"];

/**
 * The UUIDs of every upload file name mentioned anywhere in the database,
 * lowercased. Every row of every table in the app's schema is read once, as
 * text, so a URL counts wherever it is kept: blog covers and Markdown bodies,
 * client logos, covers, case studies and milestones, and any column added
 * later. A database that does not look like the app's (the content tables are
 * missing) is an error, so a wrong connection can never make every upload look unused.
 */
export async function findReferencedUploadIds(): Promise<Result<Set<string>>> {
  try {
    const tables = await db.execute<{ name: string }>(appTablesQuery);
    const names = tables.map((table) => table.name);
    if (!CONTENT_TABLES.every((name) => names.includes(name))) {
      return err(internal(new Error("The blog and client tables are missing")));
    }
    const found = await db.execute<{ id: string }>(uploadIdsQuery(names));
    return ok(new Set(found.map((row) => row.id)));
  } catch (error) {
    return err(dbError(error));
  }
}
