import { describe, expect, it } from "vitest";
import { renderEmail } from "@/server/email/render";
import LeadConfirmed from "@/server/email/templates/LeadConfirmed";
import LeadReceived from "@/server/email/templates/LeadReceived";
import MagicLink from "@/server/email/templates/MagicLink";
import VerificationCode from "@/server/email/templates/VerificationCode";

// Every email goes out as HTML plus a plain-text copy made by html-to-text (through
// @react-email/render). Its parser stack is pinned by an override in pnpm-workspace.yaml, so
// these check that both copies still come out right for each template.
describe("renderEmail", () => {
  it("renders the verification code in both the HTML and the plain text", async () => {
    const { html, text } = await renderEmail(<VerificationCode code="482913" />);
    expect(html).toContain("482913");
    expect(text).toContain("482913");
    expect(text).not.toMatch(/<[a-z]/i);
  });

  it("keeps headings in sentence case in the plain text", async () => {
    const { text } = await renderEmail(<VerificationCode code="482913" />);
    // html-to-text uppercases headings unless render.ts says otherwise.
    expect(text).toContain("Confirm your email");
    expect(text).not.toContain("CONFIRM YOUR EMAIL");
  });

  // The whole plain-text copy of one email, so a change in the parser stack that alters the text
  // (not only one that breaks it) fails here.
  it("produces exactly the same plain text for the verification email", async () => {
    const { text } = await renderEmail(<VerificationCode code="482913" />);
    expect(text).toMatchInlineSnapshot(`
      "GetwithUs


      Confirm your email

      Enter this code on the page you came from to confirm your email address.

      482913

      Expires in 10 minutes. If you did not request this, ignore this email.

      ----------------------------------------

      GetwithUs, connect@getwithus.in"
    `);
  });

  it.each([
    ["LeadReceived", <LeadReceived key="r" {...LeadReceived.PreviewProps} />],
    ["LeadConfirmed", <LeadConfirmed key="c" {...LeadConfirmed.PreviewProps} />],
    ["MagicLink", <MagicLink key="m" {...MagicLink.PreviewProps} />],
  ] as const)("renders %s from its preview props", async (_name, element) => {
    const { html, text } = await renderEmail(element);
    expect(html).toMatch(/^<!DOCTYPE html/i);
    expect(text.trim().length).toBeGreaterThan(20);
    expect(text).not.toMatch(/<[a-z]/i);
  });
});
