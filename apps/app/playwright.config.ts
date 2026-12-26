import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";
import { isLocalDatabase } from "@repo/db/local-database";

import { codeLinePattern, devLogFile } from "./e2e/dev-log";

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

// Read by Bun from the files the API's `dev` script names, so these are the values
// the API will use. Without names, Bun skips `.env.local` if NODE_ENV is "test". The
// main checkout skips `worktree.ts --strict`, so this check is the only guard there.
const env: {
  APP_ORIGIN?: string;
  API_ORIGIN?: string;
  DATABASE_URL?: string;
  RESEND_API_KEY?: string;
} = JSON.parse(
  execFileSync(
    "bun",
    [
      "--env-file=.env",
      "--env-file=.env.local",
      "--print",
      "JSON.stringify({ APP_ORIGIN: process.env.APP_ORIGIN, API_ORIGIN: process.env.API_ORIGIN, DATABASE_URL: process.env.DATABASE_URL, RESEND_API_KEY: process.env.RESEND_API_KEY })",
    ],
    { cwd: repoRoot, encoding: "utf8" },
  ),
);

if (!env.APP_ORIGIN || !env.API_ORIGIN || !env.DATABASE_URL) {
  throw new Error(
    "Set APP_ORIGIN, API_ORIGIN and DATABASE_URL in .env.local or .env.",
  );
}

// The app proxies /api to API_ORIGIN, so a remote origin would send the test
// traffic, and the real mail and database behind it, to another server.
// Names the host only: an origin can carry credentials or a query string.
for (const origin of [env.APP_ORIGIN, env.API_ORIGIN]) {
  const { hostname } = new URL(origin);
  if (!LOOPBACK.has(hostname)) {
    throw new Error(
      `The browser tests need a loopback origin, not ${hostname}.`,
    );
  }
}

// The tests create users and organizations, and leave them there.
if (!isLocalDatabase(env.DATABASE_URL)) {
  throw new Error("The browser tests need a local database.");
}

// Resend would send the test addresses real mail, so the run stops instead.
if (env.RESEND_API_KEY) {
  throw new Error(
    "Unset RESEND_API_KEY: the browser tests must not send mail.",
  );
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.e2e.ts", // Vitest runs *.test.ts and *.spec.ts
  // A stray `test.only` would silently skip the rest of the flows in CI.
  forbidOnly: !!process.env.CI,
  // Several agents can run at once on one machine, and a loaded machine is slow,
  // so the defaults (30 s and 5 s) are too tight.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: join(repoRoot, ".cache/e2e/results"),
  use: { baseURL: env.APP_ORIGIN, screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: {
    // The app and API that `bun dev` starts, without the marketing site, which
    // these tests never open. Fewer servers means fewer ports to collide on.
    // The tests read the log. A failure that is not a signal (128+) prints it,
    // without the one-time codes and invitation links, so the reason shows.
    command: `mkdir -p .cache/e2e && { bun --no-env-file scripts/worktree.ts --strict && bun run --parallel --filter @repo/api --filter @repo/app dev; } > ${devLogFile} 2>&1 || { s=$?; [ "$s" -lt 128 ] && [ -f ${devLogFile} ] && grep -Ev '${codeLinePattern}' ${devLogFile} >&2; exit "$s"; }`,
    cwd: repoRoot,
    // Billing off, whatever `.env.local` says: a new organization would be on the
    // free plan and could not invite anyone. Bun keeps an empty value over the file's.
    env: {
      STRIPE_SECRET_KEY: "",
      STRIPE_WEBHOOK_SECRET: "",
      STRIPE_STARTER_PRICE_ID: "",
      STRIPE_PRO_PRICE_ID: "",
    },
    // Through the app's proxy, so it answers once both the app and the API do
    url: new URL("/api/health", env.APP_ORIGIN).href,
    // The default is 60 seconds; startup under load can take longer.
    timeout: 120_000,
    // Another server would not write to this log.
    reuseExistingServer: false,
  },
});
