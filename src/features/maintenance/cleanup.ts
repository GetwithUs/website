import { deleteUnverifiedLeadsBefore } from "@/features/leads/repository";
import {
  blobDeletionEnabled,
  sweepOrphanBlobs,
  type OrphanBlobSweep,
} from "@/features/maintenance/orphan-blobs";
import { deleteSpentVerificationsBefore } from "@/features/verification/repository";
import { logger } from "@/lib/logger";
import { ok, type Result } from "@/lib/result";
import { deleteRateLimitsBefore } from "@/server/rate-limit-store";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The daily cleanup: unverified leads older than 7 days (30 when their code
 * email failed, so the team can still reply), consumed or expired verification
 * codes older than 1 day, rate-limit rows older than 24 hours, and then admin
 * uploads nothing uses any more (only listed unless BLOB_CLEANUP_DELETE=1). The
 * Blob sweep runs last and its failure never undoes or hides the rest; it is
 * logged and reported as null.
 */
export async function runCleanup(now = new Date()): Promise<
  Result<{
    leads: number;
    verifications: number;
    rateLimits: number;
    orphanBlobs: OrphanBlobSweep | null;
  }>
> {
  const leads = await deleteUnverifiedLeadsBefore(
    new Date(now.getTime() - 7 * DAY_MS),
    new Date(now.getTime() - 30 * DAY_MS),
  );
  if (!leads.ok) return leads;
  const verifications = await deleteSpentVerificationsBefore(new Date(now.getTime() - DAY_MS));
  if (!verifications.ok) return verifications;
  const rateLimits = await deleteRateLimitsBefore(new Date(now.getTime() - DAY_MS));
  if (!rateLimits.ok) return rateLimits;
  const blobs = await sweepOrphanBlobs(now, blobDeletionEnabled());
  if (!blobs.ok) logger.error("Orphan blob sweep failed; nothing deleted", { error: blobs.error });
  return ok({
    leads: leads.data,
    verifications: verifications.data,
    rateLimits: rateLimits.data,
    orphanBlobs: blobs.ok ? blobs.data : null,
  });
}
