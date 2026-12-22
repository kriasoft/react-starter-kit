/**
 * @file Builds and deploys the three workers to one environment.
 *
 * `bun deploy:staging` and `bun deploy:production` run this, locally and in
 * `deploy.yml`, so both deploy in the same order with the same environment
 * mapping. CI passes `--skip-build` to deploy the build it already verified.
 *
 * It deploys what the `wrangler.jsonc` files say, after the same target check
 * CI runs. CI applies its `DEPLOY_*` overrides to those files beforehand.
 *
 * Migrations are a separate step that runs first: `bun db:migrate:staging`.
 *
 * Those commands pass `--no-env-file`, because Wrangler loads the env files
 * itself. A value Bun loaded from `.env.local` would be inherited and beat
 * the staging account or token in `.env.staging.local`.
 */

import { resolve } from "node:path";

import {
  checkTarget,
  isEnvironment,
  readConfigs,
  reportProblems,
} from "./deploy-target";

const USAGE = "Usage: bun deploy:<staging|production> [--skip-build]";

const repoRoot = resolve(import.meta.dir, "..");
const [environment, ...options] = Bun.argv.slice(2);

if (
  !isEnvironment(environment) ||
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

reportProblems(checkTarget(environment, await readConfigs()));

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

// An empty `--env` selects Wrangler's top-level environment, production.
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
    "wrangler",
    "deploy",
    "--config",
    config,
    "--env",
    wranglerEnvironment,
  ]);
}
