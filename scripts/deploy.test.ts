import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

// The script acts on the checkout it lives in, so each test runs a copy, with a
// `bun` on the PATH that logs each command instead of calling Cloudflare.
let dir: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "deploy-")));
  const write = (path: string, content: unknown) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(
      join(dir, path),
      typeof content === "string" ? content : JSON.stringify(content),
    );
  };
  for (const file of ["deploy.ts", "deploy-target.ts"]) {
    cpSync(join(import.meta.dirname, file), join(dir, "scripts", file));
  }
  symlinkSync(
    join(import.meta.dirname, "node_modules"),
    join(dir, "scripts/node_modules"),
  );
  write("apps/api/wrangler.jsonc", {
    env: {
      staging: {
        vars: {
          ENVIRONMENT: "staging",
          APP_NAME: "Acme",
          APP_ORIGIN: "https://staging.acme.dev",
          RESEND_EMAIL_FROM: "noreply@acme.dev",
        },
        hyperdrive: [{ binding: "HYPERDRIVE", id: "a".repeat(32) }],
        secrets: { required: ["BETTER_AUTH_SECRET", "RESEND_API_KEY"] },
      },
    },
  });
  write("apps/site/wrangler.jsonc", {
    env: {
      staging: {
        routes: [{ pattern: "staging.acme.dev", custom_domain: true }],
      },
    },
  });
  write("apps/app/dist/index.html", "app");
  write("apps/site/dist/index.html", "site");
  write(
    "bin/bun",
    `#!/bin/sh
echo "$*" >> "${dir}/log"
case "$*" in *whoami*) echo '{"accounts":[{"id":"a1","name":"Acme"}]}'; exit "$LOGIN_EXIT";; *"secret list"*) echo "$SECRETS"; echo "$SECRETS_ERROR" >&2; [ -z "$SECRETS_ERROR" ]; exit;; esac
`,
  );
  chmodSync(join(dir, "bin/bun"), 0o755);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function preflight(secrets: string[], secretsError = "", loginExit = 0) {
  const { PATH } = process.env;
  // Found before the fake one goes on the PATH.
  const bun = spawnSync("bun", ["-e", "console.log(process.execPath)"], {
    encoding: "utf8",
  }).stdout.trim();
  const result = spawnSync(
    bun,
    ["--no-env-file", "scripts/deploy.ts", "staging", "--preflight"],
    {
      cwd: dir,
      env: {
        PATH: join(dir, "bin") + delimiter + PATH,
        SECRETS: JSON.stringify(secrets.map((name) => ({ name }))),
        SECRETS_ERROR: secretsError,
        LOGIN_EXIT: String(loginExit),
      },
      encoding: "utf8",
    },
  );
  const log = join(dir, "log");
  return {
    ...result,
    commands: existsSync(log) ? readFileSync(log, "utf8").split("\n") : [],
  };
}

test("the preflight checks everything and deploys nothing", () => {
  const { status, stdout, commands } = preflight([
    "BETTER_AUTH_SECRET",
    "RESEND_API_KEY",
  ]);
  expect(status).toBe(0);
  expect(stdout).toContain(
    "bun db:migrate:staging && bun deploy:staging --skip-build",
  );
  expect(commands).toEqual([
    "wrangler whoami --json --config apps/api/wrangler.jsonc --env=staging",
    "wrangler secret list --config apps/api/wrangler.jsonc --env=staging",
    "run build",
    "wrangler deploy --config apps/api/wrangler.jsonc --env staging --dry-run",
    "wrangler deploy --config apps/app/wrangler.jsonc --env staging --dry-run",
    "wrangler deploy --config apps/site/wrangler.jsonc --env staging --dry-run",
    "",
  ]);
});

test("the preflight names the missing secrets", () => {
  const { status, stderr, commands } = preflight(["RESEND_API_KEY"]);
  expect(status).toBe(1);
  expect(commands).not.toContain("run build");
  expect(stderr).toContain(
    "secret put BETTER_AUTH_SECRET --config apps/api/wrangler.jsonc --env=staging",
  );
  expect(stderr).not.toContain("put RESEND_API_KEY");
});

test("the preflight says how to create a worker that does not exist yet", () => {
  const { status, stderr } = preflight(
    [],
    // Wrangler's message.
    'Worker "acme-api-staging" (env: staging) not found.',
  );
  expect(status).toBe(1);
  expect(stderr).toContain("the first command creates it");
  expect(stderr).toContain("put BETTER_AUTH_SECRET");
  expect(stderr).toContain("put RESEND_API_KEY");
});

// Following such advice would replace the secrets of a live worker.
test("the preflight never suggests setting secrets it could not list", () => {
  const { status, stderr } = preflight(
    [],
    "Authentication error [code: 10000]",
  );
  expect(status).toBe(1);
  expect(stderr).toContain("Authentication error");
  expect(stderr).not.toContain("secret put");
});

test("the preflight stops at once without a login", () => {
  const { status, stderr, commands } = preflight([], "", 1);
  expect(status).toBe(1);
  expect(stderr).toContain("bun wrangler login");
  expect(commands).toHaveLength(2); // `whoami` and the log's last newline
});
