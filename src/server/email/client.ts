import nodemailer, { type Transporter } from "nodemailer";
import { Resend } from "resend";
import { env } from "@/config/env";
import { emailError } from "@/lib/errors";
import { logger, maskEmail } from "@/lib/logger";
import { err, ok, type Result } from "@/lib/result";

export type OutgoingEmail = {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /**
   * Resend sends one email per key for 24 hours, so a retried request cannot
   * deliver it twice. The same key with different content is refused, so use one
   * key per distinct email. SMTP has no equivalent and ignores it.
   */
  idempotencyKey?: string;
};

/**
 * Whether a send failed because the recipient's address was refused outright,
 * not because of the provider, the transport, or our own settings. Deliberately
 * narrow, since a refused address is not reported to the team:
 * - SMTP must refuse the RCPT TO with a permanent 5xx and a destination status:
 *   5.1.1 (no such mailbox), 5.1.2 (no such domain), 5.1.3 (bad address syntax),
 *   5.1.6 (mailbox moved) or 5.1.10 (domain accepts no mail). Sender statuses
 *   (5.1.0, 5.1.7, 5.1.8) and any reply that mentions the sender stay failures:
 *   Postfix delays a refused From address until RCPT TO, and that is our setting
 *   to fix, not the visitor's. Policy refusals ("relaying denied", 5.7.x) too.
 * - Resend must answer 422 validation_error about the `to` field.
 */
export function isRecipientRejection(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const error = cause as Record<string, unknown>;
  if (error.code === "EENVELOPE") {
    const response = typeof error.response === "string" ? error.response : "";
    return (
      error.command === "RCPT TO" &&
      /^5\d\d[ -]5\.1\.(1|2|3|6|10)\b/.test(response) &&
      !/sender/i.test(response)
    );
  }
  return (
    error.name === "validation_error" &&
    error.statusCode === 422 &&
    typeof error.message === "string" &&
    error.message.includes("`to`")
  );
}

let resend: Resend | null = null;
let smtpTransport: Transporter | null = null;

function resendClient(): Resend {
  resend ??= new Resend(env.RESEND_API_KEY);
  return resend;
}

/**
 * SMTP over implicit TLS (SMTP_SECURE=true, or port 465 when SMTP_SECURE is unset)
 * or STARTTLS on 587. requireTLS refuses to continue if the server does not upgrade, so the
 * password, codes and sign-in links are never sent in the clear. The timeouts
 * keep a stuck server from holding a form submission for minutes.
 */
function smtpClient(): Transporter {
  // Port 465 always speaks TLS from the first byte, so it is secure unless SMTP_SECURE says otherwise.
  const secure =
    env.SMTP_SECURE === undefined ? env.SMTP_PORT === 465 : env.SMTP_SECURE === "true";
  smtpTransport ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT ?? (secure ? 465 : 587),
    secure,
    requireTLS: !secure,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    auth:
      env.SMTP_USER && env.SMTP_PASS
        ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
        : undefined,
  });
  return smtpTransport;
}

/**
 * Sends one email through Resend, SMTP (Nodemailer), or prints it with the
 * console transport. The console transport shows the full text (including
 * verification codes) only in development and test builds; production builds
 * log an error that the message was not sent. A Vercel production build refuses
 * the console transport (src/config/env.ts); anywhere else that error line is
 * the only sign that nothing was sent.
 */
export async function sendEmail(email: OutgoingEmail): Promise<Result<{ id: string | null }>> {
  const recipients = Array.isArray(email.to) ? email.to : [email.to];

  // ── Console transport ──────────────────────────────────────────────────────
  if (env.EMAIL_TRANSPORT === "console") {
    if (env.NODE_ENV === "production" && env.NEXT_PUBLIC_TEST_HOOKS !== "1") {
      logger.error("Email not sent: EMAIL_TRANSPORT is console", {
        to: recipients.map(maskEmail),
      });
    } else {
      logger.info(
        `Email (console transport)\nTo: ${recipients.join(", ")}\nSubject: ${email.subject}\n\n${email.text}\n`,
      );
    }
    return ok({ id: null });
  }

  // ── SMTP transport (Nodemailer) ────────────────────────────────────────────
  if (env.EMAIL_TRANSPORT === "smtp") {
    try {
      const info = await smtpClient().sendMail({
        from: env.EMAIL_FROM,
        to: recipients.join(", "),
        subject: email.subject,
        html: email.html,
        text: email.text,
        replyTo: email.replyTo ?? env.EMAIL_REPLY_TO,
      });
      logger.info(`Email sent via SMTP: ${info.messageId}`);
      return ok({ id: info.messageId ?? null });
    } catch (error) {
      logger.error("SMTP sendMail failed", { error: String(error) });
      return err(emailError(error, { recipientRejected: isRecipientRejection(error) }));
    }
  }

  // ── Resend transport ───────────────────────────────────────────────────────
  try {
    const { data, error } = await resendClient().emails.send(
      {
        from: env.EMAIL_FROM,
        to: recipients,
        subject: email.subject,
        html: email.html,
        text: email.text,
        replyTo: email.replyTo ?? env.EMAIL_REPLY_TO,
      },
      { signal: AbortSignal.timeout(5000), idempotencyKey: email.idempotencyKey },
    );
    if (error) return err(emailError(error, { recipientRejected: isRecipientRejection(error) }));
    return ok({ id: data?.id ?? null });
  } catch (error) {
    return err(emailError(error));
  }
}
