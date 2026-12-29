/**
 * @file Checks where a deploy would go, before anything is migrated: a dry run
 * proves that the workers bundle, not that they point to the right place.
 *
 * Usage: bun --no-env-file scripts/deploy-target.ts <staging|production> [--apply-overrides]
 *
 * It only reads, unless `--apply-overrides` is passed. Then three optional
 * variables replace the values that identify a deployment, to keep deployment
 * targets in GitHub environment settings instead of the repository:
 *
 *   DEPLOY_APP_ORIGIN     API `APP_ORIGIN` and the site's custom domain
 *   DEPLOY_HYPERDRIVE_ID  API `HYPERDRIVE` binding
 *   DEPLOY_EMAIL_FROM     API `EMAIL_FROM`
 *
 * Applying one rewrites `wrangler.jsonc` without its comments, so pass the flag
 * only on a disposable checkout. `--no-env-file` keeps local env files out.
 *
 * In GitHub Actions it also outputs `url` and `required-secrets`, the names in
 * the API's `secrets.required`, for later steps.
 */

import { appendFileSync } from "node:fs";
import { resolve } from "node:path";

import { getSenderAddress } from "@repo/shared";
import { z } from "zod";

export type Environment = "staging" | "production";

/**
 * The fields read here; the parsed objects keep all the others. Nothing has
 * validated the JSONC, so their values are `unknown`.
 */
type Block = {
  vars?: Record<string, unknown>;
  hyperdrive?: unknown;
  secrets?: { required?: unknown };
  route?: unknown;
  routes?: unknown;
};
type Config = Block & { name?: unknown; env?: Record<string, Block> };
export type Configs = { api: Config; site: Config };

const OVERRIDES = [
  "DEPLOY_APP_ORIGIN",
  "DEPLOY_HYPERDRIVE_ID",
  "DEPLOY_EMAIL_FROM",
] as const;
type Override = (typeof OVERRIDES)[number];

type CheckResult = {
  origin: string;
  errors: string[];
  warnings: string[];
};

const API_CONFIG = "apps/api/wrangler.jsonc";
const SITE_CONFIG = "apps/site/wrangler.jsonc";

export function isEnvironment(value?: string): value is Environment {
  return value === "staging" || value === "production";
}

/** Production is the top level of a Wrangler config; staging is named. */
export function selectBlock(config: Config, environment: Environment) {
  return environment === "production" ? config : config.env?.[environment];
}

function objects(list: unknown): Record<string, unknown>[] {
  return Array.isArray(list)
    ? list.filter((entry) => typeof entry === "object" && entry !== null)
    : [];
}

/**
 * The custom domains a site block declares itself. Wrangler submits disabled
 * ones too, but only an enabled one serves the app.
 */
function customDomains(block: Block) {
  return objects(block.routes).filter((entry) => entry.custom_domain === true);
}

function enabledDomains(block: Block) {
  return customDomains(block).filter((entry) => entry.enabled !== false);
}

export function hyperdriveBindings(api: Block) {
  return objects(api.hyperdrive).filter((h) => h.binding === "HYPERDRIVE");
}

export function isHyperdriveId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/i.test(value);
}

function lowercase(values: unknown[]) {
  return values.map((value) => String(value).toLowerCase());
}

/** `example.com` is reserved (RFC 2606), so no deployment can own it. */
function isPlaceholder(hostname: unknown) {
  return (
    typeof hostname === "string" && /(^|\.)example\.com\.?$/i.test(hostname)
  );
}

/**
 * Whether it is a lowercase DNS name with at least two labels. The URL parser
 * also accepts `*.acme.dev`, `acme..dev` and IP addresses; a numeric last label
 * is an IPv4 address.
 */
function isHostname(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const labels = value.split(".");
  return (
    labels.length > 1 &&
    labels.every((label) =>
      /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
    ) &&
    !/\.\d+$/.test(value)
  );
}

/** The API's own rule, plus a domain check: Zod accepts `a@foo-.dev`. */
function isEmailSender(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const address = z.email().safeParse(getSenderAddress(value));
  const domain = address.data?.split("@").at(-1)?.toLowerCase();
  return isHostname(domain) && !isPlaceholder(domain);
}

/** Returns changed copies; nothing is written until `checkTarget` passes. */
export function applyOverrides(
  environment: Environment,
  configs: Configs,
  env: Record<string, string | undefined>,
) {
  const result = structuredClone(configs);
  const api = selectBlock(result.api, environment);
  const site = selectBlock(result.site, environment);
  // GitHub passes an unset variable as an empty string.
  const applied = OVERRIDES.filter((name) => env[name]);

  const {
    DEPLOY_APP_ORIGIN: origin,
    DEPLOY_HYPERDRIVE_ID: hyperdriveId,
    DEPLOY_EMAIL_FROM: emailFrom,
  } = env;

  if (origin) {
    if (api) api.vars = { ...api.vars, APP_ORIGIN: origin };

    const hostname = URL.parse(origin)?.hostname;
    if (site && hostname) {
      const enabled = enabledDomains(site);
      // With several, there is no telling which one, so `checkTarget` rejects them.
      if (enabled.length === 1) enabled[0].pattern = hostname;
    }
  }
  if (hyperdriveId && api) {
    const bindings = hyperdriveBindings(api);
    if (bindings.length === 1) bindings[0].id = hyperdriveId;
  }
  if (emailFrom && api) {
    api.vars = { ...api.vars, EMAIL_FROM: emailFrom };
  }

  return { configs: result, applied };
}

export function checkTarget(
  environment: Environment,
  configs: Configs,
  applied: readonly Override[] = [],
): CheckResult {
  const api = selectBlock(configs.api, environment);
  const site = selectBlock(configs.site, environment);
  // Targets that both environments set only as overrides cannot be compared.
  const other = environment === "production" ? "staging" : "production";
  const otherApi = selectBlock(configs.api, other) ?? {};
  const otherSite = selectBlock(configs.site, other) ?? {};
  const errors: string[] = [];
  const warnings: string[] = [];

  const at = (file: string, field: string) =>
    `${environment}: ${environment === "production" ? "" : `env.${environment}.`}${field} in ${file}`;
  const source = (override: Override, file: string, field: string) =>
    applied.includes(override)
      ? `${environment}: ${override}`
      : at(file, field);
  const quote = (value: unknown) =>
    value === undefined ? "missing" : JSON.stringify(value);
  const missingBlock = (file: string) =>
    `${environment}: ${file} is missing env.${environment}. Add the ${environment} block.`;

  let origin = "";
  let originValid = false;

  if (!api) {
    errors.push(missingBlock(API_CONFIG));
  } else {
    // The API disables its auth rate limits in development, so a copied `dev`
    // block must not pass.
    const name = api.vars?.ENVIRONMENT;
    if (name !== environment) {
      errors.push(
        `${at(API_CONFIG, "vars.ENVIRONMENT")} is ${quote(name)}. Set it to "${environment}".`,
      );
    }

    // Wrangler does not inherit it, and without it neither CI nor Wrangler
    // notices a missing secret.
    if (!Array.isArray(api.secrets?.required)) {
      errors.push(
        `${at(API_CONFIG, "secrets.required")} is missing. List the secrets the API needs, or set it to [] for none.`,
      );
    }

    // Staging only warns, so a trial needs no commit. There is no override: the
    // app is built with the committed name, before the environment is known.
    const appName = api.vars?.APP_NAME;
    if (
      typeof appName !== "string" ||
      ["", "example"].includes(appName.trim().toLowerCase())
    ) {
      (environment === "production" ? errors : warnings).push(
        `${at(API_CONFIG, "vars.APP_NAME")} is ${quote(appName)}. Set it to your product's name, which emails and passkey prompts show, and do the same in .env for the app's pages.`,
      );
    }

    const value = api.vars?.APP_ORIGIN;
    if (typeof value === "string") origin = value;
    const originSource = source(
      "DEPLOY_APP_ORIGIN",
      API_CONFIG,
      "vars.APP_ORIGIN",
    );
    const url = URL.parse(origin);
    if (url?.origin !== origin || url.protocol !== "https:" || url.port) {
      errors.push(
        `${originSource} is ${quote(value)}. Set it to an HTTPS origin in lowercase, with no port, path or trailing slash.`,
      );
    } else if (isPlaceholder(url.hostname)) {
      errors.push(
        `${originSource} is the placeholder ${quote(value)}. Set it to your own origin.`,
      );
    } else if (!isHostname(url.hostname)) {
      errors.push(
        `${originSource} is ${quote(value)}, which has no valid hostname. Use a DNS name, such as https://app.acme.dev.`,
      );
    } else {
      originValid = true;
    }

    const bindings = hyperdriveBindings(api);
    if (bindings.length !== 1) {
      errors.push(
        `${at(API_CONFIG, "hyperdrive")} has ${bindings.length} "HYPERDRIVE" bindings. Declare exactly one.`,
      );
    } else {
      const { id } = bindings[0];
      const idSource = source(
        "DEPLOY_HYPERDRIVE_ID",
        API_CONFIG,
        "hyperdrive binding HYPERDRIVE (id)",
      );
      const otherIds = lowercase(
        objects(otherApi.hyperdrive).map((entry) => entry.id),
      );
      if (!isHyperdriveId(id)) {
        errors.push(
          `${idSource} is ${quote(id)}. Set it to the ID that \`bun hyperdrive:${environment}\` shows.`,
        );
      } else if (otherIds.includes(id.toLowerCase())) {
        errors.push(
          `${idSource} is also the ID in ${other}. Use a separate Hyperdrive configuration for each environment.`,
        );
      }
    }

    const emailFrom = api.vars?.EMAIL_FROM;
    const emailSource = source(
      "DEPLOY_EMAIL_FROM",
      API_CONFIG,
      "vars.EMAIL_FROM",
    );
    if (!isEmailSender(emailFrom)) {
      errors.push(
        `${emailSource} is ${quote(emailFrom)}. Use an address on a verified domain, as in hello@acme.dev or Acme <hello@acme.dev>.`,
      );
    } else if (
      getSenderAddress(emailFrom).toLowerCase() === "onboarding@resend.dev"
    ) {
      warnings.push(
        `${emailSource} is ${quote(emailFrom)}. Resend's test sender can deliver sign-in codes only to the account owner. Use a verified domain to send codes to other users.`,
      );
    }
  }

  if (!site) {
    errors.push(missingBlock(SITE_CONFIG));
  } else {
    const routesSource = at(SITE_CONFIG, "routes");
    const domains = customDomains(site).map((entry) => entry.pattern);
    const enabled = enabledDomains(site).map((entry) => entry.pattern);
    const otherDomains = lowercase(
      customDomains(otherSite).map((entry) => entry.pattern),
    );
    const hostname = URL.parse(origin)?.hostname;
    const overridden = applied.includes("DEPLOY_APP_ORIGIN");
    if (site.route || otherSite.route) {
      // Reading only `routes` avoids repeating Wrangler's inheritance rules.
      errors.push(
        `${environment}: ${SITE_CONFIG} has a "route". Use "routes" in every environment.`,
      );
    } else if (enabled.length === 0) {
      // Without its own `routes`, staging would inherit production's domains.
      errors.push(
        `${routesSource} has no enabled custom domain. Add { "pattern": "<hostname>", "custom_domain": true }.`,
      );
    } else if (overridden && enabled.length > 1) {
      errors.push(
        `${environment}: DEPLOY_APP_ORIGIN cannot choose between ${enabled.length} enabled custom domains in "routes" of ${SITE_CONFIG}. Keep one enabled, or unset DEPLOY_APP_ORIGIN and configure APP_ORIGIN and routes in both files.`,
      );
    } else if (originValid || !overridden) {
      // An invalid override is reported above; the route only repeats it.
      let domainsValid = true;
      for (const domain of domains) {
        const problem = isPlaceholder(domain)
          ? "a placeholder. Set it to your own hostname."
          : !isHostname(domain)
            ? "not a valid hostname. Use a lowercase DNS name, such as app.acme.dev."
            : otherDomains.includes(domain)
              ? `also a custom domain of ${other}. In CI, Wrangler would move it to this worker without asking.`
              : undefined;
        if (!problem) continue;
        domainsValid = false;
        const domainSource =
          overridden && domain === hostname
            ? `${environment}: DEPLOY_APP_ORIGIN`
            : routesSource;
        errors.push(
          `${domainSource} has the custom domain ${quote(domain)}, which is ${problem}`,
        );
      }

      // The site forwards the browser's host. Better Auth uses APP_ORIGIN for
      // trusted origins and passkey verification.
      if (domainsValid && hostname && !enabled.includes(hostname)) {
        errors.push(
          `${routesSource} has no enabled custom domain for ${quote(hostname)}, the hostname of APP_ORIGIN. Make the two match.`,
        );
      }
    }
  }

  return { origin, errors, warnings };
}

const repoRoot = resolve(import.meta.dirname, "..");

export async function readConfigs(): Promise<Configs> {
  const read = async (path: string) =>
    Bun.JSONC.parse(await Bun.file(resolve(repoRoot, path)).text()) as Config;
  return { api: await read(API_CONFIG), site: await read(SITE_CONFIG) };
}

/** Prints the problems, as annotations in GitHub Actions; exits on an error. */
export function reportProblems({ errors, warnings }: CheckResult): void {
  // As @actions/core does: the runner decodes these three in annotation data.
  const escape = (message: string) =>
    message
      .replaceAll("%", "%25")
      .replaceAll("\r", "%0D")
      .replaceAll("\n", "%0A");
  const print = (level: "error" | "warning", message: string) =>
    process.env.GITHUB_ACTIONS === "true"
      ? console.log(`::${level}::${escape(message)}`)
      : console.error(`${level}: ${message}`);

  for (const message of warnings) print("warning", message);
  for (const message of errors) print("error", message);
  if (errors.length > 0) process.exit(1);
}

if (import.meta.main) {
  const [environment, ...options] = Bun.argv.slice(2);
  if (
    !isEnvironment(environment) ||
    options.some((option) => option !== "--apply-overrides")
  ) {
    console.error(
      "Usage: bun --no-env-file scripts/deploy-target.ts <staging|production> [--apply-overrides]",
    );
    process.exit(1);
  }

  const { configs, applied } = applyOverrides(
    environment,
    await readConfigs(),
    // Ignored by default, so a variable exported for one environment cannot
    // change the check of another.
    options.includes("--apply-overrides") ? process.env : {},
  );
  const result = checkTarget(environment, configs, applied);
  reportProblems(result);

  const write = (path: string, config: Config) =>
    Bun.write(resolve(repoRoot, path), JSON.stringify(config, null, 2) + "\n");
  // Every override changes the API; only the origin also changes the site.
  if (applied.length > 0) await write(API_CONFIG, configs.api);
  if (applied.includes("DEPLOY_APP_ORIGIN"))
    await write(SITE_CONFIG, configs.site);
  for (const name of applied) console.log(`Applied ${name}`);

  console.log(`Deployment target: ${environment} → ${result.origin}`);
  if (process.env.GITHUB_OUTPUT) {
    const required = selectBlock(configs.api, environment)?.secrets?.required;
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `url=${result.origin}\nrequired-secrets=${JSON.stringify(required)}\n`,
    );
  }
}
