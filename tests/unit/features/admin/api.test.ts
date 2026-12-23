import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getAdmin: vi.fn() }));
vi.mock("@/features/admin/auth", () => auth);

const { adminWriteError, isRecordId, isUniqueViolation, slugTaken } =
  await import("@/features/admin/api");
const { DrizzleQueryError } = await import("drizzle-orm/errors");

const SITE = "http://localhost:3000";

function request(origin?: string) {
  return new Request(`${SITE}/api/v1/clients`, {
    method: "POST",
    headers: origin ? { origin } : {},
  });
}

beforeEach(() => {
  auth.getAdmin.mockReset();
  auth.getAdmin.mockResolvedValue({ email: "admin@example.com", name: null });
});

describe("adminWriteError", () => {
  it("lets a signed-in admin write from the site", async () => {
    expect(await adminWriteError(request(SITE))).toBeNull();
  });

  it("refuses a write without an Origin or from another site, before reading the session", async () => {
    expect((await adminWriteError(request()))?.code).toBe("FORBIDDEN");
    expect((await adminWriteError(request("https://evil.example")))?.code).toBe("FORBIDDEN");
    expect(auth.getAdmin).not.toHaveBeenCalled();
  });

  it("refuses a write without an admin session", async () => {
    auth.getAdmin.mockResolvedValue(null);
    expect((await adminWriteError(request(SITE)))?.code).toBe("UNAUTHORIZED");
  });
});

describe("isRecordId", () => {
  it("accepts the UUIDs Postgres generates and nothing else", () => {
    expect(isRecordId("5b8f3e1a-6c2d-4a7b-9e0f-1d2c3b4a5e6f")).toBe(true);
    for (const bad of ["", "1", "not-a-uuid", "5b8f3e1a-6c2d-4a7b-9e0f-1d2c3b4a5e6", "' or 1=1"]) {
      expect(isRecordId(bad)).toBe(false);
    }
  });
});

describe("slugTaken", () => {
  it("is a 409 whose message also sits on the slug field", () => {
    const error = slugTaken("client");
    expect(error.status).toBe(409);
    expect(error.code).toBe("CONFLICT");
    expect(error.toPublic()).toEqual({
      code: "CONFLICT",
      message: "Another client already uses this slug. Choose a different one.",
      details: {
        fieldErrors: { slug: ["Another client already uses this slug. Choose a different one."] },
      },
    });
    expect(slugTaken("post").message).toContain("Another post");
  });
});

describe("isUniqueViolation", () => {
  const pgError = (code: string) => Object.assign(new Error("duplicate key value"), { code });

  it("finds the Postgres code on the driver error or under Drizzle's wrapper", () => {
    expect(isUniqueViolation(pgError("23505"))).toBe(true);
    expect(isUniqueViolation(new DrizzleQueryError("insert ...", [], pgError("23505")))).toBe(true);
  });

  it("is false for any other failure", () => {
    expect(isUniqueViolation(pgError("22P02"))).toBe(false);
    expect(isUniqueViolation(new DrizzleQueryError("insert ...", [], pgError("57P01")))).toBe(
      false,
    );
    expect(isUniqueViolation(new Error("timeout"))).toBe(false);
    expect(isUniqueViolation({ code: "23505" })).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});
