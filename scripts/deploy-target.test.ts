import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  applyOverrides,
  checkTarget,
  type Configs,
  type Environment,
  reportProblems,
} from "./deploy-target";

const HYPERDRIVE_ID = "0123456789abcdef0123456789ABCDEF";
const VALID_OVERRIDES = {
  DEPLOY_APP_ORIGIN: "https://app.acme.dev",
  DEPLOY_HYPERDRIVE_ID: HYPERDRIVE_ID,
  DEPLOY_EMAIL_FROM: "Acme <noreply@acme.dev>",
};

// A fresh copy per call, because tests edit it. `unknown` where one puts a value
// of the wrong type.
function apiBlock(ENVIRONMENT: string, host: string, id: string) {
  const binding: Record<string, unknown> = { binding: "HYPERDRIVE", id };
  const vars: Record<string, unknown> = {
    ENVIRONMENT,
    APP_NAME: "Acme",
    APP_ORIGIN: `https://${host}`,
    EMAIL_FROM: "onboarding@resend.dev",
  };
  const secrets = { required: [`${ENVIRONMENT}_SECRET`] };
  return { vars, hyperdrive: [binding] as unknown, secrets };
}

const customDomain = (pattern: string) => ({ pattern, custom_domain: true });

/** The configs as shipped, except the app's name, with only what matters here. */
function shippedConfigs() {
  const routes = (host: string): unknown[] => [customDomain(host)];
  return {
    api: {
      ...apiBlock("production", "example.com", "your-hyperdrive-id-here"),
      env: {
        staging: apiBlock(
          "staging",
          "staging.example.com",
          "your-staging-hyperdrive-id-here",
        ),
      },
    },
    site: {
      routes: routes("example.com"),
      env: { staging: { routes: routes("staging.example.com") } },
    },
  };
}

/** The staging blocks, with every value valid, to break one at a time. */
function validStaging() {
  const configs = shippedConfigs();
  const api = configs.api.env.staging;
  const site = configs.site.env.staging;
  const binding = { binding: "HYPERDRIVE", id: HYPERDRIVE_ID };
  const domain = customDomain("app.acme.dev");
  api.vars.APP_ORIGIN = "https://app.acme.dev";
  api.vars.EMAIL_FROM = "noreply@acme.dev";
  api.hyperdrive = [binding];
  site.routes = [domain];
  return { configs, api, site, binding, domain };
}

const errorsOf = (configs: Configs, environment: Environment = "staging") =>
  checkTarget(environment, configs).errors;

describe("checkTarget", () => {
  test.each(["staging", "production"] as const)(
    "rejects the %s placeholders",
    (environment) => {
      expect(errorsOf(shippedConfigs(), environment)).toEqual([
        expect.stringContaining("vars.APP_ORIGIN in apps/api/wrangler.jsonc"),
        expect.stringContaining(
          "hyperdrive binding HYPERDRIVE (id) in apps/api/wrangler.jsonc",
        ),
        expect.stringContaining("routes in apps/site/wrangler.jsonc"),
      ]);
    },
  );

  test.each([
    ["staging", "production"],
    ["production", "staging"],
  ] as const)(
    "accepts a valid %s while %s has placeholders",
    (valid, other) => {
      const { configs } = applyOverrides(
        valid,
        shippedConfigs(),
        VALID_OVERRIDES,
      );
      expect(checkTarget(valid, configs)).toEqual({
        origin: "https://app.acme.dev",
        errors: [],
        warnings: [],
      });
      expect(errorsOf(configs, other)).toHaveLength(3);
    },
  );

  test.each([
    "https://app.acme.dev/",
    "https://app.acme.dev/app",
    "https://app.acme.dev:8443",
    "http://app.acme.dev",
    "https://example.com.",
    "https://APP.ACME.DEV",
    "https://*.acme.dev",
    "https://acme..dev",
    "https://-app.acme.dev",
    "https://localhost",
    "https://127.0.0.1",
    "https://[::1]",
    "app.acme.dev",
    "",
  ])("rejects the origin %j", (origin) => {
    const { configs, api } = validStaging();
    api.vars.APP_ORIGIN = origin;
    expect(errorsOf(configs)).toContainEqual(
      expect.stringContaining("vars.APP_ORIGIN"),
    );
  });

  test.each([
    ["example.com.", "placeholder"],
    ["STAGING.EXAMPLE.COM", "placeholder"],
    ["*.acme.dev", "not a valid hostname"],
    [`${"a".repeat(64)}.acme.dev`, "not a valid hostname"],
  ])("rejects the custom domain %s", (pattern, reason) => {
    const { configs, site } = validStaging();
    site.routes.push({ pattern, custom_domain: true });
    const errors = errorsOf(configs);
    expect(errors).toEqual([expect.stringContaining(pattern)]);
    expect(errors[0]).toContain(reason);
  });

  test("does not mistake a similar name or domain for a placeholder", () => {
    const { configs, api, domain } = validStaging();
    api.vars.APP_NAME = "Example Labs";
    api.vars.APP_ORIGIN = "https://my-example.com";
    domain.pattern = "my-example.com";
    expect(checkTarget("staging", configs)).toMatchObject({
      errors: [],
      warnings: [],
    });
  });

  test("requires a custom domain that matches the origin", () => {
    const { configs, site, domain } = validStaging();
    domain.pattern = "other.acme.dev";
    expect(errorsOf(configs)).toEqual([
      expect.stringContaining('no enabled custom domain for "app.acme.dev"'),
    ]);

    // An ordinary route does not count.
    site.routes = ["app.acme.dev/*", { pattern: "app.acme.dev" }];
    expect(errorsOf(configs)).toEqual([
      expect.stringContaining("has no enabled custom domain."),
    ]);
  });

  // Wrangler would deploy these to production's domains, or hide one from the
  // comparison between environments.
  const live = customDomain("app.acme.dev");
  test.each<[string, Configs["site"], string]>([
    [
      "no routes of its own",
      { routes: [live], env: { staging: {} } },
      "routes",
    ],
    [
      "only a disabled custom domain",
      { env: { staging: { routes: [{ ...live, enabled: false }] } } },
      "has no enabled custom domain.",
    ],
    [
      "a singular route",
      { env: { staging: { route: live } } },
      'has a "route"',
    ],
    [
      "a singular route in production",
      { route: live, env: { staging: { routes: [live] } } },
      'has a "route"',
    ],
  ])("rejects staging with %s, even with an override", (_, site, error) => {
    const configs = { ...validStaging().configs, site };
    expect(errorsOf(configs)).toEqual([expect.stringContaining(error)]);

    const result = applyOverrides("staging", configs, VALID_OVERRIDES);
    expect(
      checkTarget("staging", result.configs, result.applied).errors,
    ).toEqual([expect.stringContaining(error)]);
    expect(result.configs.site.routes).toEqual(configs.site.routes);
  });

  // As when a variable is set on the repository instead of the environment.
  test("rejects an override that takes production's domain or database", () => {
    const { configs: before } = validStaging();
    before.site.routes = [{ ...customDomain("LIVE.acme.dev"), enabled: false }];
    before.api.hyperdrive = [
      { binding: "OTHER", id: HYPERDRIVE_ID.toLowerCase() },
    ];
    const { configs, applied } = applyOverrides("staging", before, {
      DEPLOY_APP_ORIGIN: "https://live.acme.dev",
      DEPLOY_HYPERDRIVE_ID: HYPERDRIVE_ID,
    });
    expect(checkTarget("staging", configs, applied).errors).toEqual([
      expect.stringMatching(/DEPLOY_HYPERDRIVE_ID is also .* production/),
      expect.stringMatching(/DEPLOY_APP_ORIGIN .* custom domain of production/),
    ]);
  });

  test("accepts several custom domains when one matches the origin", () => {
    const { configs, site } = validStaging();
    site.routes.push({ pattern: "www.acme.dev", custom_domain: true });
    expect(errorsOf(configs)).toEqual([]);
  });

  test("checks a disabled custom domain, but does not override it", () => {
    const { configs: before, site } = validStaging();
    const old = {
      pattern: "old.acme.dev",
      custom_domain: true,
      enabled: false,
    };
    site.routes.push(old);
    const check = () => {
      const { configs, applied } = applyOverrides("staging", before, {
        DEPLOY_APP_ORIGIN: "https://new.acme.dev",
      });
      expect(configs.site.env?.staging.routes).toMatchObject([
        { pattern: "new.acme.dev" },
        old,
      ]);
      return checkTarget("staging", configs, applied).errors;
    };
    expect(check()).toEqual([]);

    old.pattern = "old.example.com";
    expect(check()).toEqual([
      expect.stringContaining('"old.example.com", which is a placeholder'),
    ]);
  });

  test("requires exactly one HYPERDRIVE binding with a real ID", () => {
    const { configs, api, binding } = validStaging();

    api.hyperdrive = [{ ...binding, binding: "OTHER" }];
    expect(errorsOf(configs)).toEqual([expect.stringContaining("has 0")]);

    api.hyperdrive = [binding, binding];
    expect(errorsOf(configs)).toEqual([expect.stringContaining("has 2")]);

    api.hyperdrive = [{ ...binding, id: "your-staging-hyperdrive-id-here" }];
    expect(errorsOf(configs)).toEqual([
      expect.stringContaining("hyperdrive binding HYPERDRIVE (id)"),
    ]);
  });

  test("requires declared secrets, but accepts an empty list", () => {
    const { configs, api } = validStaging();
    api.secrets.required = [];
    expect(errorsOf(configs)).toEqual([]);

    const { secrets: _, ...undeclared } = api;
    const env = { staging: undeclared };
    expect(errorsOf({ ...configs, api: { ...configs.api, env } })).toEqual([
      expect.stringContaining("secrets.required"),
    ]);
  });

  test("rejects a block copied from another environment", () => {
    const { configs, api } = validStaging();
    api.vars.ENVIRONMENT = "development";
    expect(errorsOf(configs)).toEqual([
      expect.stringContaining("vars.ENVIRONMENT"),
    ]);
  });

  test.each(["Example", " example ", "", undefined])(
    "rejects the app name %j in production and warns in staging",
    (name) => {
      const configs = shippedConfigs();
      configs.api.vars.APP_NAME = name;
      configs.api.env.staging.vars.APP_NAME = name;
      const check = (environment: Environment) =>
        checkTarget(
          environment,
          applyOverrides(environment, configs, VALID_OVERRIDES).configs,
        );
      const problem = [expect.stringContaining("vars.APP_NAME")];
      expect(check("production")).toMatchObject({
        errors: problem,
        warnings: [],
      });
      expect(check("staging")).toMatchObject({ errors: [], warnings: problem });
    },
  );

  test.each(["Acme <noreply@acme.dev>", '"Acme, Inc." <noreply@acme.dev>'])(
    "accepts the sender %j",
    (sender) => {
      const { configs, api } = validStaging();
      api.vars.EMAIL_FROM = sender;
      expect(checkTarget("staging", configs)).toMatchObject({
        errors: [],
        warnings: [],
      });
    },
  );

  test.each([
    "Acme noreply@acme.dev",
    "Acme, Inc. <noreply@acme.dev>",
    "Acme\n<noreply@acme.dev>",
    '"Acme <noreply@acme.dev>"',
    "Acme <noreply@foo-.dev>",
    "Acme <noreply@example.com>",
    "Acme <noreply@mail.Example.com>",
    "mail@acme.dev,",
    "mail,other@acme.dev",
    "mail@acme..dev",
    "mail@acme",
    "a@b@acme.dev",
    "a..b@acme.dev",
    "a@foo-.dev",
    "noreply@example.com",
  ])("rejects the sender %j", (sender) => {
    const { configs, api } = validStaging();
    api.vars.EMAIL_FROM = sender;
    expect(errorsOf(configs)).toEqual([
      expect.stringMatching(
        /vars\.EMAIL_FROM.*hello@acme\.dev.*Acme <hello@acme\.dev>/,
      ),
    ]);
  });

  test.each([
    "onboarding@resend.dev",
    "Acme <onboarding@resend.dev>",
    "Acme <Onboarding@Resend.DEV>",
  ])("warns about Resend's test sender: %s", (sender) => {
    const { configs, api } = validStaging();
    api.vars.EMAIL_FROM = sender;
    expect(checkTarget("staging", configs)).toMatchObject({
      errors: [],
      warnings: [expect.stringContaining("vars.EMAIL_FROM")],
    });
  });

  // A one-element array would pass a regex test, which coerces it to a string.
  test("reports values of the wrong type instead of throwing", () => {
    const { configs, api, site, binding } = validStaging();
    delete api.vars.APP_ORIGIN;
    api.vars.EMAIL_FROM = ["noreply@acme.dev"];
    api.hyperdrive = [null, { ...binding, id: [HYPERDRIVE_ID] }];
    site.routes = [null];
    expect(errorsOf(configs)).toEqual([
      expect.stringContaining(
        "vars.APP_ORIGIN in apps/api/wrangler.jsonc is missing",
      ),
      expect.stringContaining("hyperdrive binding HYPERDRIVE (id)"),
      expect.stringContaining("vars.EMAIL_FROM"),
      expect.stringContaining("has no enabled custom domain."),
    ]);

    api.hyperdrive = {};
    expect(errorsOf(configs)).toContainEqual(expect.stringContaining("has 0"));
  });

  test("reports a missing block once, even with valid overrides", () => {
    const { api, site } = validStaging().configs;
    const missing = (file: string) =>
      `staging: ${file} is missing env.staging. Add the staging block.`;

    const noApi = applyOverrides("staging", { api: {}, site }, VALID_OVERRIDES);
    expect(checkTarget("staging", noApi.configs, noApi.applied).errors).toEqual(
      [missing("apps/api/wrangler.jsonc")],
    );

    const noSite = applyOverrides(
      "staging",
      { api, site: {} },
      VALID_OVERRIDES,
    );
    expect(
      checkTarget("staging", noSite.configs, noSite.applied).errors,
    ).toEqual([missing("apps/site/wrangler.jsonc")]);
  });
});

describe("applyOverrides", () => {
  test("changes only the identifying values of one environment", () => {
    const before = shippedConfigs();
    const other = { binding: "OTHER", id: "x" };
    const { api, site } = {
      api: before.api.env.staging,
      site: before.site.env.staging,
    };
    api.hyperdrive = [other, { binding: "HYPERDRIVE", id: "placeholder" }];
    site.routes.push("acme.dev/blog/*");
    const snapshot = structuredClone(before);

    const { configs } = applyOverrides("staging", before, VALID_OVERRIDES);
    expect(configs).toEqual({
      api: {
        ...before.api,
        env: {
          staging: {
            vars: {
              ENVIRONMENT: "staging",
              APP_NAME: "Acme",
              APP_ORIGIN: VALID_OVERRIDES.DEPLOY_APP_ORIGIN,
              EMAIL_FROM: VALID_OVERRIDES.DEPLOY_EMAIL_FROM,
            },
            hyperdrive: [other, { binding: "HYPERDRIVE", id: HYPERDRIVE_ID }],
            secrets: api.secrets,
          },
        },
      },
      site: {
        ...before.site,
        env: {
          staging: {
            routes: [customDomain("app.acme.dev"), "acme.dev/blog/*"],
          },
        },
      },
    });
    expect(before).toEqual(snapshot);
  });

  test("treats an empty variable as unset", () => {
    const before = shippedConfigs();
    const { configs, applied } = applyOverrides("staging", before, {
      DEPLOY_APP_ORIGIN: "",
      DEPLOY_HYPERDRIVE_ID: HYPERDRIVE_ID,
    });
    expect(applied).toEqual(["DEPLOY_HYPERDRIVE_ID"]);
    expect(configs.site).toEqual(before.site);
    expect(configs.api.env?.staging.vars).toEqual(before.api.env.staging.vars);
  });

  test("refuses to choose between several custom domains", () => {
    const { configs: before, site } = validStaging();
    site.routes.push({ pattern: "www.acme.dev", custom_domain: true });
    const { configs, applied } = applyOverrides(
      "staging",
      before,
      VALID_OVERRIDES,
    );
    expect(checkTarget("staging", configs, applied).errors).toEqual([
      expect.stringContaining("DEPLOY_APP_ORIGIN cannot choose"),
    ]);
  });

  // Exactly one error: the committed placeholder route is not the problem.
  test.each([
    ["DEPLOY_APP_ORIGIN", "app.acme.dev"],
    ["DEPLOY_APP_ORIGIN", "https://www.example.com"],
    ["DEPLOY_HYPERDRIVE_ID", "not-an-id"],
    ["DEPLOY_EMAIL_FROM", "Acme <noreply@example.com>"],
  ])("reports an invalid %s once, by name: %s", (name, value) => {
    const { configs, applied } = applyOverrides("staging", shippedConfigs(), {
      ...VALID_OVERRIDES,
      [name]: value,
    });
    expect(checkTarget("staging", configs, applied).errors).toEqual([
      expect.stringContaining(`staging: ${name} `),
    ]);
  });
});

test("escapes annotation data in GitHub Actions", () => {
  vi.stubEnv("GITHUB_ACTIONS", "true");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    reportProblems({
      origin: "",
      errors: [],
      warnings: ["100%0A\r\n::error::x"],
    });
    expect(log.mock.calls).toEqual([["::warning::100%250A%0D%0A::error::x"]]);
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
  }
});

// The script acts on the checkout it lives in, so each test runs a copy. Inside
// `scripts/node_modules` the copy resolves this workspace's Zod, while Git, tsc
// and Vitest ignore it. Each test starts a cold Bun, which can exceed Vitest's
// default 5s on a loaded machine.
describe("command", { timeout: 30_000 }, () => {
  const CONFIGS = ["apps/api/wrangler.jsonc", "apps/site/wrangler.jsonc"];
  let dir: string;
  let output: string;

  // Everything is valid except the Hyperdrive ID.
  beforeEach(() => {
    dir = mkdtempSync(
      join(import.meta.dirname, "node_modules/.deploy-target-"),
    );
    output = join(dir, "output");
    writeFileSync(output, "");
    cpSync(
      join(import.meta.dirname, "deploy-target.ts"),
      join(dir, "scripts/deploy-target.ts"),
    );
    const { configs, binding } = validStaging();
    binding.id = "your-hyperdrive-id-here";
    for (const [path, config] of [
      [CONFIGS[0], configs.api],
      [CONFIGS[1], configs.site],
    ] as const) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(
        join(dir, path),
        `// A comment\n${JSON.stringify(config)}\n`,
      );
    }
  });

  afterEach(() => rmSync(dir, { recursive: true }));

  const contents = () =>
    [...CONFIGS.map((path) => join(dir, path)), output].map((path) =>
      readFileSync(path, "utf8"),
    );

  function run(env: Record<string, string>, ...options: string[]) {
    const { PATH, HOME } = process.env;
    return spawnSync(
      "bun",
      [
        "--no-env-file",
        "--no-install",
        "scripts/deploy-target.ts",
        "staging",
        ...options,
      ],
      {
        cwd: dir,
        env: { PATH, HOME, GITHUB_OUTPUT: output, ...env },
        encoding: "utf8",
      },
    );
  }

  test("only reads by default, and ignores exported overrides", () => {
    const before = contents();
    const { status, stdout, stderr } = run(VALID_OVERRIDES);
    expect(status, stderr).toBe(1);
    expect(stderr).toContain("hyperdrive binding HYPERDRIVE (id)");
    expect(stdout + stderr).not.toContain("DEPLOY_");
    expect(contents()).toEqual(before);
  });

  test("writes nothing when an override is invalid", () => {
    const before = contents();
    const { status, stderr } = run(
      { ...VALID_OVERRIDES, DEPLOY_HYPERDRIVE_ID: "not-an-id" },
      "--apply-overrides",
    );
    expect(status, stderr).toBe(1);
    expect(stderr).toContain("staging: DEPLOY_HYPERDRIVE_ID ");
    expect(contents()).toEqual(before);
  });

  test("writes only the API config for an ID, and one URL", () => {
    const [, siteBefore] = contents();
    const { status, stdout, stderr } = run(
      { DEPLOY_HYPERDRIVE_ID: HYPERDRIVE_ID },
      "--apply-overrides",
    );
    expect(status, stderr).toBe(0);
    expect(stdout).toContain("Applied DEPLOY_HYPERDRIVE_ID\n");
    expect(stdout).toContain(
      "Deployment target: staging → https://app.acme.dev\n",
    );
    expect(stdout).not.toContain(HYPERDRIVE_ID);

    const [api, site, url] = contents();
    expect(JSON.parse(api).env.staging.hyperdrive).toEqual([
      { binding: "HYPERDRIVE", id: HYPERDRIVE_ID },
    ]);
    expect(site).toBe(siteBefore);
    expect(url).toBe(
      'url=https://app.acme.dev\nrequired-secrets=["staging_SECRET"]\n',
    );
  });

  test("writes both configs for an origin", () => {
    const { status, stderr } = run(
      { ...VALID_OVERRIDES, DEPLOY_APP_ORIGIN: "https://new.acme.dev" },
      "--apply-overrides",
    );
    expect(status, stderr).toBe(0);

    const [api, site, url] = contents();
    expect(JSON.parse(api).env.staging.vars.APP_ORIGIN).toBe(
      "https://new.acme.dev",
    );
    expect(JSON.parse(site).env.staging.routes).toEqual([
      customDomain("new.acme.dev"),
    ]);
    expect(url).toBe(
      'url=https://new.acme.dev\nrequired-secrets=["staging_SECRET"]\n',
    );
  });
});
