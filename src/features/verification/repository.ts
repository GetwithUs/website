import { and, desc, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { toActiveVerification } from "@/features/leads/mappers";
import type { ActiveVerification } from "@/features/leads/types";
import { dbError } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { db } from "@/server/db/client";
import { emailVerifications, leads } from "@/server/db/schema";

/** The newest unconsumed code for a lead, or null when every code is used up. */
export async function findActiveVerification(
  leadId: string,
): Promise<Result<ActiveVerification | null>> {
  try {
    const [row] = await db
      .select()
      .from(emailVerifications)
      .where(and(eq(emailVerifications.leadId, leadId), isNull(emailVerifications.consumedAt)))
      .orderBy(desc(emailVerifications.createdAt))
      .limit(1);
    return ok(row ? toActiveVerification(row) : null);
  } catch (error) {
    return err(dbError(error));
  }
}

/** The time the most recent code for a lead was created, consumed or not. */
export async function latestCodeSentAt(leadId: string): Promise<Result<Date | null>> {
  try {
    const [row] = await db
      .select({ createdAt: emailVerifications.createdAt })
      .from(emailVerifications)
      .where(eq(emailVerifications.leadId, leadId))
      .orderBy(desc(emailVerifications.createdAt))
      .limit(1);
    return ok(row?.createdAt ?? null);
  } catch (error) {
    return err(dbError(error));
  }
}

/** Stores a wrong attempt; when `lock` is true the code is consumed and cannot be used again. */
export async function recordFailedAttempt(
  id: string,
  attempts: number,
  lock: boolean,
  now: Date,
): Promise<Result<null>> {
  try {
    await db
      .update(emailVerifications)
      .set({ attempts, ...(lock ? { consumedAt: now } : {}) })
      .where(eq(emailVerifications.id, id));
    return ok(null);
  } catch (error) {
    return err(dbError(error));
  }
}

/** Consumes a code without verifying (expired or locked), so the next attempt asks for a new one. */
export async function consumeVerification(id: string, now: Date): Promise<Result<null>> {
  try {
    await db
      .update(emailVerifications)
      .set({ consumedAt: now })
      .where(eq(emailVerifications.id, id));
    return ok(null);
  } catch (error) {
    return err(dbError(error));
  }
}

/** What happened when a new code was asked for. */
export type ReplaceOutcome =
  | { outcome: "replaced"; id: string }
  /** The last code is younger than the cooldown. */
  | { outcome: "cooldown"; retryAfterSeconds: number }
  | { outcome: "already_verified" }
  /** The lead left `pending_verification` some other way, for example an admin changed its status. */
  | { outcome: "handled" }
  | { outcome: "gone" };

/**
 * Issues a new code in one transaction: locks the lead, checks it still awaits
 * verification and that its last code is older than `cooldownMs`, consumes every
 * earlier code, and inserts the new one. The lock makes concurrent resends (and a
 * verification racing a resend) take turns, so the cooldown cannot be skipped by
 * sending twice at once. It is taken before any code row, like
 * completeVerification does, so the two never wait on each other in a cycle.
 */
export async function replaceVerification(
  leadId: string,
  codeHash: string,
  expiresAt: Date,
  now: Date,
  cooldownMs: number,
): Promise<Result<ReplaceOutcome>> {
  try {
    const outcome = await db.transaction(async (tx): Promise<ReplaceOutcome> => {
      const [lead] = await tx
        .select({ status: leads.status, emailVerifiedAt: leads.emailVerifiedAt })
        .from(leads)
        .where(eq(leads.id, leadId))
        .for("no key update");
      if (!lead) return { outcome: "gone" };
      if (lead.emailVerifiedAt) return { outcome: "already_verified" };
      if (lead.status !== "pending_verification") return { outcome: "handled" };

      const [latest] = await tx
        .select({ createdAt: emailVerifications.createdAt })
        .from(emailVerifications)
        .where(eq(emailVerifications.leadId, leadId))
        .orderBy(desc(emailVerifications.createdAt))
        .limit(1);
      const wait = latest ? latest.createdAt.getTime() + cooldownMs - now.getTime() : 0;
      if (wait > 0) return { outcome: "cooldown", retryAfterSeconds: Math.ceil(wait / 1000) };

      await tx
        .update(emailVerifications)
        .set({ consumedAt: now })
        .where(and(eq(emailVerifications.leadId, leadId), isNull(emailVerifications.consumedAt)));
      const [row] = await tx
        .insert(emailVerifications)
        .values({ leadId, codeHash, expiresAt })
        .returning({ id: emailVerifications.id });
      return { outcome: "replaced", id: row.id };
    });
    return ok(outcome);
  } catch (error) {
    return err(dbError(error));
  }
}

/** Deletes codes consumed or expired before `cutoff`. Returns the count. */
export async function deleteSpentVerificationsBefore(cutoff: Date): Promise<Result<number>> {
  try {
    const deleted = await db
      .delete(emailVerifications)
      .where(
        or(
          and(isNotNull(emailVerifications.consumedAt), lt(emailVerifications.consumedAt, cutoff)),
          lt(emailVerifications.expiresAt, cutoff),
        ),
      )
      .returning({ id: emailVerifications.id });
    return ok(deleted.length);
  } catch (error) {
    return err(dbError(error));
  }
}
