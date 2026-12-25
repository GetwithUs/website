import { createElement } from "react";
import { confirmedHeadline } from "@/content/forms";
import { verifiedLeadFacts } from "@/features/leads/analytics";
import { issueFormToken, verifyFormToken, verifyTurnstile } from "@/features/leads/bot-checks";
import {
  countLeadsByStatus,
  createLeadWithVerification,
  createVerifiedLead,
  findLeadById,
  listLeadEvents,
  listLeads,
  recordLeadEvent,
  updateLeadStatus,
} from "@/features/leads/repository";
import type { IntegrationLead, LeadSubmission } from "@/features/leads/schema";
import { leadDetails } from "@/features/leads/summary";
import type { Lead, LeadEvent, LeadSource, LeadStatus, NewLead } from "@/features/leads/types";
import { notifyCodeEmailFailed, notifyLeadVerified } from "@/features/notifications/dispatch";
import { listDeliveriesForLead } from "@/features/notifications/repository";
import type { NotificationDelivery } from "@/features/notifications/types";
import { CODE_TTL_MS } from "@/features/verification/code";
import {
  addressRefused,
  isAddressRefusal,
  newCode,
  recordCodeEmailFailure,
  resendAvailableAt,
  sendCodeEmail,
} from "@/features/verification/service";
import { logger, maskEmail } from "@/lib/logger";
import { conflict, notFound } from "@/lib/errors";
import { err, ok, type Result } from "@/lib/result";
import { captureServerEvent } from "@/server/analytics";
import { sendEmail } from "@/server/email/client";
import { renderEmail } from "@/server/email/render";
import LeadConfirmed from "@/server/email/templates/LeadConfirmed";
import { checkRateLimits, rateLimit } from "@/server/rate-limit";
import { hashKey } from "@/server/request";

export type SubmitContext = {
  ip: string;
  ipHash: string;
  userAgent?: string;
  locale?: string;
  requestId: string;
};

/**
 * `codeSent` is false when the code email failed: the lead is still stored and the
 * team is alerted, and the code step offers Resend instead of a dead end.
 */
export type SubmitLeadResult = {
  leadId: string;
  email: string;
  resendAvailableAt: string;
  codeSent: boolean;
};

/** A signed form token for a form that has just been opened. */
export function formToken(): { token: string } {
  return { token: issueFormToken() };
}

function toNewLead(input: LeadSubmission, context: SubmitContext, turnstile: boolean): NewLead {
  const meta = {
    ipHash: context.ipHash,
    userAgent: context.userAgent,
    locale: context.locale,
    utm: input.utm,
    turnstile,
  };
  if (input.source === "contact") {
    return {
      source: "contact",
      name: input.name,
      email: input.email,
      company: input.company,
      services: input.services,
      message: input.message,
      meta,
    };
  }
  return {
    source: "brief",
    name: input.name,
    email: input.email,
    company: input.company,
    phone: input.phone,
    services: input.services,
    message: input.description,
    existingUrl: input.existingUrl,
    budgetRange: input.budgetRange,
    timeline: input.timeline,
    referral: input.referral,
    meta,
  };
}

/**
 * Accepts a contact message or project brief: runs the bot checks and rate
 * limits, stores the lead awaiting verification with its first code, and emails
 * the code. A filled honeypot gets a convincing success and nothing is stored.
 */
export async function submitLead(
  input: LeadSubmission,
  context: SubmitContext,
  now = new Date(),
): Promise<Result<SubmitLeadResult>> {
  if (input.website?.trim()) {
    logger.info("Honeypot submission ignored", {
      requestId: context.requestId,
      ipHash: context.ipHash,
    });
    return ok({
      leadId: crypto.randomUUID(),
      email: input.email,
      resendAvailableAt: resendAvailableAt(now),
      codeSent: true,
    });
  }

  const token = verifyFormToken(input.formToken, now);
  if (!token.ok) return token;

  const limited = await checkRateLimits([
    { key: `lead_create:ip:${context.ipHash}`, limit: 5, windowSeconds: 3600 },
    { key: `lead_create:email:${hashKey(input.email)}`, limit: 3, windowSeconds: 3600 },
  ]);
  if (!limited.ok) return limited;

  const turnstile = await verifyTurnstile(input.turnstileToken, context.ip);
  if (!turnstile.ok) return turnstile;

  const { code, codeHash } = newCode();
  const created = await createLeadWithVerification(
    toNewLead(input, context, turnstile.data.checked),
    {
      codeHash,
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
    },
  );
  if (!created.ok) return created;
  const { lead, verificationId } = created.data;
  const accepted = {
    leadId: lead.id,
    email: lead.email,
    resendAvailableAt: resendAvailableAt(now),
  };

  const sent = await sendCodeEmail(lead.email, code, { leadId: lead.id, verificationId });
  if (!sent.ok) {
    await recordCodeEmailFailure(lead.id, sent.error);
    if (isAddressRefusal(sent.error)) {
      // No such mailbox or domain: the visitor fixes the address and sends again. The
      // unconfirmed lead is cleaned up after 7 days like any other.
      logger.warn("Verification code address refused", {
        requestId: context.requestId,
        leadId: lead.id,
      });
      return err(addressRefused());
    }
    // The enquiry is stored, so it is not lost: the visitor can ask for a new code (or
    // enter this one if it arrives late) and the route alerts the team.
    logger.error("Verification code email failed", {
      requestId: context.requestId,
      leadId: lead.id,
      error: sent.error,
    });
    return ok({ ...accepted, codeSent: false });
  }
  await recordLeadEvent(lead.id, "verification_sent", "system");

  logger.info("Lead created, code sent", {
    requestId: context.requestId,
    leadId: lead.id,
    email: maskEmail(lead.email),
  });
  return ok({ ...accepted, codeSent: true });
}

/**
 * Tells the team that a visitor's code email failed, so a real enquiry is not left
 * waiting unseen. Runs after the response. At most one alert per lead per day:
 * the claim is one atomic counter upsert, so two failures at the same moment
 * cannot both alert, or both stay quiet. Later failures are on the lead's timeline.
 */
export async function alertCodeEmailFailed(leadId: string, requestId: string): Promise<void> {
  const claim = await rateLimit({
    key: `alert:code_email:${leadId}`,
    limit: 1,
    windowSeconds: 24 * 60 * 60,
  });
  // Already alerted today. A database error is not a reason to stay quiet, so it goes on.
  if (!claim.ok && claim.error.code === "RATE_LIMITED") return;
  const found = await findLeadById(leadId);
  if (!found.ok || !found.data) {
    logger.error("Code email alert skipped: lead not readable", { requestId, leadId });
    return;
  }
  // Confirmed in the meantime, or already handled by the team.
  if (found.data.status !== "pending_verification") return;
  const sent = await notifyCodeEmailFailed(found.data, { requestId });
  if (!sent.ok) logger.error("Code email alert failed", { requestId, leadId, error: sent.error });
}

/** Whether a stored API lead is the one `input` describes, field for field. */
function sameIntegrationLead(lead: Lead, input: IntegrationLead): boolean {
  const pairs: [unknown, unknown][] = [
    [lead.name, input.name],
    [lead.email, input.email],
    [lead.company, input.company ?? null],
    [lead.phone, input.phone ?? null],
    [lead.services.join(","), input.services.join(",")],
    [lead.message, input.message ?? null],
    [lead.budgetRange, input.budgetRange ?? null],
    [lead.timeline, input.timeline ?? null],
    [lead.meta.integration ?? null, input.integration ?? null],
  ];
  return pairs.every(([stored, sent]) => stored === sent);
}

/**
 * Stores a lead from the agency's own systems; the caller already verified the
 * contact. A repeat of an earlier request's idempotency key returns that first
 * lead with `replayed: true` and stores nothing; the same key with a different
 * lead is a CONFLICT, so a client bug cannot silently drop a lead.
 */
export async function createIntegrationLead(
  input: IntegrationLead,
  options: { idempotencyKey?: string; now?: Date } = {},
): Promise<Result<{ lead: Lead; replayed: boolean }>> {
  const stored = await createVerifiedLead(
    {
      source: "api",
      name: input.name,
      email: input.email,
      company: input.company,
      phone: input.phone,
      services: input.services,
      message: input.message,
      budgetRange: input.budgetRange,
      timeline: input.timeline,
      meta: { integration: input.integration },
    },
    options.now ?? new Date(),
    options.idempotencyKey,
  );
  if (!stored.ok) return stored;
  const { lead, created } = stored.data;
  if (created) return ok({ lead, replayed: false });
  if (!sameIntegrationLead(lead, input)) {
    return err(
      conflict(
        "This Idempotency-Key was already used for a different lead. Send a new key for each new lead.",
      ),
    );
  }
  return ok({ lead, replayed: true });
}

/** Emails the person a copy of what they sent, after their address is confirmed. */
async function sendLeadConfirmation(lead: Lead, requestId: string): Promise<void> {
  const { html, text } = await renderEmail(
    createElement(LeadConfirmed, { name: lead.name, details: leadDetails(lead, "client") }),
  );
  const sent = await sendEmail({
    to: lead.email,
    subject: confirmedHeadline,
    html,
    text,
  });
  if (!sent.ok)
    logger.error("Confirmation email failed", { requestId, leadId: lead.id, error: sent.error });
}

/**
 * Work that follows a newly verified lead, run after the response is sent: the
 * client's confirmation email (not for API leads), the team notifications, and
 * the analytics event. Each runs on its own, so one that throws never stops the
 * others (the team still hears about the lead if the confirmation email fails).
 * Failures are logged and never reach the client.
 */
export async function handleLeadVerified(lead: Lead, requestId: string): Promise<void> {
  const steps: (() => Promise<unknown>)[] = [
    () => notifyLeadVerified(lead, { requestId }),
    () => captureServerEvent("lead_verified", lead.id, verifiedLeadFacts(lead)),
  ];
  if (lead.source !== "api") steps.unshift(() => sendLeadConfirmation(lead, requestId));
  // async turns a step that throws straight away into a rejection, like one that fails later.
  const results = await Promise.allSettled(steps.map(async (step) => step()));
  for (const result of results) {
    if (result.status === "rejected") {
      logger.error("Lead follow-up failed", { requestId, leadId: lead.id, error: result.reason });
    }
  }
}

/** Leads per page in the admin table. */
const LEADS_PAGE_SIZE = 25;

export type LeadFilters = { status?: LeadStatus; source?: LeadSource; q?: string; page: number };

/** One page of the admin leads table. */
export async function listLeadsPage(
  filters: LeadFilters,
): Promise<Result<{ leads: Lead[]; total: number; page: number; pageCount: number }>> {
  const page = Math.max(1, filters.page);
  const result = await listLeads({
    status: filters.status,
    source: filters.source,
    search: filters.q,
    offset: (page - 1) * LEADS_PAGE_SIZE,
    limit: LEADS_PAGE_SIZE,
  });
  if (!result.ok) return result;
  const pageCount = Math.max(1, Math.ceil(result.data.total / LEADS_PAGE_SIZE));
  return ok({ ...result.data, page, pageCount });
}

/** Dashboard numbers: real counts per status and the five newest confirmed leads. */
export async function leadOverview(): Promise<
  Result<{ counts: Partial<Record<LeadStatus, number>>; recent: Lead[] }>
> {
  const [counts, recent] = await Promise.all([
    countLeadsByStatus(),
    listLeads({ offset: 0, limit: 5 }),
  ]);
  if (!counts.ok) return counts;
  if (!recent.ok) return recent;
  return ok({ counts: counts.data, recent: recent.data.leads });
}

/** Everything the lead detail page shows: the lead, its events, and notification deliveries. */
export async function leadWithTimeline(
  leadId: string,
): Promise<Result<{ lead: Lead; events: LeadEvent[]; deliveries: NotificationDelivery[] } | null>> {
  const found = await findLeadById(leadId);
  if (!found.ok) return found;
  if (!found.data) return ok(null);
  const [events, deliveries] = await Promise.all([
    listLeadEvents(leadId),
    listDeliveriesForLead(leadId),
  ]);
  if (!events.ok) return events;
  if (!deliveries.ok) return deliveries;
  return ok({ lead: found.data, events: events.data, deliveries: deliveries.data });
}

/** Changes a lead's status on behalf of an admin. The caller notifies the team after responding. */
export async function changeLeadStatus(
  leadId: string,
  to: LeadStatus,
  actor: string,
): Promise<Result<{ lead: Lead; from: LeadStatus }>> {
  const updated = await updateLeadStatus(leadId, to, actor);
  if (!updated.ok) return updated;
  if (!updated.data) return err(notFound("That lead no longer exists."));
  return ok(updated.data);
}

/** Adds an internal note, stored as a `note_added` event on the lead's timeline. */
export async function addLeadNote(
  leadId: string,
  body: string,
  actor: string,
): Promise<Result<null>> {
  const found = await findLeadById(leadId);
  if (!found.ok) return found;
  if (!found.data) return err(notFound("That lead no longer exists."));
  return recordLeadEvent(leadId, "note_added", actor, { body });
}
