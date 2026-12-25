import { describe, expect, it } from "vitest";
import { isRecipientRejection } from "@/server/email/client";

/** The shape of a Nodemailer SMTP error, as smtp-connection builds it. */
function smtpError(command: string, response: string) {
  return Object.assign(new Error(`Can't send mail: ${response}`), {
    code: "EENVELOPE",
    command,
    response,
    responseCode: Number(response.slice(0, 3)),
  });
}

describe("isRecipientRejection", () => {
  it("recognises an SMTP server refusing the mailbox or the domain", () => {
    expect(
      isRecipientRejection(smtpError("RCPT TO", "550 5.1.1 <x@example.com>: user unknown")),
    ).toBe(true);
    expect(isRecipientRejection(smtpError("RCPT TO", "550-5.1.2 domain not found"))).toBe(true);
  });

  it("treats policy refusals, temporary errors and transport failures as provider failures", () => {
    // Our relay settings, not the visitor's address: the team must hear about these.
    expect(isRecipientRejection(smtpError("RCPT TO", "550 5.7.1 Relaying denied"))).toBe(false);
    expect(isRecipientRejection(smtpError("RCPT TO", "554 Transaction failed"))).toBe(false);
    expect(isRecipientRejection(smtpError("RCPT TO", "450 4.1.1 try again later"))).toBe(false);
    expect(isRecipientRejection(smtpError("MAIL FROM", "550 5.1.0 sender rejected"))).toBe(false);
    expect(
      isRecipientRejection(Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" })),
    ).toBe(false);
    expect(isRecipientRejection(undefined)).toBe(false);
  });

  it("recognises Resend refusing the to address, but not other validation errors", () => {
    expect(
      isRecipientRejection({
        name: "validation_error",
        statusCode: 422,
        message:
          "Invalid `to` field. The email address needs to follow the `email@example.com` format.",
      }),
    ).toBe(true);
    expect(
      isRecipientRejection({
        name: "validation_error",
        statusCode: 403,
        message: "You can only send testing emails to your own email address.",
      }),
    ).toBe(false);
    expect(
      isRecipientRejection({
        name: "invalid_from_address",
        statusCode: 422,
        message: "Invalid `from` field.",
      }),
    ).toBe(false);
    expect(
      isRecipientRejection({
        name: "application_error",
        statusCode: null,
        message: "Unable to fetch data.",
      }),
    ).toBe(false);
  });
});
