import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";
import { isLocalDatabase } from "@repo/db/local-database";

import { devLogFile } from "./e2e/dev-log";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

// Bun resolves the environment, so these are the values `bun dev` will use. The
// main checkout skips `worktree.ts --strict`, so this check is the only guard there.
const env: {
  APP_ORIGIN?: string;
  DATABASE_URL?: string;
  RESEND_API_KEY?: string;
} = JSON.parse(
  execFileSync(
    "bun",
    [
      "--print",
      "JSON.stringify({ APP_ORIGIN: process.env.APP_ORIGIN, DATABASE_URL: process.env.DATABASE_URL, RESEND_API_KEY: process.env.RESEND_API_KEY })",
    ],
    { cwd: repoRoot, encoding: "utf8" },
  ),
);

if (!env.APP_ORIGIN || !env.DATABASE_URL) {
  throw new Error("Set APP_ORIGIN and DATABASE_URL in .env.local or .env.");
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
  outputDir: join(repoRoot, ".cache/e2e/results"),
  use: { baseURL: env.APP_ORIGIN, screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: {
    // The tests read the log. A failure that is not a signal (128+) prints it,
    // without the one-time codes and invitation links, so the reason shows.
    command: `mkdir -p .cache/e2e && bun dev > ${devLogFile} 2>&1 || { s=$?; [ "$s" -lt 128 ] && [ -f ${devLogFile} ] && grep -Ev 'OTP code for|Invitation link for' ${devLogFile} >&2; exit "$s"; }`,
    cwd: repoRoot,
    // Through the app's proxy, so it answers once both the app and the API do
    url: new URL("/api/health", env.APP_ORIGIN).href,
    // Another server would not write to this log.
    reuseExistingServer: false,
  },
});
