import { describe, expect, it } from "vitest";
import { checkSeedTarget } from "@/server/db/seed-target";

const local = "postgres://getwithus:getwithus@localhost:5432/getwithus";
const neon = "postgres://user:secret@ep-example-123.ap-southeast-1.aws.neon.tech/neondb";

describe("checkSeedTarget", () => {
  it("allows a database on this machine and names its host", () => {
    expect(checkSeedTarget(local, {})).toEqual({
      ok: true,
      host: "localhost (port 5432)",
      remote: false,
    });
    expect(checkSeedTarget("postgres://u:p@127.0.0.1/db", {})).toMatchObject({ ok: true });
    expect(checkSeedTarget("postgres://u:p@[::1]:5432/db", {})).toMatchObject({ ok: true });
    expect(checkSeedTarget("postgresql://u:p@LocalHost/db", {})).toMatchObject({ ok: true });
  });

  it("refuses a remote database, which tsx's missing NODE_ENV used to let through", () => {
    const target = checkSeedTarget(neon, {});
    expect(target.ok).toBe(false);
    expect(!target.ok && target.reason).toContain("ep-example-123.ap-southeast-1.aws.neon.tech");
    expect(!target.ok && target.reason).toContain("ALLOW_REMOTE_SEED=1");
    // The password is never echoed.
    expect(!target.ok && target.reason).not.toContain("secret");
  });

  it("allows a remote database only with ALLOW_REMOTE_SEED=1", () => {
    expect(checkSeedTarget(neon, { ALLOW_REMOTE_SEED: "true" }).ok).toBe(false);
    expect(checkSeedTarget(neon, { ALLOW_REMOTE_SEED: "1" })).toEqual({
      ok: true,
      host: "ep-example-123.ap-southeast-1.aws.neon.tech",
      remote: true,
    });
  });

  it("refuses look-alike hosts, a host parameter elsewhere, and URLs it cannot read", () => {
    expect(checkSeedTarget("postgres://u:p@localhost.example.com/db", {}).ok).toBe(false);
    expect(checkSeedTarget("postgres://u:p@127.0.0.2/db", {}).ok).toBe(false);
    expect(checkSeedTarget(`${local}?host=db.example.com`, {}).ok).toBe(false);
    expect(checkSeedTarget("postgres:///getwithus", {}).ok).toBe(false);
    expect(checkSeedTarget("postgres://u:p@h1:5432,h2:5432/db", {}).ok).toBe(false);
    expect(checkSeedTarget(undefined, {}).ok).toBe(false);
  });

  it("still refuses when NODE_ENV is production", () => {
    expect(checkSeedTarget(local, { NODE_ENV: "production" }).ok).toBe(false);
  });
});
