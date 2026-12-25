import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Lead } from "@/features/leads/types";
import { hashCode } from "@/features/verification/code";
import { emailError } from "@/lib/errors";

const leads = vi.hoisted(() => ({
  completeVerification: vi.fn(),
  findLeadById: vi.fn(),
  recordLeadEvent: vi.fn(),
}));
const verifications = vi.hoisted(() => ({
  consumeVerification: vi.fn(),
  findActiveVerification: vi.fn(),
  latestCodeSentAt: vi.fn(),
  recordFailedAttempt: vi.fn(),
  replaceVerification: vi.fn(),
}));
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("@/features/leads/repository", () => leads);
vi.mock("@/features/verification/repository", () => verifications);
vi.mock("@/server/email/client", () => ({ sendEmail }));
vi.mock("@/server/rate-limit", () => ({ rateLimit: async () => ({ ok: true, data: null }) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { resendCode, verifyCode } = await import("@/features/verification/service");

const LEAD_ID = "11111111-1111-4111-8111-111111111111";
const CODE = "042517";
const now = new Date("2026-12-20T10:05:00Z");

const pending = {
  id: LEAD_ID,
  status: "pending_verification",
  email: "test.lead@example.com",
  emailVerifiedAt: null,
} as Lead;

beforeEach(() => {
  leads.findLeadById.mockResolvedValue({ ok: true, data: pending });
  leads.recordLeadEvent.mockResolvedValue({ ok: true, data: null });
  verifications.findActiveVerification.mockResolvedValue({
    ok: true,
    data: {
      id: "code-1",
      leadId: LEAD_ID,
      codeHash: hashCode(CODE, process.env.VERIFICATION_PEPPER ?? ""),
      expiresAt: new Date("2026-12-20T10:10:00Z"),
      attempts: 0,
      maxAttempts: 5,
      createdAt: new Date("2026-12-20T10:00:00Z"),
    },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("verifyCode with a correct code", () => {
  it("confirms a pending lead", async () => {
    const verified = { ...pending, status: "new", emailVerifiedAt: now } as Lead;
    leads.completeVerification.mockResolvedValue({
      ok: true,
      data: { outcome: "verified", lead: verified },
    });
    expect(await verifyCode(LEAD_ID, CODE, now)).toEqual({
      ok: true,
      data: { lead: verified, alreadyVerified: false },
    });
    expect(leads.completeVerification).toHaveBeenCalledWith(LEAD_ID, "code-1", now);
  });

  it("answers success again, with nothing new to send, when another request verified first", async () => {
    const verified = { ...pending, status: "new", emailVerifiedAt: now } as Lead;
    leads.completeVerification.mockResolvedValue({
      ok: true,
      data: { outcome: "already_verified", lead: verified },
    });
    expect(await verifyCode(LEAD_ID, CODE, now)).toEqual({
      ok: true,
      data: { lead: verified, alreadyVerified: true },
    });
  });

  it("answers CONFLICT, not a server error, when the team already moved the lead", async () => {
    leads.completeVerification.mockResolvedValue({ ok: true, data: { outcome: "conflict" } });
    const result = await verifyCode(LEAD_ID, CODE, now);
    expect(!result.ok && result.error.code).toBe("CONFLICT");
    expect(!result.ok && result.error.status).toBe(409);
  });

  it("treats a code consumed in the meantime as expired", async () => {
    leads.completeVerification.mockResolvedValue({ ok: true, data: { outcome: "code_spent" } });
    const result = await verifyCode(LEAD_ID, CODE, now);
    expect(!result.ok && result.error.code).toBe("VERIFICATION_EXPIRED");
  });

  it("answers NOT_FOUND when the lead was deleted in the meantime", async () => {
    leads.completeVerification.mockResolvedValue({ ok: true, data: { outcome: "gone" } });
    const result = await verifyCode(LEAD_ID, CODE, now);
    expect(!result.ok && result.error.code).toBe("NOT_FOUND");
  });
});

describe("resendCode", () => {
  beforeEach(() => {
    verifications.latestCodeSentAt.mockResolvedValue({
      ok: true,
      data: new Date("2026-12-20T10:00:00Z"),
    });
    verifications.replaceVerification.mockResolvedValue({
      ok: true,
      data: { outcome: "replaced", id: "code-2" },
    });
  });

  it("gives the new code its own idempotency key", async () => {
    sendEmail.mockResolvedValue({ ok: true, data: { id: "email-2" } });
    const result = await resendCode(LEAD_ID, now);
    expect(result.ok).toBe(true);
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: `verification-code/${LEAD_ID}/code-2` }),
    );
  });

  it("passes the cooldown to the locked replace and answers its verdicts", async () => {
    sendEmail.mockResolvedValue({ ok: true, data: { id: "email-2" } });
    await resendCode(LEAD_ID, now);
    expect(verifications.replaceVerification).toHaveBeenCalledWith(
      LEAD_ID,
      expect.any(String),
      new Date(now.getTime() + 10 * 60 * 1000),
      now,
      60_000,
    );

    // Another resend got in first, inside the cooldown.
    verifications.replaceVerification.mockResolvedValue({
      ok: true,
      data: { outcome: "cooldown", retryAfterSeconds: 42 },
    });
    const cooled = await resendCode(LEAD_ID, now);
    expect(!cooled.ok && cooled.error.code).toBe("RATE_LIMITED");
    expect(!cooled.ok && cooled.error.details).toEqual({ retryAfterSeconds: 42 });

    // The team moved the lead between the first check and the lock.
    verifications.replaceVerification.mockResolvedValue({ ok: true, data: { outcome: "handled" } });
    const handled = await resendCode(LEAD_ID, now);
    expect(!handled.ok && handled.error.code).toBe("CONFLICT");
  });

  it("sends no new code for a lead the team already moved", async () => {
    leads.findLeadById.mockResolvedValue({ ok: true, data: { ...pending, status: "spam" } });
    const result = await resendCode(LEAD_ID, now);
    expect(!result.ok && result.error.code).toBe("CONFLICT");
    expect(verifications.replaceVerification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("asks for another address, and leaves only a trace, when the address is refused", async () => {
    sendEmail.mockResolvedValue({
      ok: false,
      error: emailError(new Error("550 5.1.1 no such user"), { recipientRejected: true }),
    });
    const result = await resendCode(LEAD_ID, now);
    expect(!result.ok && result.error.code).toBe("VALIDATION_ERROR");
    expect(leads.recordLeadEvent).toHaveBeenCalledTimes(1);
    expect(leads.recordLeadEvent).toHaveBeenCalledWith(
      LEAD_ID,
      "verification_address_refused",
      "system",
      { resend: true, error: "550 5.1.1 no such user" },
    );
  });

  it("records a failed email on the lead and still reports the failure", async () => {
    sendEmail.mockResolvedValue({ ok: false, error: emailError(new Error("SMTP timeout")) });
    const result = await resendCode(LEAD_ID, now);
    expect(!result.ok && result.error.code).toBe("EMAIL_ERROR");
    expect(leads.recordLeadEvent).toHaveBeenCalledWith(
      LEAD_ID,
      "verification_send_failed",
      "system",
      { resend: true, error: "SMTP timeout" },
    );
    expect(leads.recordLeadEvent).not.toHaveBeenCalledWith(
      LEAD_ID,
      "verification_sent",
      "system",
      expect.anything(),
    );
  });
});
