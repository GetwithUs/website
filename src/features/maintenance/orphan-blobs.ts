import { del, list, type ListBlobResultBlob } from "@vercel/blob";
import { env } from "@/config/env";
import { findReferencedUploadIds } from "@/features/maintenance/blob-references";
import { internal } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { err, ok, type Result } from "@/lib/result";

/** Only the admin upload folders are ever swept. */
const PREFIXES = ["blog/", "clients/"] as const;
/** An upload younger than this may belong to a form that is still open, so it is never a candidate. */
const MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A ceiling per run, so a mistake can never empty the store in one go. */
const MAX_DELETES_PER_RUN = 50;
const MAX_LIST_PAGES = 20;

export type OrphanBlobSweep = {
  /** "report" logs the orphans and deletes nothing; "delete" also removes them. */
  mode: "report" | "delete";
  /** Uploads older than 7 days under blog/ and clients/ with an upload's UUID file name. */
  candidates: number;
  /** Pathnames of candidates that nothing in the database mentions. */
  orphans: string[];
  deleted: number;
};

/**
 * Deleting is opt-in: BLOB_CLEANUP_DELETE=1, and only on the production
 * deployment, whose database is the one that references the store's files. A
 * preview or a laptop may share the Blob token with another database, where every
 * production image would look unreferenced. Read here rather than in
 * @/config/env so the switch stays next to the only code it controls.
 */
export function blobDeletionEnabled(): boolean {
  // eslint-disable-next-line no-restricted-properties -- opt-in switch for this job only, see above
  const flag = process.env.BLOB_CLEANUP_DELETE;
  return flag === "1" && env.VERCEL_ENV === "production";
}

/**
 * The lowercased UUID of a file the upload routes stored (`blog/<uuid>.<ext>`),
 * or null for any other name. Only such files are ever swept: their UUID is what
 * the database is searched for, and a file named some other way (put there by
 * hand) is never treated as unused.
 */
export function uploadId(pathname: string): string | null {
  const name = pathname.slice(pathname.lastIndexOf("/") + 1);
  const match = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[a-z0-9]+$/i.exec(
    name,
  );
  return match ? match[1].toLowerCase() : null;
}

async function listUploads(): Promise<ListBlobResultBlob[]> {
  const blobs: ListBlobResultBlob[] = [];
  for (const prefix of PREFIXES) {
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const result = await list({ prefix, cursor, limit: 1000 });
      blobs.push(...result.blobs);
      if (!result.hasMore || !result.cursor) break;
      cursor = result.cursor;
    }
  }
  return blobs;
}

/**
 * Finds images uploaded from the admin that nothing uses any more (an upload
 * abandoned before saving, or replaced by another), and deletes them when
 * deletion is switched on. A blob is a candidate only under blog/ or clients/,
 * only with an upload's UUID file name, and only when older than 7 days; it is
 * kept whenever its UUID appears in a file name anywhere in the database, and
 * nothing is deleted if that check fails or finds no reference at all.
 */
export async function sweepOrphanBlobs(
  now: Date,
  deleteEnabled: boolean,
): Promise<Result<OrphanBlobSweep | null>> {
  if (!env.BLOB_READ_WRITE_TOKEN) return ok(null);
  const mode = deleteEnabled ? "delete" : "report";

  let uploads: ListBlobResultBlob[];
  try {
    uploads = await listUploads();
  } catch (error) {
    return err(internal(error));
  }
  const cutoff = now.getTime() - MIN_AGE_MS;
  const candidates = uploads.filter(
    (blob) =>
      PREFIXES.some((prefix) => blob.pathname.startsWith(prefix)) &&
      uploadId(blob.pathname) !== null &&
      new Date(blob.uploadedAt).getTime() < cutoff,
  );
  if (candidates.length === 0) return ok({ mode, candidates: 0, orphans: [], deleted: 0 });

  const referenced = await findReferencedUploadIds();
  if (!referenced.ok) return referenced;
  // Old uploads exist but nothing at all mentions one: more likely an empty or swapped
  // database (a restore, a branch) than a site with no images in use. Treat it as a
  // failed check, so nothing is deleted.
  if (referenced.data.size === 0) {
    return err(
      internal(
        new Error(
          `${candidates.length} old uploads and no reference to any upload in the database`,
        ),
      ),
    );
  }
  const orphans = candidates.filter((blob) => {
    const id = uploadId(blob.pathname);
    return id !== null && !referenced.data.has(id);
  });
  const result = {
    mode,
    candidates: candidates.length,
    orphans: orphans.map((blob) => blob.pathname),
    deleted: 0,
  } satisfies OrphanBlobSweep;
  if (orphans.length === 0) return ok(result);

  if (!deleteEnabled) {
    logger.info("Orphan blobs found; not deleted (BLOB_CLEANUP_DELETE is off)", {
      orphans: result.orphans,
    });
    return ok(result);
  }

  const doomed = orphans.slice(0, MAX_DELETES_PER_RUN);
  try {
    await del(doomed.map((blob) => blob.url));
  } catch (error) {
    return err(internal(error));
  }
  logger.info("Orphan blobs deleted", { deleted: doomed.map((blob) => blob.pathname) });
  return ok({ ...result, deleted: doomed.length });
}
