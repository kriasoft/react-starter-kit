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
 * `--preflight` builds and checks everything a release needs, then stops before
 * changing anything. CI has its own, whose steps get only the credentials they
 * need (`deploy.yml`).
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
  selectBlock,
} from "./deploy-target";

const USAGE =
  "Usage: bun deploy:<staging|production> [--preflight | --skip-build]";

const repoRoot = resolve(import.meta.dir, "..");
const [environment, ...options] = Bun.argv.slice(2);

if (
  !isEnvironment(environment) ||
  options.length > 1 ||
  options.some((option) => !["--preflight", "--skip-build"].includes(option))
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

const configs = await readConfigs();
reportProblems(checkTarget(environment, configs));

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

/** Wrangler enforces `secrets.required` only at upload, after the migration. */
async function checkSecrets(required: string[]) {
  if (required.length === 0) return;

  const worker = [
    "--config",
    "apps/api/wrangler.jsonc",
    `--env=${wranglerEnvironment}`,
  ];
  const child = Bun.spawn(["bun", "wrangler", "secret", "list", ...worker], {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  // Only a missing worker has no secrets. After any other failure, setting them
  // again could replace a live BETTER_AUTH_SECRET and sign everyone out.
  const newWorker =
    exitCode !== 0 && /^.*Worker ".+".* not found/m.test(stderr);
  if (exitCode !== 0 && !newWorker) {
    console.error(`\n${stderr}\nCannot list the API worker's secrets.`);
    process.exit(exitCode);
  }

  const existing: string[] = newWorker
    ? []
    : JSON.parse(stdout).map(({ name }: { name: string }) => name);
  const missing = required.filter((name) => !existing.includes(name));
  if (missing.length === 0) return;

  // Wrangler's own advice for a new worker is to deploy it, which is too early.
  console.error(
    newWorker
      ? "\nThe API worker does not exist in this account. If this is its first release, set its secrets; the first command creates it:"
      : "\nThe API worker is missing secrets. Set each one:",
  );
  for (const name of missing) {
    console.error(`  bun wrangler secret put ${name} ${worker.join(" ")}`);
  }
  process.exit(1);
}

if (options.includes("--preflight")) {
  for (const app of ["api", "app", "site"]) {
    await run([
      "bun",
      "wrangler",
      "deploy",
      "--config",
      `apps/${app}/wrangler.jsonc`,
      "--env",
      wranglerEnvironment,
      "--dry-run",
    ]);
  }
  // A dry run never authenticates. The same flags as the deploy, so that Wrangler
  // reads the same env files and shows the same login.
  await run([
    "bun",
    "wrangler",
    "whoami",
    "--config",
    "apps/api/wrangler.jsonc",
    "--env",
    wranglerEnvironment,
  ]);
  // `checkTarget` has proved that this is a list.
  await checkSecrets(
    selectBlock(configs.api, environment)?.secrets?.required as string[],
  );
  console.log(
    `\nReady to release ${environment}, if that is the right Cloudflare account. Nothing was changed there or in the database.`,
  );
  process.exit(0);
}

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
