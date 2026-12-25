// Shared by every seed script: refuse a database that is not on this machine (unless
// ALLOW_REMOTE_SEED=1), and say which host is about to be written before anything is.
import { checkSeedTarget } from "@/server/db/seed-target";

export function guardSeedTarget(): void {
  const target = checkSeedTarget(process.env.DATABASE_URL, {
    ALLOW_REMOTE_SEED: process.env.ALLOW_REMOTE_SEED,
    NODE_ENV: process.env.NODE_ENV,
  });
  if (!target.ok) {
    console.error(`Refusing to seed: ${target.reason}`);
    process.exit(1);
  }
  console.log(
    `Seeding the database at ${target.host}` +
      (target.remote ? ", a remote host, because ALLOW_REMOTE_SEED=1." : "."),
  );
}
