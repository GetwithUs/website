import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function migrationUrl(databaseUrl: string): Promise<string> {
  vi.stubEnv("DATABASE_URL", databaseUrl);
  vi.resetModules();
  // drizzle.config.ts sits at the repository root, outside src/, so the @/ alias cannot reach it.
  const { default: config } = await import("../../drizzle.config");
  return (config as unknown as { dbCredentials: { url: string } }).dbCredentials.url;
}

describe("drizzle.config.ts (pnpm db:migrate)", () => {
  it("drops Neon's channel_binding, which postgres.js would send to the server as a setting", async () => {
    expect(
      await migrationUrl(
        "postgresql://neondb_owner:ab%2Fcd@ep-x-123.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require",
      ),
    ).toBe(
      "postgresql://neondb_owner:ab%2Fcd@ep-x-123.eu-central-1.aws.neon.tech/neondb?sslmode=require",
    );
  });

  it("leaves every other connection string as it is", async () => {
    const plain = "postgres://getwithus:getwithus@localhost:5432/getwithus";
    expect(await migrationUrl(plain)).toBe(plain);
    const withOptions = "postgres://u:p@host/db?sslmode=require&options=-c%20search_path%3Dpublic";
    expect(await migrationUrl(withOptions)).toBe(withOptions);
  });
});
