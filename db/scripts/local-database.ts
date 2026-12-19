/** @file Which connection strings can only reach this machine. */

import { Client } from "pg";

/**
 * Whether a connection string can only reach this machine.
 *
 * Classified rather than matched against a list of four spellings, because the
 * cost of getting it wrong is asymmetric: a refused local database teaches the
 * developer to reach for the override, and an override reached for by habit is
 * no longer a control. So every form that is genuinely local has to pass.
 *
 * It does not try to outwit anyone. A `localhost` port forwarded to production
 * looks local and is allowed; the check is aimed at the obvious mistake, which
 * is the one that actually happens.
 */
export function isLocalDatabase(databaseUrl: string): boolean {
  // Ask the driver, without connecting: a `host` parameter overrides the URL's
  // host, and `PGHOST` fills in a missing one.
  const host = new Client({ connectionString: databaseUrl }).host
    // A trailing dot is the same name, fully qualified.
    .replace(/\.$/, "")
    .toLowerCase();

  // A path is a unix socket.
  if (host.startsWith("/")) return true;

  // `localhost` and everything under it are reserved for loopback (RFC 6761).
  if (host === "localhost" || host.endsWith(".localhost")) return true;

  if (host === "::1" || host === "0.0.0.0") return true;

  // The whole 127.0.0.0/8 block, not just 127.0.0.1.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}
