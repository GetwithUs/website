import { defineConfig } from "drizzle-kit";
import "./scripts/load-env";

/**
 * Neon's connection strings end in channel_binding=require. postgres.js, which drizzle-kit
 * uses here, passes every URL parameter except sslmode to the server as a setting, and the
 * server refuses the connection ("unrecognized configuration parameter"), so drizzle-kit
 * would exit with no useful message. The parameter is dropped; the rest is kept as given.
 */
function migrationUrl(url: string | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has("channel_binding")) return url;
    parsed.searchParams.delete("channel_binding");
    return parsed.toString();
  } catch {
    return url;
  }
}

// Tooling config: reads DATABASE_URL directly, outside the app's validated env.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema/index.ts",
  out: "./src/server/db/migrations",
  dbCredentials: { url: migrationUrl(process.env.DATABASE_URL) },
  strict: true,
  verbose: true,
});
