import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrationLead, LeadSubmission } from "@/features/leads/schema";
import type { Lead } from "@/features/leads/types";
import { emailError, rateLimited } from "@/lib/errors";

const repository = vi.hoisted(() => ({
  createLeadWithVerification: vi.fn(),
  createVerifiedLead: vi.fn(),
  findLeadById: vi.fn(),
  recordLeadEvent: vi.fn(),
}));
const sendEmail = vi.hoisted(() => vi.fn());
const rateLimit = vi.hoisted(() => vi.fn());
const notifyCodeEmailFailed = vi.hoisted(() => vi.fn());
vi.mock("@/features/leads/repository", () => repository);
vi.mock("@/server/email/client", () => ({ sendEmail }));
vi.mock("@/features/notifications/dispatch", () => ({ notifyCodeEmailFailed }));
vi.mock("@/features/notifications/repository", () => ({}));
vi.mock("@/server/analytics", () => ({}));
vi.mock("@/features/leads/bot-checks", () => ({
  issueFormToken: () => "token",
  verifyFormToken: () => ({ ok: true, data: null }),
  verifyTurnstile: async () => ({ ok: true, data: { checked: false } }),
}));
vi.mock("@/server/rate-limit", () => ({
  checkRateLimits: async () => ({ ok: true, data: null }),
  rateLimit,
}));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  maskEmail: (email: string) => email,
}));

const { alertCodeEmailFailed, createIntegrationLead, submitLead } =
  await import("@/features/leads/service");

const LEAD_ID = "11111111-1111-4111-8111-111111111111";
const CODE_ID = "22222222-2222-4222-8222-222222222222";

const lead: Lead = {
  id: LEAD_ID,
  source: "contact",
  status: "pending_verification",
  name: "Test Lead",
  email: "test.lead@example.com",
  emailVerifiedAt: null,
  company: null,
  phone: null,
  services: ["web-development"],
  message: "We need a new marketing site that our team can edit.",
  budgetRange: null,
  timeline: null,
  existingUrl: null,
  referral: null,
  meta: {},
  createdAt: new Date("2026-12-20T10:00:00Z"),
  updatedAt: new Date("2026-12-20T10:00:00Z"),
};

const submission = {
  source: "contact",
  name: lead.name,
  email: lead.email,
  services: lead.services,
  message: lead.message,
  formToken: "token",
} as LeadSubmission;

const context = { ip: "127.0.0.1", ipHash: "hash", requestId: "req-1" };
const now = new Date("2026-12-20T10:00:00Z");

beforeEach(() => {
  repository.createLeadWithVerification.mockResolvedValue({
    ok: true,
    data: { lead, verificationId: CODE_ID },
  });
  repository.recordLeadEvent.mockResolvedValue({ ok: true, data: null });
  repository.findLeadById.mockResolvedValue({ ok: true, data: lead });
  notifyCodeEmailFailed.mockResolvedValue({ ok: true, data: { notificationId: "n-1" } });
  rateLimit.mockResolvedValue({ ok: true, data: { remaining: 0 } });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("submitLead", () => {
  it("keeps the lead and says so when the code email fails", async () => {
    sendEmail.mockResolvedValue({
      ok: false,
      error: emailError({ name: "application_error", message: "Resend is down" }),
    });
    const result = await submitLead(submission, context, now);

    expect(result).toEqual({
      ok: true,
      data: {
        leadId: LEAD_ID,
        email: lead.email,
        resendAvailableAt: "2026-12-20T10:01:00.000Z",
        codeSent: false,
      },
    });
    expect(repository.recordLeadEvent).toHaveBeenCalledWith(
      LEAD_ID,
      "verification_send_failed",
      "system",
      { error: "Resend is down" },
    );
    expect(repository.recordLeadEvent).not.toHaveBeenCalledWith(
      LEAD_ID,
      "verification_sent",
      expect.anything(),
    );
  });

  it("asks for another address, and alerts nobody, when the address itself is refused", async () => {
    sendEmail.mockResolvedValue({
      ok: false,
      error: emailError(new Error("550 5.1.1 no such user"), { recipientRejected: true }),
    });
    const result = await submitLead(submission, context, now);

    expect(!result.ok && result.error.code).toBe("VALIDATION_ERROR");
    expect(!result.ok && result.error.details?.fieldErrors).toEqual({
      email: [expect.stringContaining("could not deliver email to this address")],
    });
    // Not a failed code email, so no 30-day retention and no alert, but a trace on the lead.
    expect(repository.recordLeadEvent).toHaveBeenCalledTimes(1);
    expect(repository.recordLeadEvent).toHaveBeenCalledWith(
      LEAD_ID,
      "verification_address_refused",
      "system",
      { error: "550 5.1.1 no such user" },
    );
  });

  it("sends the code with an idempotency key for this lead and code", async () => {
    sendEmail.mockResolvedValue({ ok: true, data: { id: "email-1" } });
    const result = await submitLead(submission, context, now);

    expect(result.ok && result.data.codeSent).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: lead.email,
        idempotencyKey: `verification-code/${LEAD_ID}/${CODE_ID}`,
      }),
    );
    expect(repository.recordLeadEvent).toHaveBeenCalledWith(LEAD_ID, "verification_sent", "system");
  });

  it("answers a filled honeypot like a sent code and stores nothing", async () => {
    const result = await submitLead({ ...submission, website: "http://spam.example" }, context);
    expect(result.ok && result.data.codeSent).toBe(true);
    expect(repository.createLeadWithVerification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("alertCodeEmailFailed", () => {
  it("alerts the team once it claims the lead's alert for the day", async () => {
    await alertCodeEmailFailed(LEAD_ID, "req-1");
    expect(rateLimit).toHaveBeenCalledWith({
      key: `alert:code_email:${LEAD_ID}`,
      limit: 1,
      windowSeconds: 86400,
    });
    expect(notifyCodeEmailFailed).toHaveBeenCalledWith(lead, { requestId: "req-1" });
  });

  it("stays quiet when this lead's alert was already sent today", async () => {
    rateLimit.mockResolvedValue({ ok: false, error: rateLimited(3600) });
    await alertCodeEmailFailed(LEAD_ID, "req-1");
    expect(notifyCodeEmailFailed).not.toHaveBeenCalled();
  });

  it("stays quiet once the visitor confirmed or the team took the lead", async () => {
    repository.findLeadById.mockResolvedValue({
      ok: true,
      data: { ...lead, status: "contacted" },
    });
    await alertCodeEmailFailed(LEAD_ID, "req-1");
    expect(notifyCodeEmailFailed).not.toHaveBeenCalled();
  });
});

describe("createIntegrationLead", () => {
  const input: IntegrationLead = {
    name: "Jane Doe",
    email: "jane@example.com",
    company: undefined,
    phone: undefined,
    services: ["whatsapp-bot"],
    message: "Asked for a quote on WhatsApp.",
    budgetRange: undefined,
    timeline: undefined,
    integration: "whatsapp-bot",
  };
  const stored: Lead = {
    ...lead,
    source: "api",
    status: "new",
    name: input.name,
    email: input.email,
    services: input.services,
    message: input.message ?? null,
    emailVerifiedAt: now,
    meta: { integration: "whatsapp-bot" },
  };

  it("passes the idempotency key to the insert", async () => {
    repository.createVerifiedLead.mockResolvedValue({
      ok: true,
      data: { lead: stored, created: true },
    });
    const result = await createIntegrationLead(input, { idempotencyKey: "key-1", now });
    expect(result).toEqual({ ok: true, data: { lead: stored, replayed: false } });
    expect(repository.createVerifiedLead).toHaveBeenCalledWith(
      expect.objectContaining({ source: "api", email: input.email }),
      now,
      "key-1",
    );
  });

  it("returns the first lead for a repeat of the same request", async () => {
    repository.createVerifiedLead.mockResolvedValue({
      ok: true,
      data: { lead: stored, created: false },
    });
    const result = await createIntegrationLead(input, { idempotencyKey: "key-1", now });
    expect(result).toEqual({ ok: true, data: { lead: stored, replayed: true } });
  });

  it("refuses a key that already belongs to a different lead", async () => {
    repository.createVerifiedLead.mockResolvedValue({
      ok: true,
      data: { lead: stored, created: false },
    });
    const result = await createIntegrationLead(
      { ...input, message: "A different enquiry." },
      { idempotencyKey: "key-1", now },
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe("CONFLICT");
  });
});
