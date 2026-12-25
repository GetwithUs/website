/** Hosts that mean "a database on this machine". */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export type SeedTarget =
  { ok: true; host: string; remote: boolean } | { ok: false; reason: string };

/**
 * Whether a seed script may write its sample leads, posts and clients to
 * `databaseUrl`. Only a database on this machine is allowed, unless
 * `ALLOW_REMOTE_SEED=1` says a remote one (a throwaway branch) is really meant.
 * What counts is the connection string's host, never NODE_ENV: tsx does not set
 * it, so a production URL in the shell would pass a NODE_ENV check. The URL
 * itself is never echoed, because it carries the password.
 */
export function checkSeedTarget(
  databaseUrl: string | undefined,
  vars: { ALLOW_REMOTE_SEED?: string; NODE_ENV?: string },
): SeedTarget {
  if (vars.NODE_ENV === "production") return { ok: false, reason: "NODE_ENV is production." };
  if (!databaseUrl) return { ok: false, reason: "DATABASE_URL is not set." };
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { ok: false, reason: "DATABASE_URL is not a connection URL with one host." };
  }
  // A host query parameter (a socket path or another server) overrides the URL's host.
  const hosts = [
    url.hostname,
    ...url.searchParams.getAll("host"),
    ...url.searchParams.getAll("hostaddr"),
  ]
    .map((host) => host.toLowerCase())
    .filter(Boolean);
  const host = hosts.join(", ") || "(no host)";
  const elsewhere = hosts.filter((name) => !LOCAL_HOSTS.has(name));
  const remote = hosts.length === 0 || elsewhere.length > 0;
  if (remote && vars.ALLOW_REMOTE_SEED !== "1") {
    return {
      ok: false,
      reason: `DATABASE_URL points at ${elsewhere.join(", ") || "no host"}, not localhost. Set ALLOW_REMOTE_SEED=1 only if you really mean to write sample data there.`,
    };
  }
  return { ok: true, host: url.port ? `${host} (port ${url.port})` : host, remote };
}
