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
    const firstLine = text.trim().split("\n")[0] ?? "";
    expect(firstLine).not.toBe(firstLine.toUpperCase());
  });

  it.each([
    ["LeadReceived", LeadReceived],
    ["LeadConfirmed", LeadConfirmed],
    ["MagicLink", MagicLink],
  ] as const)("renders %s from its preview props", async (_name, Template) => {
    const props = (Template as unknown as { PreviewProps: Record<string, unknown> }).PreviewProps;
    const { html, text } = await renderEmail(<Template {...(props as never)} />);
    expect(html).toMatch(/^<!DOCTYPE html/i);
    expect(text.trim().length).toBeGreaterThan(20);
    expect(text).not.toMatch(/<[a-z]/i);
  });
});
