#!/usr/bin/env bun

/**
 * @file Builds and deploys the three workers to one environment.
 *
 * The same command runs from a laptop and from `deploy.yml`, so a release from
 * either cannot drift in order or in environment selection. CI passes
 * `--skip-build` because it deploys the artifact it already verified.
 *
 * Migrations are not here. They run before the workers in CI, under a
 * credential this script never sees, and applying them from a laptop is a
 * separate deliberate act – `bun db:migrate:staging`.
 */

import { resolve } from "node:path";

const USAGE =
  "Usage: bun scripts/deploy.ts <staging|production> [--skip-build]";

const repoRoot = resolve(import.meta.dir, "..");
const [environment, ...options] = Bun.argv.slice(2);

if (environment === "--help" || environment === "-h") {
  console.log(USAGE);
  process.exit(0);
}

// Unknown flags are rejected rather than ignored: a mistyped `--skip-builds`
// that silently rebuilt would waste minutes, and one that silently skipped
// would deploy a stale `dist`.
if (
  (environment !== "staging" && environment !== "production") ||
  options.some((option) => option !== "--skip-build")
) {
  console.error(USAGE);
  process.exit(1);
}

const skipBuild = options.includes("--skip-build");

async function run(command: string[]): Promise<void> {
  console.log(`\n$ ${command.map((part) => JSON.stringify(part)).join(" ")}`);

  const child = Bun.spawn(command, {
    cwd: repoRoot,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });

  const exitCode = await child.exited;
  if (exitCode !== 0) process.exit(exitCode);
}

if (!skipBuild) {
  await run(["bun", "run", "build"]);
}

// Wrangler resolves `./dist` relative to each `wrangler.jsonc` and uploads an
// empty asset directory without complaint, so a missing build surfaces as a
// blank site rather than a failed deploy.
for (const artifact of [
  "apps/app/dist/index.html",
  "apps/site/dist/index.html",
]) {
  // Bun reports a missing file as size 0.
  if (Bun.file(resolve(repoRoot, artifact)).size === 0) {
    console.error(
      `Missing or empty ${artifact}; build first, or omit --skip-build to build automatically.`,
    );
    process.exit(1);
  }
}

// Wrangler reads `.env`, `.env.local` and, for a named environment,
// `.env.<env>.local` by itself, the last one winning. Exported values beat all
// three, so Bun must not export the files first: `--no-env-file` here and in
// package.json keeps `.env.local` from overriding the staging account or token.

// Production is Wrangler's top-level environment, which is selected by an empty
// `--env`. Mapping it here, once, is why nothing downstream has to remember
// that an absent value deploys production.
const wranglerEnvironment = environment === "production" ? "" : environment;

console.log(
  `\nDeploying to ${environment}. Sequential and not atomic: a failure partway ` +
    `leaves some workers on the new version.`,
);

// Order matters. A service binding resolves its target by name at deploy time,
// so api and app must exist before site binds to them. It is not a traffic
// switch: the running site reaches each new worker as soon as it deploys, so
// adjacent versions have to be compatible.
for (const config of [
  "apps/api/wrangler.jsonc",
  "apps/app/wrangler.jsonc",
  "apps/site/wrangler.jsonc",
]) {
  await run([
    "bun",
    "--no-env-file",
    "wrangler",
    "deploy",
    "--config",
    config,
    "--env",
    wranglerEnvironment,
  ]);
}
