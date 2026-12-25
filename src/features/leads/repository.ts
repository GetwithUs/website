import {
  and,
  count,
  desc,
  eq,
  exists,
  ilike,
  isNull,
  lt,
  ne,
  not,
  or,
  type SQL,
} from "drizzle-orm";
import { toLead, toLeadEvent } from "@/features/leads/mappers";
import type {
  Lead,
  LeadEvent,
  LeadEventType,
  LeadSource,
  LeadStatus,
  NewLead,
} from "@/features/leads/types";
import { dbError } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { db } from "@/server/db/client";
import { emailVerifications, leadEvents, leads } from "@/server/db/schema";

function leadValues(lead: NewLead) {
  return {
    source: lead.source,
    name: lead.name,
    email: lead.email,
    company: lead.company ?? null,
    phone: lead.phone ?? null,
    services: lead.services ?? [],
    message: lead.message ?? null,
    budgetRange: lead.budgetRange ?? null,
    timeline: lead.timeline ?? null,
    existingUrl: lead.existingUrl ?? null,
    referral: lead.referral ?? null,
    meta: lead.meta ?? {},
  };
}

/**
 * Inserts a lead awaiting verification, its first verification code, and the
 * `created` event, in one transaction. Returns the lead and the code's ID.
 */
export async function createLeadWithVerification(
  lead: NewLead,
  verification: { codeHash: string; expiresAt: Date },
): Promise<Result<{ lead: Lead; verificationId: string }>> {
  try {
    const created = await db.transaction(async (tx) => {
      const [row] = await tx.insert(leads).values(leadValues(lead)).returning();
      const [code] = await tx
        .insert(emailVerifications)
        .values({ leadId: row.id, ...verification })
        .returning({ id: emailVerifications.id });
      await tx.insert(leadEvents).values({
        leadId: row.id,
        type: "created",
        actor: "client",
        data: { source: lead.source },
      });
      return { lead: toLead(row), verificationId: code.id };
    });
    return ok(created);
  } catch (error) {
    return err(dbError(error));
  }
}

/**
 * Inserts a lead that a trusted system already verified, with `created` and
 * `verified` events. With an idempotency key that an earlier lead already holds,
 * nothing is written and that lead comes back with `created: false`. The unique
 * constraint makes a concurrent retry wait for the first insert, then find it.
 */
export async function createVerifiedLead(
  lead: NewLead,
  verifiedAt: Date,
  idempotencyKey?: string,
): Promise<Result<{ lead: Lead; created: boolean }>> {
  try {
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(leads)
        .values({
          ...leadValues(lead),
          status: "new",
          emailVerifiedAt: verifiedAt,
          idempotencyKey: idempotencyKey ?? null,
        })
        .onConflictDoNothing({ target: leads.idempotencyKey })
        .returning();
      if (!row) {
        const [first] = await tx
          .select()
          .from(leads)
          .where(eq(leads.idempotencyKey, idempotencyKey ?? ""))
          .limit(1);
        if (!first) throw new Error("Idempotency key conflict without a lead");
        return { lead: toLead(first), created: false };
      }
      await tx.insert(leadEvents).values([
        {
          leadId: row.id,
          type: "created",
          actor: "system",
          data: { source: lead.source, integration: lead.meta?.integration },
        },
        { leadId: row.id, type: "verified", actor: "system", data: { by: "integration" } },
      ]);
      return { lead: toLead(row), created: true };
    });
    return ok(created);
  } catch (error) {
    return err(dbError(error));
  }
}

/** A lead by ID, or null. */
export async function findLeadById(id: string): Promise<Result<Lead | null>> {
  try {
    const [row] = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
    return ok(row ? toLead(row) : null);
  } catch (error) {
    return err(dbError(error));
  }
}

/** What happened when a correct code was redeemed. */
export type VerificationOutcome =
  | { outcome: "verified"; lead: Lead }
  | { outcome: "already_verified"; lead: Lead }
  /** The lead left `pending_verification` some other way, for example an admin changed its status. */
  | { outcome: "conflict" }
  /** The code was consumed in the meantime, for example by a resend. */
  | { outcome: "code_spent" }
  | { outcome: "gone" };

/**
 * Redeems a correct code in one transaction: locks the lead, consumes the code
 * only if it is still unconsumed, moves the lead from `pending_verification` to
 * `new`, and writes the `verified` event. A second request for the same lead
 * waits for the lock and then sees the lead verified, so it writes nothing.
 *
 * The lock is FOR NO KEY UPDATE, not FOR UPDATE: inserting a row that references
 * the lead (a resend's new code) takes FOR KEY SHARE on it, which FOR UPDATE
 * would block while this transaction waits on that resend's code rows, a
 * deadlock. Two verifications still exclude each other.
 */
export async function completeVerification(
  leadId: string,
  verificationId: string,
  now: Date,
): Promise<Result<VerificationOutcome>> {
  try {
    const outcome = await db.transaction(async (tx): Promise<VerificationOutcome> => {
      const [current] = await tx
        .select()
        .from(leads)
        .where(eq(leads.id, leadId))
        .for("no key update");
      if (!current) return { outcome: "gone" };
      if (current.emailVerifiedAt) return { outcome: "already_verified", lead: toLead(current) };
      if (current.status !== "pending_verification") return { outcome: "conflict" };

      const [consumed] = await tx
        .update(emailVerifications)
        .set({ consumedAt: now })
        .where(
          and(
            eq(emailVerifications.id, verificationId),
            eq(emailVerifications.leadId, leadId),
            isNull(emailVerifications.consumedAt),
          ),
        )
        .returning({ id: emailVerifications.id });
      if (!consumed) return { outcome: "code_spent" };

      const [row] = await tx
        .update(leads)
        .set({ status: "new", emailVerifiedAt: now })
        .where(and(eq(leads.id, leadId), eq(leads.status, "pending_verification")))
        .returning();
      // The lead is locked and was pending, so this matches; never write the event if it did not.
      if (!row) return { outcome: "conflict" };
      await tx.insert(leadEvents).values({ leadId, type: "verified", actor: "client", data: {} });
      return { outcome: "verified", lead: toLead(row) };
    });
    return ok(outcome);
  } catch (error) {
    return err(dbError(error));
  }
}

/** Appends an event to a lead's timeline. */
export async function recordLeadEvent(
  leadId: string,
  type: LeadEventType,
  actor: string,
  data: Record<string, unknown> = {},
): Promise<Result<null>> {
  try {
    await db.insert(leadEvents).values({ leadId, type, actor, data });
    return ok(null);
  } catch (error) {
    return err(dbError(error));
  }
}

/**
 * Deletes leads still awaiting verification that were created before `cutoff`.
 * A lead whose code email failed (a `verification_send_failed` event) is a real
 * enquiry we let down, so the team was alerted and it is kept until
 * `failedSendCutoff` instead. Returns the count.
 */
export async function deleteUnverifiedLeadsBefore(
  cutoff: Date,
  failedSendCutoff: Date,
): Promise<Result<number>> {
  const sendFailed = exists(
    db
      .select({ id: leadEvents.id })
      .from(leadEvents)
      .where(and(eq(leadEvents.leadId, leads.id), eq(leadEvents.type, "verification_send_failed"))),
  );
  try {
    const deleted = await db
      .delete(leads)
      .where(
        and(
          eq(leads.status, "pending_verification"),
          or(
            lt(leads.createdAt, failedSendCutoff),
            and(lt(leads.createdAt, cutoff), not(sendFailed)),
          ),
        ),
      )
      .returning({ id: leads.id });
    return ok(deleted.length);
  } catch (error) {
    return err(dbError(error));
  }
}

export type LeadQuery = {
  status?: LeadStatus;
  source?: LeadSource;
  search?: string;
  offset: number;
  limit: number;
};

/** Escapes LIKE wildcards so a search for "50%" means the characters, not a pattern. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/**
 * One page of leads, newest first, with the total for pagination. Without a
 * status filter, leads still awaiting verification are left out: they are
 * unconfirmed and are deleted after 7 days (30 when their code email failed).
 */
export async function listLeads(
  query: LeadQuery,
): Promise<Result<{ leads: Lead[]; total: number }>> {
  const conditions: SQL[] = [
    query.status ? eq(leads.status, query.status) : ne(leads.status, "pending_verification"),
  ];
  if (query.source) conditions.push(eq(leads.source, query.source));
  if (query.search) {
    const pattern = likePattern(query.search);
    const match = or(
      ilike(leads.name, pattern),
      ilike(leads.email, pattern),
      ilike(leads.company, pattern),
    );
    if (match) conditions.push(match);
  }
  const where = and(...conditions);
  try {
    const [rows, [totals]] = await Promise.all([
      db
        .select()
        .from(leads)
        .where(where)
        .orderBy(desc(leads.createdAt))
        .limit(query.limit)
        .offset(query.offset),
      db.select({ value: count() }).from(leads).where(where),
    ]);
    return ok({ leads: rows.map(toLead), total: totals?.value ?? 0 });
  } catch (error) {
    return err(dbError(error));
  }
}

/** How many leads are in each status. Statuses with no leads are absent. */
export async function countLeadsByStatus(): Promise<Result<Partial<Record<LeadStatus, number>>>> {
  try {
    const rows = await db
      .select({ status: leads.status, value: count() })
      .from(leads)
      .groupBy(leads.status);
    return ok(Object.fromEntries(rows.map((row) => [row.status, row.value])));
  } catch (error) {
    return err(dbError(error));
  }
}

/** The timeline events of one lead, newest first. */
export async function listLeadEvents(leadId: string): Promise<Result<LeadEvent[]>> {
  try {
    const rows = await db
      .select()
      .from(leadEvents)
      .where(eq(leadEvents.leadId, leadId))
      .orderBy(desc(leadEvents.createdAt));
    return ok(rows.map(toLeadEvent));
  } catch (error) {
    return err(dbError(error));
  }
}

/**
 * Moves a lead to a new status and writes the `status_changed` event, in one
 * transaction. Returns the updated lead and the status it had before, or null
 * when the lead does not exist. A change to the current status is a no-op.
 */
export async function updateLeadStatus(
  leadId: string,
  to: LeadStatus,
  actor: string,
): Promise<Result<{ lead: Lead; from: LeadStatus } | null>> {
  try {
    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(leads).where(eq(leads.id, leadId)).for("update");
      if (!current) return null;
      // Choosing the status the lead already has changes nothing and records nothing.
      if (current.status === to) return { lead: toLead(current), from: current.status };
      const [row] = await tx
        .update(leads)
        .set({ status: to })
        .where(eq(leads.id, leadId))
        .returning();
      await tx
        .insert(leadEvents)
        .values({ leadId, type: "status_changed", actor, data: { from: current.status, to } });
      return { lead: toLead(row), from: current.status };
    });
    return ok(updated);
  } catch (error) {
    return err(dbError(error));
  }
}
