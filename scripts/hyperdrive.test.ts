import { expect, test } from "vitest";

import type { Configs } from "./deploy-target";
import { parseOwnerUrl, setUpHyperdrive } from "./hyperdrive";

const ID = "0123456789abcdef0123456789abcdef";
const OTHER_ID = "f".repeat(32);
const OWNER_URL =
  "postgresql://owner:own%2Fer@EP-acme.aws.neon.tech/acme?sslmode=require&options=project%3Dacme";
const configuration = {
  id: ID,
  name: "acme-staging",
  origin: {
    scheme: "postgres",
    host: "ep-acme.aws.neon.tech",
    port: 5432,
    database: "acme",
    user: "app_staging",
  },
  caching: { disabled: true },
};

type Body = { origin: { password: string } };

/** Runs the script against a fake Wrangler, psql and Cloudflare. */
async function start({
  id = "your-staging-hyperdrive-id-here",
  worker = "acme-api",
  existing = [] as object[],
  role = false,
  accountId = "account",
  auth = { type: "oauth", token: "token" } as object,
  accounts = [{ id: "account", name: "Acme" }],
  failWrite = false,
  failSql = 0,
  options = {},
} = {}) {
  const writes: { method: string; url: string; body: Body }[] = [];
  const sql: string[] = [];
  const commands: string[][] = [];
  const output: string[] = [];
  let error = "";

  await setUpHyperdrive(
    "staging",
    { apply: false, resetPassword: false, ...options },
    {
      configs: {
        api: {
          name: worker,
          env: { staging: { hyperdrive: [{ binding: "HYPERDRIVE", id }] } },
        },
        site: {},
      } satisfies Configs,
      ownerUrl: OWNER_URL,
      accountId,
      log: (message) => output.push(message),
      run: (command, { input } = {}) => {
        commands.push(command);
        const ok = (stdout: string) => ({ status: 0, stdout, stderr: "" });
        if (command.includes("whoami")) return ok(JSON.stringify({ accounts }));
        if (command.includes("auth")) return ok(JSON.stringify(auth));
        if (input?.startsWith("SELECT")) return ok(role ? "1\n" : "0\n");
        sql.push(input ?? "");
        return failSql
          ? { status: failSql, stdout: "", stderr: `ERROR near ${input}` }
          : ok("");
      },
      fetch: async (url, { method = "GET", body }) => {
        if (method === "GET") {
          // One entry per page, to prove that all pages are read.
          const page = Number(new URL(url).searchParams.get("page"));
          return Response.json({
            success: true,
            result: existing.slice(page - 1, page),
            result_info: { page, per_page: 1, total_count: existing.length },
          });
        }
        writes.push({ method, url, body: JSON.parse(String(body)) });
        // Hyperdrive may connect at once, so Postgres has to know the password.
        expect(sql).toHaveLength(1);
        return failWrite
          ? Response.json(
              {
                success: false,
                errors: [{ code: 10000, message: `no ${body}` }],
              },
              { status: 403 },
            )
          : Response.json({ success: true, result: { id: ID } });
      },
    },
  ).catch((reason: Error) => {
    error = reason.message;
  });

  return {
    error,
    commands,
    sql,
    output: output.join("\n"),
    writes,
  };
}

const apply = { apply: true };
const reset = { apply: true, resetPassword: true };

test("only reads without --apply", async () => {
  const { output, sql, writes } = await start();
  expect(output).toContain(
    "Would create app_staging, then create acme-staging",
  );
  expect(sql).toEqual([]);
  expect(writes).toEqual([]);
});

test("creates the role, then the configuration with the same password", async () => {
  const { output, sql, writes, commands } = await start({ options: apply });
  const { password } = writes[0].body.origin;

  expect(password).toMatch(/^[0-9a-f]{48}$/);
  expect(sql).toEqual([
    `\\set role app_staging\n\\set password ${password}\n\\i packages/db/scripts/create-app-role.sql\n`,
  ]);
  expect(writes).toEqual([
    {
      method: "POST",
      url: "https://api.cloudflare.com/client/v4/accounts/account/hyperdrive/configs",
      body: {
        name: "acme-staging",
        origin: { ...configuration.origin, password },
        caching: { disabled: true },
        origin_connection_limit: 20,
      },
    },
  ]);
  expect(output).toContain(`put the ID ${ID} into`);
  // Other processes can read arguments, and terminals keep output.
  expect(output + JSON.stringify(commands)).not.toContain(password);
  expect(JSON.stringify(commands)).not.toMatch(/own(%2F|\/)er/);
});

test("rotates only the password, in the configuration the worker uses", async () => {
  const { output, sql, writes } = await start({
    id: ID,
    role: true,
    // Its name is not what a new one would get.
    existing: [
      { id: OTHER_ID, name: "acme-staging", origin: {} },
      { ...configuration, name: "old" },
    ],
    options: reset,
  });
  const { password } = writes[0].body.origin;

  expect(sql[0]).toContain(`\\set password ${password}\n`);
  expect(sql[0]).toContain("ALTER ROLE");
  expect(sql[0]).not.toContain("create-app-role.sql");
  expect(writes).toEqual([
    {
      method: "PATCH",
      url: expect.stringMatching(`/configs/${ID}$`),
      body: { origin: { password } },
    },
  ]);
  expect(output).toContain("already in apps/api/wrangler.jsonc");
});

test("changes nothing when both exist, and says the passwords are unproven", async () => {
  const { output, sql, writes } = await start({
    role: true,
    existing: [configuration],
    options: apply,
  });
  expect(output).toContain("does not prove");
  expect(output).toContain(ID);
  expect([...sql, ...writes]).toEqual([]);
});

test("recovers a role left without a configuration only with the flag", async () => {
  const refused = await start({ role: true, options: apply });
  expect(refused.error).toContain("add --reset-password");
  expect([...refused.sql, ...refused.writes]).toEqual([]);

  const { sql, writes } = await start({ role: true, options: reset });
  expect(sql[0]).toMatch(/create-app-role\.sql\nALTER ROLE/);
  expect(writes[0].method).toBe("POST");
});

test.each([
  ["an ID from another account", { id: ID }, "not in this Cloudflare account"],
  ["the starter kit's name", { worker: "example-api" }, "<your-prefix>-api"],
  [
    "two configurations with the name",
    { existing: [configuration, { ...configuration, id: OTHER_ID }] },
    "2 Hyperdrive configurations",
  ],
  [
    "another database",
    {
      existing: [
        {
          ...configuration,
          origin: { ...configuration.origin, host: "other.neon.tech" },
        },
      ],
    },
    "host is other.neon.tech, expected ep-acme.aws.neon.tech",
  ],
  [
    "query caching",
    { existing: [{ ...configuration, caching: { disabled: false } }] },
    "--caching-disabled",
  ],
  [
    "a configuration that uses the role under another name",
    { existing: [{ ...configuration, name: "old-staging" }] },
    "old-staging",
  ],
  [
    "a configuration that uses the role in another database",
    {
      existing: [
        {
          ...configuration,
          name: "blog-staging",
          origin: { ...configuration.origin, database: "blog" },
        },
      ],
    },
    "blog-staging",
  ],
  [
    "production's database",
    {
      existing: [
        {
          ...configuration,
          name: "acme-production",
          origin: { ...configuration.origin, user: "app_production" },
        },
      ],
    },
    "acme-production",
  ],
  [
    "several accounts",
    {
      accountId: "",
      accounts: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
    },
    "Export CLOUDFLARE_ACCOUNT_ID",
  ],
  ["a global API key", { auth: { type: "api_key" } }, "global API key"],
])("stops before any change on %s", async (_, state, message) => {
  const { error, sql, writes } = await start({ ...state, options: reset });
  expect(error).toContain(message);
  expect([...sql, ...writes]).toEqual([]);
});

test("a failure says what changed, without the password", async () => {
  const sqlFailure = await start({ options: apply, failSql: 3 });
  expect(sqlFailure.error).toContain("nothing was changed");
  expect(sqlFailure.error).toContain("password ***");
  expect(sqlFailure.writes).toEqual([]);

  const lostConnection = await start({ options: apply, failSql: 2 });
  expect(lostConnection.error).toContain("may have changed");
  expect(lostConnection.writes).toEqual([]);

  const { error, writes } = await start({
    role: true,
    existing: [configuration],
    options: reset,
    failWrite: true,
  });
  expect(error).toContain("--apply --reset-password");
  expect(error).toContain("connections can fail");
  expect(error).toContain('403: no {"origin":{"password":"***"}}');
  expect(error).not.toContain(writes[0].body.origin.password);
});

test("reads the owner's connection string", () => {
  expect(parseOwnerUrl(OWNER_URL)).toEqual({
    PGHOST: "ep-acme.aws.neon.tech",
    PGPORT: "5432",
    PGUSER: "owner",
    PGPASSWORD: "own/er",
    PGDATABASE: "acme",
    PGSSLMODE: "require",
    PGCHANNELBINDING: "require",
    PGOPTIONS: "project=acme",
  });
});

test.each([
  ["not a url", "not a PostgreSQL"],
  ["postgres://u:secret@localhost/acme", "local"],
  ["postgres://u:secret@EP-ACME-POOLER.aws.neon.tech/acme", "-pooler"],
  ["postgres://u:secret@ep-acme.aws.neon.tech/acme?foo=1", '"foo"'],
  ["postgres://u:secret@ep-acme.aws.neon.tech", "a database"],
])("refuses %s without repeating it", (url, message) => {
  expect(() => parseOwnerUrl(url)).toThrow(message);
  expect(() => parseOwnerUrl(url)).not.toThrow("secret");
});
