import { describe, expect, it } from "vitest";
import { z } from "zod";
import { idempotencyKeySchema } from "@/features/leads/schema";

const accepts = (value: string) => z.safeParse(idempotencyKeySchema, value).success;

describe("idempotencyKeySchema", () => {
  it("accepts UUIDs and other visible ASCII keys up to 255 characters", () => {
    expect(accepts("5b8f3e1a-6c2d-4a7b-9e0f-1d2c3b4a5e6f")).toBe(true);
    expect(accepts("whatsapp-bot:order/1234")).toBe(true);
    expect(accepts("k".repeat(255))).toBe(true);
  });

  it("rejects empty, too long, spaced or non-ASCII keys", () => {
    expect(accepts("")).toBe(false);
    expect(accepts("k".repeat(256))).toBe(false);
    expect(accepts("two words")).toBe(false);
    expect(accepts("clé")).toBe(false);
  });
});
