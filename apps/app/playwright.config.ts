import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";

import { apiLogPath } from "./e2e/api-log";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

// The same files as the API's `dev` script, or the checks below could miss a key
// that the API uses. The first value wins. Only a linked worktree needs
// `.env.local`, and `bun dev` checks that it is there.
for (const file of [".env.local", ".env"]) {
  if (existsSync(repoRoot + file)) process.loadEnvFile(repoRoot + file);
}

const { APP_ORIGIN, DATABASE_URL } = process.env;
if (!APP_ORIGIN || !DATABASE_URL) {
  throw new Error("Set APP_ORIGIN and DATABASE_URL in .env.local or .env.");
}

// The tests create users and organizations, and leave them there.
const { hostname } = new URL(DATABASE_URL);
if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
  throw new Error(`The browser tests need a local database, not ${hostname}.`);
}

for (const key of ["RESEND_API_KEY", "STRIPE_SECRET_KEY"]) {
  if (process.env[key]) {
    throw new Error(
      `Unset ${key}: the browser tests must not use the service.`,
    );
  }
}

export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.e2e.ts", // Vitest runs *.test.ts and *.spec.ts
  outputDir: `${repoRoot}.cache/e2e/results`,
  use: { baseURL: APP_ORIGIN },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: {
    command: `mkdir -p .cache/e2e && bun dev > "${apiLogPath}" 2>&1`,
    cwd: repoRoot,
    // Through the app's proxy, so it answers once both the app and the API do
    url: `${APP_ORIGIN}/api/health`,
    // The tests read codes from the log of the server they started.
    reuseExistingServer: false,
  },
});
