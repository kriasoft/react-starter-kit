import { Client } from "pg";

/**
 * Whether a connection string looks local to the PostgreSQL driver.
 *
 * Every ordinary local form has to pass: refusing one teaches the
 * developer to set `ALLOW_REMOTE_DB_PUSH` by habit, and then it protects
 * nothing.
 *
 * It catches mistakes, not intent: a `localhost` port or a socket forwarded to
 * production can look local and be allowed.
 */
export function isLocalDatabase(databaseUrl: string): boolean {
  // Ask the driver, without connecting: a `host` parameter overrides the URL's
  // host, and `PGHOST` fills in a missing one.
  const host = new Client(databaseUrl).host
    // A trailing dot is the same name, fully qualified.
    .replace(/\.$/, "")
    .toLowerCase();

  // A path is a unix socket: local, unless it has a colon, as Cloud SQL's
  // `project:region:instance` does.
  if (host.startsWith("/")) return !host.includes(":");

  // `localhost` and everything under it are reserved for loopback (RFC 6761).
  if (host === "localhost" || host.endsWith(".localhost")) return true;

  if (host === "::1" || host === "0.0.0.0") return true;

  // The whole 127.0.0.0/8 block, not just 127.0.0.1.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}
