/**
 * @file Creates an environment's database role and Hyperdrive configuration, or
 * gives both a new password.
 *
 * Usage: bun hyperdrive:<staging|production> [--apply] [--reset-password]
 *
 * Without `--apply` it only reads, and prints what it would do. Resetting the
 * password of an existing role takes a flag, because anything else that signs
 * in with the role loses access.
 *
 * A script, because Postgres and Hyperdrive must get the same password, which
 * neither returns. Here it is only in memory: psql reads it from stdin, and the
 * Cloudflare API gets it directly, since Wrangler accepts it only as an
 * argument, which other processes can see.
 *
 * The settings match `infra/modules/cloudflare`, so that Terraform can adopt the
 * configuration; change them together. See docs/adr/0002-terraform-wrangler-boundary.md.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

import { isLocalDatabase } from "@repo/db/local-database";

import {
  type Configs,
  type Environment,
  hyperdriveBindings,
  isEnvironment,
  isHyperdriveId,
  readConfigs,
  selectBlock,
} from "./deploy-target";

const USAGE =
  "Usage: bun hyperdrive:<staging|production> [--apply] [--reset-password]";
const API = "https://api.cloudflare.com/client/v4";
const repoRoot = resolve(import.meta.dirname, "..");

export type Origin = {
  scheme: string;
  host: string;
  port: number;
  database: string;
  user: string;
};
export type Hyperdrive = {
  id: string;
  name: string;
  origin: Partial<Origin>;
  caching?: { disabled?: boolean };
};

/** The owner's connection, as the variables psql reads. */
export function parseOwnerUrl(value: string) {
  // Never put the value in an error: it holds the owner's password.
  const url = URL.parse(value);
  if (!url || !/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error("DATABASE_URL is not a PostgreSQL connection string.");
  }
  // Only the host: `pg` prints a long warning about `sslmode=require`.
  if (isLocalDatabase(`postgres://${url.host}`)) {
    throw new Error("DATABASE_URL is a local database.");
  }
  if (url.hostname.includes("-pooler.")) {
    throw new Error(
      'DATABASE_URL has Neon\'s pooled host. Remove "-pooler" from it: Hyperdrive is itself the pool.',
    );
  }

  const connection: Record<string, string> = {
    // The URL parser keeps the case, and hosts are compared below.
    PGHOST: url.hostname.toLowerCase(),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: "require",
    // `sslmode=require` accepts any certificate. This proves that the server knows
    // the password too, before it gets any SQL.
    PGCHANNELBINDING: "require",
  };
  const parameters: Record<string, string> = {
    sslmode: "PGSSLMODE",
    channel_binding: "PGCHANNELBINDING",
    options: "PGOPTIONS",
  };
  for (const [name, parameter] of url.searchParams) {
    const variable = parameters[name];
    if (!variable) {
      throw new Error(`DATABASE_URL has the unsupported parameter "${name}".`);
    }
    connection[variable] = parameter;
  }
  if (!connection.PGUSER || !connection.PGPASSWORD || !connection.PGDATABASE) {
    throw new Error("DATABASE_URL needs a user, a password and a database.");
  }
  return connection;
}

/** The existing configuration to use, if any. Throws if the choice is unsafe. */
export function findConfiguration(
  environment: Environment,
  configs: Configs,
  existing: Hyperdrive[],
  origin: Origin,
) {
  const block = selectBlock(configs.api, environment);
  const id = block && hyperdriveBindings(block)[0]?.id;
  let current: Hyperdrive | undefined;
  let name: string;

  if (isHyperdriveId(id)) {
    // The deployed worker uses this one, whatever its name.
    current = existing.find((entry) => entry.id === id.toLowerCase());
    if (!current) {
      throw new Error(
        `apps/api/wrangler.jsonc has the ${environment} Hyperdrive ID ${id}, which is not in this Cloudflare account. Check the account. If the configuration was deleted, replace the ID with a placeholder to create a new one.`,
      );
    }
    name = current.name;
  } else {
    const slug = /^(.+)-api$/.exec(String(configs.api.name))?.[1];
    if (!slug || slug === "example") {
      throw new Error(
        `The API worker is named ${JSON.stringify(configs.api.name)} in apps/api/wrangler.jsonc. Name it "<your-prefix>-api" first: the configuration gets the same prefix.`,
      );
    }
    name = `${slug}-${environment}`;
    const named = existing.filter((entry) => entry.name === name);
    if (named.length > 1) {
      throw new Error(
        `This account has ${named.length} Hyperdrive configurations named ${name}. Put the right ID in apps/api/wrangler.jsonc.`,
      );
    }
    current = named[0];
  }

  if (current) {
    const { scheme, ...rest } = current.origin;
    const found = {
      ...rest,
      scheme: scheme?.replace("postgresql", "postgres"),
    };
    const different = (Object.keys(origin) as (keyof Origin)[]).filter(
      (key) => found[key] !== origin[key],
    );
    if (different.length > 0) {
      throw new Error(
        `Hyperdrive configuration ${name} does not match DATABASE_URL in .env.${environment}.local: ${different
          .map((key) => `${key} is ${found[key]}, expected ${origin[key]}`)
          .join("; ")}.`,
      );
    }
    if (current.caching?.disabled !== true) {
      throw new Error(
        `Hyperdrive configuration ${name} caches queries, so session and role checks can read stale rows. Run: bun wrangler hyperdrive update ${current.id} --caching-disabled`,
      );
    }
  }

  // Roles span the databases of a host, so a new password would lock out any
  // other configuration with this role. The other environment's role on this
  // database means that one database serves both.
  const conflict = existing.find(
    (entry) =>
      entry !== current &&
      entry.origin.host === origin.host &&
      (entry.origin.user === origin.user ||
        (entry.origin.database === origin.database &&
          ["app_staging", "app_production"].includes(entry.origin.user ?? ""))),
  );
  if (conflict) {
    throw new Error(
      `Hyperdrive configuration ${conflict.name} (${conflict.id}) already uses ${conflict.origin.user} on ${origin.host}, database ${conflict.origin.database}. Check DATABASE_URL in .env.${environment}.local, and that apps/api/wrangler.jsonc has the right ID.`,
    );
  }

  return { name, current };
}

/** SQL for psql, which `password` reaches only through stdin. */
export function passwordSql(
  role: string,
  password: string,
  exists: { role: boolean; configuration: boolean },
) {
  return [
    `\\set role ${role}`,
    `\\set password ${password}`,
    // Also repairs the grants of a role left without a configuration. A plain
    // rotation has no reason to touch them.
    ...(exists.role && exists.configuration
      ? []
      : ["\\i packages/db/scripts/create-app-role.sql"]),
    // The file never changes the password of an existing role.
    ...(exists.role ? [`ALTER ROLE :"role" PASSWORD :'password';`] : []),
    "",
  ].join("\n");
}

type Run = (
  command: string[],
  options?: { env?: Record<string, string>; input?: string },
) => { status: number | null; stdout: string; stderr: string };

type CloudflareResponse<T> = {
  success: boolean;
  errors?: { code: number; message: string }[];
  result: T;
  result_info?: { page: number; per_page: number; total_count: number };
};

type Options = { apply: boolean; resetPassword: boolean };

export async function setUpHyperdrive(
  environment: Environment,
  { apply, resetPassword }: Options,
  deps: {
    configs: Configs;
    ownerUrl: string;
    accountId?: string;
    run: Run;
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    log: (message: string) => void;
  },
) {
  const { configs, run, log } = deps;
  const connection = parseOwnerUrl(deps.ownerUrl);
  const role = `app_${environment}`;
  const origin: Origin = {
    scheme: "postgres",
    host: connection.PGHOST,
    port: Number(connection.PGPORT),
    database: connection.PGDATABASE,
    user: role,
  };

  // The same flags as `scripts/deploy.ts`, so that Wrangler reads the same env
  // files and both use the same login.
  const wrangler = (...args: string[]) => {
    const { status, stdout, stderr } = run([
      "bun",
      "wrangler",
      ...args,
      "--config",
      "apps/api/wrangler.jsonc",
      `--env=${environment === "production" ? "" : environment}`,
    ]);
    if (status !== 0) {
      throw new Error(
        `\`wrangler ${args.join(" ")}\` failed. Sign in with \`bun wrangler login\`.\n${stderr}`,
      );
    }
    return JSON.parse(stdout);
  };

  let { accountId } = deps;
  if (!accountId) {
    const accounts: { id: string; name: string }[] =
      wrangler("whoami", "--json").accounts ?? [];
    if (accounts.length !== 1) {
      throw new Error(
        accounts.length === 0
          ? "Wrangler has no Cloudflare account. Run `bun wrangler login`."
          : `Wrangler can use several accounts. Export CLOUDFLARE_ACCOUNT_ID with the one you deploy to:\n${accounts.map(({ id, name }) => `  ${id}  ${name}`).join("\n")}`,
      );
    }
    accountId = accounts[0].id;
  }

  const { token } = wrangler("auth", "token", "--json");
  if (!token) {
    throw new Error(
      "Wrangler uses a global API key. Use `bun wrangler login` or CLOUDFLARE_API_TOKEN instead.",
    );
  }

  const cloudflare = async <T>(method: string, path: string, body?: object) => {
    const response = await deps.fetch(
      `${API}/accounts/${accountId}/hyperdrive/configs${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      },
    );
    const json = (await response.json().catch(() => undefined)) as
      | CloudflareResponse<T>
      | undefined;
    if (!json?.success) {
      const errors = json?.errors ?? [];
      throw new Error(
        `Cloudflare answered ${response.status}: ${errors.map(({ code, message }) => `${message} (${code})`).join("; ") || "no details"}`,
      );
    }
    return json;
  };

  const existing: Hyperdrive[] = [];
  for (let page = 1, more = true; more; page++) {
    const { result, result_info: info } = await cloudflare<Hyperdrive[]>(
      "GET",
      `?page=${page}`,
    );
    existing.push(...result);
    more = !!info && info.page * info.per_page < info.total_count;
  }
  const { name, current } = findConfiguration(
    environment,
    configs,
    existing,
    origin,
  );

  const psql = (input: string, password = "") => {
    const { status, stdout, stderr } = run(
      // One transaction, so that a failure leaves no half-made role. `-X` skips
      // the user's psqlrc.
      [
        "psql",
        "-XwqAt",
        "-v",
        "ON_ERROR_STOP=1",
        "--single-transaction",
        "-f",
        "-",
      ],
      { env: connection, input },
    );
    if (status !== 0) {
      // psql exits with 3 when a statement failed, which rolls back. A connection
      // lost during the commit leaves the outcome unknown.
      const outcome =
        password && status !== 3
          ? `the password of ${role} may have changed. Solve the problem below, then run this again. If ${role} exists by then, add --reset-password`
          : "nothing was changed";
      // Postgres quotes the failed statement, which can hold the password.
      throw new Error(
        `psql failed, and ${outcome}.\n${password ? stderr.replaceAll(password, "***") : stderr}`,
      );
    }
    return stdout.trim();
  };
  const roleExists =
    psql(`SELECT count(*) FROM pg_roles WHERE rolname = '${role}';\n`) === "1";

  log(`Cloudflare account  ${accountId}`);
  log(`Database            ${origin.database} on ${origin.host}`);
  log(`Role                ${role} (${roleExists ? "exists" : "missing"})`);
  log(`Hyperdrive          ${name} (${current?.id ?? "missing"})`);

  const place = `the HYPERDRIVE binding in apps/api/wrangler.jsonc, ${environment === "production" ? "at the top level" : `under env.${environment}`}`;
  const block = selectBlock(configs.api, environment);
  const configured = block && hyperdriveBindings(block)[0]?.id;
  const reportId = (id: string) =>
    log(
      id === String(configured).toLowerCase()
        ? "The ID is already in apps/api/wrangler.jsonc."
        : `Next: put the ID ${id} into ${place}.`,
    );

  if (roleExists && !resetPassword) {
    if (!current) {
      throw new Error(
        `${role} already exists, and its password cannot be read. If nothing else signs in with it, add --reset-password.`,
      );
    }
    log(
      "\nBoth exist, so there is nothing to create. This does not prove that their passwords match: sign in to the app to check. --reset-password sets a new one in both.",
    );
    reportId(current.id);
    return;
  }

  const actions = [
    roleExists ? `set a new password for ${role}` : `create ${role}`,
    current ? `give the password to ${name}` : `create ${name}`,
  ].join(", then ");
  if (!apply) {
    log(`\nWould ${actions}. Nothing was changed; add --apply to do it.`);
    return;
  }

  const password = randomBytes(24).toString("hex");
  psql(
    passwordSql(role, password, {
      role: roleExists,
      configuration: current !== undefined,
    }),
    password,
  );

  let id = current?.id;
  try {
    if (id) {
      await cloudflare("PATCH", `/${id}`, { origin: { password } });
    } else {
      const { result } = await cloudflare<Hyperdrive>("POST", "", {
        name,
        origin: { ...origin, password },
        caching: { disabled: true },
        // The most the Workers Free plan allows.
        origin_connection_limit: 20,
      });
      id = result.id;
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${role} has a new password, but Hyperdrive may not have it${current ? ", so the API's new database connections can fail until you fix this" : ""}. Solve the problem below, then run this again with --apply --reset-password.\n${reason.replaceAll(password, "***")}`,
    );
  }

  log(`\nDone: ${actions}.`);
  reportId(id);
  if (current)
    log("Sign in to the app to check that the API reaches its database.");
}

if (import.meta.main) {
  const [environment, ...options] = process.argv.slice(2);
  if (
    !isEnvironment(environment) ||
    options.some((option) => !["--apply", "--reset-password"].includes(option))
  ) {
    console.error(USAGE);
    process.exit(1);
  }

  try {
    // Only this file, as in packages/db/drizzle.config.ts: an exported value
    // could belong to another environment.
    const envFile = `.env.${environment}.local`;
    const envPath = resolve(repoRoot, envFile);
    const ownerUrl =
      existsSync(envPath) &&
      parseEnv(readFileSync(envPath, "utf8")).DATABASE_URL;
    if (!ownerUrl) {
      throw new Error(
        `Set DATABASE_URL in ${envFile} to the database owner's unpooled connection string.`,
      );
    }

    // A new password would last only until the next apply. Not an error, because
    // a changed name does not prove that anything was applied.
    const rootFile = resolve(repoRoot, `infra/envs/${environment}/main.tf`);
    if (
      existsSync(rootFile) &&
      !/organization\s*=\s*"example"/.test(readFileSync(rootFile, "utf8"))
    ) {
      console.warn(
        `warning: infra/envs/${environment} names an HCP Terraform organization. If Terraform manages this configuration, stop and follow infra/README.md.\n`,
      );
    }

    await setUpHyperdrive(
      environment,
      {
        apply: options.includes("--apply"),
        resetPassword: options.includes("--reset-password"),
      },
      {
        configs: await readConfigs(),
        ownerUrl,
        accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
        fetch,
        log: console.log,
        run: ([file, ...args], { env, input } = {}) => {
          // An inherited PGHOSTADDR or PGSERVICE would send psql elsewhere.
          const inherited = Object.entries(process.env).filter(
            ([name]) => !name.toUpperCase().startsWith("PG"),
          );
          const { error, status, stdout, stderr } = spawnSync(file, args, {
            cwd: repoRoot,
            env: { ...Object.fromEntries(inherited), ...env },
            input,
            encoding: "utf8",
          });
          if (error) throw new Error(`Cannot run ${file}: ${error.message}`);
          return { status, stdout, stderr };
        },
      },
    );
  } catch (error) {
    console.error(
      `error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
