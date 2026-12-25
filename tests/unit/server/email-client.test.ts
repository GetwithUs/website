import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({
  NODE_ENV: "production" as "development" | "test" | "production",
  EMAIL_TRANSPORT: "console" as const,
  NEXT_PUBLIC_TEST_HOOKS: undefined as "0" | "1" | undefined,
}));
vi.mock("@/config/env", () => ({ env }));

const { sendEmail } = await import("@/server/email/client");

const email = {
  to: "jane@example.com",
  subject: "Your code",
  html: "<p>Code 123456</p>",
  text: "Code 123456",
};

afterEach(() => {
  vi.restoreAllMocks();
  env.NODE_ENV = "production";
  env.NEXT_PUBLIC_TEST_HOOKS = undefined;
});

describe("sendEmail with the console transport", () => {
  it("logs an error, not the email, in a production build", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    const result = await sendEmail(email);

    expect(result.ok).toBe(true);
    expect(info).not.toHaveBeenCalled();
    const line = String(error.mock.calls[0]?.[0]);
    expect(line).toContain("Email not sent: EMAIL_TRANSPORT is console");
    expect(line).toContain("j***@example.com");
    expect(line).not.toContain("123456");
  });

  it("prints the email in development and in test builds", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);

    env.NODE_ENV = "development";
    await sendEmail(email);
    env.NODE_ENV = "production";
    env.NEXT_PUBLIC_TEST_HOOKS = "1";
    await sendEmail(email);

    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledTimes(2);
    expect(String(info.mock.calls[0]?.[0])).toContain("Code 123456");
  });
});
