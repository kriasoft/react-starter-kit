import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as Alchemist from "alchemy/Alchemist";
import { inMemoryState } from "alchemy/State";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { settings as committed } from "./alchemy.run";
import { alchemyArguments } from "./cli";
import { infra, type Settings, type StageSettings } from "./infra";

// These run Alchemy's own planner and Cloudflare provider, as the CLI does,
// against a fake API. A request that it does not know fails the test.

const ACCOUNT = "a".repeat(32);
const HYPERDRIVE_ID = "f".repeat(32);
const DATABASE = {
  DATABASE_HOST: "ep-cool-1.us-east-2.aws.neon.tech",
  DATABASE_NAME: "app",
  DATABASE_USER: "app_user",
  DATABASE_PASSWORD: "p@ss/word",
};

type Call = { method: string; path: string; body: unknown };

/** Keeps what was created, so that a second deploy can find it. */
function fakeCloudflare() {
  const calls: Call[] = [];
  const configs: Record<string, unknown>[] = [];
  const buckets: Record<string, unknown>[] = [];
  const cors = new Map<string, unknown>();
  // What R2 gives a new bucket.
  let lifecycle: unknown = {
    rules: [
      {
        id: "Default Multipart Abort Rule",
        enabled: true,
        conditions: { prefix: "" },
        abortMultipartUploadsTransition: {
          condition: { type: "Age", maxAge: 604800 },
        },
      },
    ],
  };

  const ok = (result: unknown) =>
    Response.json({ success: true, errors: [], messages: [], result });
  const notFound = (code: number, message: string) =>
    Response.json(
      { success: false, errors: [{ code, message }], messages: [] },
      { status: 404 },
    );

  async function respond(request: Request) {
    const { origin, pathname, searchParams } = new URL(request.url);
    const prefix = `/client/v4/accounts/${ACCOUNT}`;
    if (
      origin !== "https://api.cloudflare.com" ||
      !pathname.startsWith(prefix)
    ) {
      throw new Error(`Unexpected request to ${request.url}`);
    }
    const text = await request.text();
    const body = text ? JSON.parse(text) : undefined;
    const path = pathname.slice(prefix.length);
    const { method } = request;
    calls.push({ method, path, body });

    if (path === "/hyperdrive/configs") {
      if (method === "GET") {
        // The provider reads pages until one is empty.
        return ok(Number(searchParams.get("page") ?? 1) > 1 ? [] : configs);
      }
      if (method === "POST") {
        const { password: _, ...origin } = body.origin;
        configs.push({ id: HYPERDRIVE_ID, ...body, origin });
        return ok(configs.at(-1));
      }
    }
    if (path === `/hyperdrive/configs/${HYPERDRIVE_ID}`) {
      if (method === "GET") return ok(configs[0]);
      if (method === "PUT") {
        const { password: _, ...origin } = body.origin;
        configs[0] = { id: HYPERDRIVE_ID, ...body, origin };
        return ok(configs[0]);
      }
    }
    if (path === "/r2/buckets" && method === "POST") {
      buckets.push(body);
      return ok(body);
    }
    const [, name, resource] =
      /^\/r2\/buckets\/([^/]+)(?:\/(.+))?$/.exec(path) ?? [];
    if (name && method === "GET") {
      if (!resource) {
        const bucket = buckets.find((bucket) => bucket.name === name);
        return bucket ? ok(bucket) : notFound(10006, "No such bucket.");
      }
      if (resource === "cors") {
        return cors.has(name)
          ? ok(cors.get(name))
          : notFound(10059, "No CORS configuration.");
      }
      if (resource === "lifecycle") return ok(lifecycle);
      if (resource === "domains/custom") return ok({ domains: [] });
      if (resource === "domains/managed") {
        return ok({ bucketId: name, domain: "x.r2.dev", enabled: false });
      }
    }
    if (name && resource === "cors" && method === "PUT") {
      cors.set(name, body);
      return ok({});
    }
    if (name && resource === "lifecycle" && method === "PUT") {
      lifecycle = body;
      return ok({});
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  }

  vi.stubGlobal("fetch", (...args: ConstructorParameters<typeof Request>) =>
    respond(new Request(...args)),
  );
  return {
    calls,
    lifecycle: () => lifecycle,
    writes: () => calls.filter(({ method }) => method !== "GET"),
  };
}

let cloudflare: ReturnType<typeof fakeCloudflare>;
let state: ReturnType<typeof inMemoryState>;
let directory: string;
const cwd = process.cwd();

beforeEach(() => {
  cloudflare = fakeCloudflare();
  // Shared by every run in a test.
  state = inMemoryState();

  // An empty working directory and home: the root `.env` and the developer's
  // Alchemy profile must not decide a result.
  directory = mkdtempSync(join(tmpdir(), "infra-alchemy-"));
  process.chdir(directory);
  vi.stubEnv("ALCHEMY_HOME", join(directory, "home"));
  vi.stubEnv("ALCHEMY_DIR", join(directory, ".alchemy"));
  vi.stubEnv("ALCHEMY_PROFILE", undefined);
  vi.stubEnv("DO_NOT_TRACK", "1");
  vi.stubEnv("CI", "true");
  vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", ACCOUNT);
  vi.stubEnv("CLOUDFLARE_API_TOKEN", "test-token");
  for (const [name, value] of Object.entries(DATABASE)) vi.stubEnv(name, value);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.chdir(cwd);
  rmSync(directory, { recursive: true });
});

const uploads = { corsOrigins: ["https://acme.dev"] };

function settings(stage: StageSettings = {}, projectSlug = "acme"): Settings {
  return {
    stackName: "acme-infra",
    projectSlug,
    stages: { staging: stage, production: stage },
  };
}

type Options = {
  stage?: string;
  operation?: "deploy" | "destroy";
  openState?: () => typeof state;
};

function plan(
  config: Settings,
  {
    stage = "staging",
    operation = "deploy",
    openState = () => state,
  }: Options = {},
) {
  return Alchemist.plan({ stack: infra(config, openState), stage, operation });
}

const run = <A, E>(
  effect: Effect.Effect<A, E, Effect.Services<ReturnType<typeof plan>>>,
) =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(Alchemist.layer()),
      // Effect's default reads the environment once, and keeps the first test's.
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnv(),
      ),
      Effect.scoped,
    ),
  );

const deploy = (config: Settings, stage?: string) =>
  run(Effect.flatMap(plan(config, { stage }), Alchemist.apply));

describe.each(["staging", "production"])("%s", (stage) => {
  test("creates an uncached Hyperdrive configuration and no bucket", async () => {
    const output = await deploy(settings(), stage);

    expect(cloudflare.writes()).toEqual([
      {
        method: "POST",
        path: "/hyperdrive/configs",
        body: {
          name: `acme-${stage}-alchemy`,
          origin: {
            scheme: "postgres",
            host: DATABASE.DATABASE_HOST,
            port: 5432,
            database: DATABASE.DATABASE_NAME,
            user: DATABASE.DATABASE_USER,
            password: DATABASE.DATABASE_PASSWORD,
          },
          origin_connection_limit: 20,
          caching: { disabled: true },
        },
      },
    ]);
    expect(output).toEqual({
      hyperdrive_id: HYPERDRIVE_ID,
      uploads_bucket_name: null,
    });
  });

  test("creates a bucket that accepts uploads from the listed origins", async () => {
    const output = await deploy(
      settings({
        uploads: {
          corsOrigins: ["https://acme.dev", "http://localhost:5173"],
          locationHint: "weur",
        },
      }),
      stage,
    );

    const name = `acme-${stage}-alchemy-uploads`;
    expect(cloudflare.writes().slice(1)).toEqual([
      {
        method: "POST",
        path: "/r2/buckets",
        body: { name, locationHint: "weur" },
      },
      {
        method: "PUT",
        path: `/r2/buckets/${name}/cors`,
        body: {
          rules: [
            {
              allowed: {
                origins: ["https://acme.dev", "http://localhost:5173"],
                methods: ["PUT"],
                headers: ["content-type"],
              },
              maxAgeSeconds: 3600,
            },
          ],
        },
      },
    ]);
    expect(output.uploads_bucket_name).toBe(name);
  });

  test("refuses to replace or delete either resource", async () => {
    const before = settings({ uploads });
    await deploy(before, stage);
    const writes = cloudflare.writes().length;

    const moved = settings({ uploads: { ...uploads, locationHint: "apac" } });
    await expect(run(plan(moved, { stage }))).rejects.toThrow(
      "Refusing to replace 'Uploads'",
    );
    await expect(run(plan(settings(), { stage }))).rejects.toThrow(
      "Refusing to delete 'Uploads'",
    );
    await expect(
      run(plan(before, { stage, operation: "destroy" })),
    ).rejects.toThrow(/delete 'Database', delete 'Uploads'/);

    const renamed = settings({ uploads }, "other");
    await expect(run(plan(renamed, { stage }))).rejects.toThrow(
      /replace 'Database', replace 'Uploads'/,
    );

    expect(cloudflare.writes()).toHaveLength(writes);
  });
});

test("applies a custom connection limit", async () => {
  await deploy(settings({ connectionLimit: 60 }));
  expect(cloudflare.writes()[0]?.body).toMatchObject({
    origin_connection_limit: 60,
  });
});

test("uses each stage's own settings", async () => {
  const config = settings();
  config.stages.production = { uploads };
  await deploy(config, "staging");
  expect(cloudflare.writes().map(({ path }) => path)).toEqual([
    "/hyperdrive/configs",
  ]);
  const { summary } = await run(plan(config, { stage: "production" }));
  expect(summary.create).toBe(2);
});

test("plans no change after a deploy", async () => {
  await deploy(settings({ uploads }));
  const { summary } = await run(plan(settings({ uploads })));
  expect(summary).toMatchObject({ noop: 2, create: 0, update: 0, replace: 0 });
});

test("a new password keeps the Hyperdrive ID", async () => {
  await deploy(settings());
  vi.stubEnv("DATABASE_PASSWORD", "rotated");
  await expect(deploy(settings())).resolves.toMatchObject({
    hyperdrive_id: HYPERDRIVE_ID,
  });
  expect(cloudflare.writes().at(-1)).toMatchObject({
    method: "PUT",
    path: `/hyperdrive/configs/${HYPERDRIVE_ID}`,
    body: { origin: { password: "rotated" }, caching: { disabled: true } },
  });
});

test("after losing its state, finds both resources by name", async () => {
  await deploy(settings({ uploads }));
  const writes = cloudflare.writes().length;
  state = inMemoryState();

  const { summary } = await run(
    plan(settings({ uploads }), { stage: "staging" }),
  );
  expect(summary).toMatchObject({
    adopted: 2,
    create: 0,
    replace: 0,
    delete: 0,
  });

  await deploy(settings({ uploads }));
  // Only Hyperdrive, to send the password, which Cloudflare never returns.
  expect(
    cloudflare
      .writes()
      .slice(writes)
      .map(({ method, path }) => `${method} ${path}`),
  ).toEqual([`PUT /hyperdrive/configs/${HYPERDRIVE_ID}`]);
});

test("keeps R2's cleanup of abandoned multipart uploads", async () => {
  await deploy(settings({ uploads }));
  expect(cloudflare.lifecycle()).toMatchObject({
    rules: [
      {
        enabled: true,
        abortMultipartUploadsTransition: { condition: { maxAge: 604800 } },
      },
    ],
  });
});

test("the longest slug fits the R2 name limit", async () => {
  await deploy(settings({ uploads }, "a".repeat(36)), "production");
  const bucket = cloudflare.writes().find(({ path }) => path === "/r2/buckets");
  expect(bucket?.body).toEqual({
    name: `${"a".repeat(36)}-production-alchemy-uploads`,
  });
});

test.each<[string, Settings, string]>([
  ["an uppercase slug", settings({}, "Acme"), "lowercase alphanumeric"],
  ["a trailing hyphen", settings({}, "acme-"), "lowercase alphanumeric"],
  ["a long slug", settings({}, "a".repeat(37)), "36 characters or fewer"],
  [
    "an empty location hint",
    // As from an unset variable; the type does not allow it.
    settings({ uploads: { ...uploads, locationHint: "" as "weur" } }),
    "locationHint must be one of",
  ],
  ["no CORS origin", settings({ uploads: { corsOrigins: [] } }), "Set uploads"],
  ...["*", "https://*.acme.dev", "https://acme.dev/", "https://acme.dev/a"].map(
    (origin): [string, Settings, string] => [
      `the origin ${origin}`,
      settings({ uploads: { corsOrigins: ["https://acme.dev", origin] } }),
      "List exact origins",
    ],
  ),
])("rejects %s", async (_, config, message) => {
  await expect(run(plan(config))).rejects.toThrow(message);
  expect(cloudflare.calls).toEqual([]);
});

test.each([
  ["DATABASE_HOST", "postgres://db.acme.dev", "lowercase hostname only"],
  ["DATABASE_HOST", "db.acme.dev:5432", "lowercase hostname only"],
  ["DATABASE_HOST", "ep-cool-1-pooler.neon.tech", 'remove "-pooler"'],
  ["DATABASE_NAME", undefined, "DATABASE_NAME"],
  ["DATABASE_USER", "", "DATABASE_USER"],
  ["DATABASE_PASSWORD", undefined, "DATABASE_PASSWORD"],
  ["DATABASE_PASSWORD", "", "DATABASE_PASSWORD is empty"],
])("rejects %s=%s", async (name, value, message) => {
  vi.stubEnv(name, value);
  await expect(run(plan(settings()))).rejects.toThrow(message);
  expect(cloudflare.calls).toEqual([]);
});

// Alchemy falls back to `live_<user>` without a stage. `destroy` does not run
// the stack program.
test.each(["deploy", "destroy"] as const)(
  "%s rejects an unknown stage before it opens the state",
  async (operation) => {
    const openState = vi.fn(() => state);
    for (const stage of ["live_alice", "prod", "Staging"]) {
      await expect(
        run(plan(settings(), { stage, operation, openState })),
      ).rejects.toThrow(`Unknown stage "${stage}"`);
    }
    expect(openState).not.toHaveBeenCalled();
    expect(cloudflare.calls).toEqual([]);
  },
);

test("keeps its state on this machine, readable by its owner only", async () => {
  const { summary } = await run(
    Effect.flatMap(
      Alchemist.plan({
        stack: infra(settings({ uploads })),
        stage: "staging",
        operation: "deploy",
      }),
      (planned) => Effect.as(Alchemist.apply(planned), planned),
    ),
  );
  expect(summary.create).toBe(2);

  const file = join(
    directory,
    ".alchemy/state/acme-infra/staging/Database.json",
  );
  expect(readFileSync(file, "utf8")).toContain(HYPERDRIVE_ID);
  expect(statSync(file).mode & 0o077).toBe(0);
  // A shared store would deploy its own Worker, with Alchemy in its bundle.
  for (const { path } of cloudflare.calls) {
    expect(path).toMatch(/^\/(hyperdrive|r2)\//);
  }
});

const credentials = {
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  CLOUDFLARE_API_TOKEN: "test-token",
};

test("the CLI runs the script's stage without .env files", () => {
  expect(alchemyArguments(["staging", "deploy"], credentials)).toEqual([
    "--no-env-file",
    "node_modules/alchemy/bin/cli.js",
    "deploy",
    "--stage",
    "staging",
  ]);
});

test.each([
  ["no stage", "deploy"],
  ["an unknown stage", "prod deploy"],
  ["another stage", "staging deploy --stage production"],
  ["an env file", "staging deploy --env-file ../.env"],
  ["repairing drift unasked", "staging drift --yes"],
  ["direct access to a state store", "production state"],
  ["deleting everything", "staging unsafe nuke"],
])("the CLI refuses %s", (_, args) => {
  expect(() => alchemyArguments(args.split(" "), credentials)).toThrow("Usage");
});

test.each(["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN"])(
  "the CLI does not fall back to a stored login without %s",
  (name) => {
    expect(() =>
      alchemyArguments(["staging", "plan"], { ...credentials, [name]: "" }),
    ).toThrow(name);
  },
);

describe("with .env files", () => {
  beforeEach(() => {
    const lines = Object.entries({
      ...DATABASE,
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      CLOUDFLARE_API_TOKEN: "from-dotenv",
    }).map(([name, value]) => `${name}=${value}\n`);
    for (const file of [".env", ".env.local"]) {
      writeFileSync(join(directory, file), lines.join(""));
    }
  });

  test("ignores their database settings", async () => {
    vi.stubEnv("DATABASE_PASSWORD", undefined);
    await expect(run(plan(settings()))).rejects.toThrow("DATABASE_PASSWORD");
  });

  test("ignores their Cloudflare credentials", async () => {
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", undefined);
    vi.stubEnv("CLOUDFLARE_API_TOKEN", undefined);
    await expect(run(plan(settings()))).rejects.toThrow(
      /CLOUDFLARE_ACCOUNT_ID|credentials/i,
    );
    expect(cloudflare.calls).toEqual([]);
  });
});

test.each(["staging", "production"])(
  "the committed settings plan for %s",
  async (stage) => {
    const { summary } = await run(plan(committed, { stage }));
    expect(summary.create).toBeGreaterThan(0);
  },
);
