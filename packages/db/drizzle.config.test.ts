import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { scripts } from "./package.json";

const configured = "postgres://u:p@dev.example.com/app";
const production = "postgres://u:p@prod.example.com/app";

const dir = mkdtempSync(join(tmpdir(), "drizzle-config-"));
writeFileSync(join(dir, ".env"), "DATABASE_URL=postgres://u:p@localhost/app");
writeFileSync(join(dir, ".env.local"), `DATABASE_URL=${configured}`);
writeFileSync(join(dir, ".env.production.local"), `DATABASE_URL=${production}`);

// Reads these files instead of the developer's own, with the real dotenv: the
// refusal relies on `parsed` holding the files' value, not the shell's.
vi.mock("dotenv", async (importOriginal) => {
  const { configDotenv } = await importOriginal<typeof import("dotenv")>();
  return {
    configDotenv: ({ path, ...options }: { path: string | string[] }) =>
      configDotenv({
        ...options,
        path: [path].flat().map((file) => {
          // The swap below would hide a config that looks in the wrong place.
          expect(dirname(file)).toBe(resolve(__dirname, "../.."));
          return join(dir, basename(file));
        }),
      }),
  };
});

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_ENV", "development");
});

afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true }));

it("refuses a hosted URL that only the shell defines", async () => {
  vi.stubEnv("DATABASE_URL", production);
  await expect(import("./drizzle.config")).rejects.toThrow("Refusing");
});

it.each([
  ["no URL in the shell", undefined, configured],
  ["the same hosted URL in the shell", configured, configured],
  [
    "a local URL in the shell",
    "postgres://u:p@localhost:5433/app",
    "postgres://u:p@localhost:5433/app",
  ],
])("accepts %s", async (_, exported, url) => {
  vi.stubEnv("DATABASE_URL", exported);
  const { default: config } = await import("./drizzle.config");
  expect(config).toMatchObject({ dbCredentials: { url } });
});

it("defaults to development, whatever ENVIRONMENT and NODE_ENV say", async () => {
  vi.stubEnv("DATABASE_ENV", undefined);
  vi.stubEnv("DATABASE_URL", undefined);
  vi.stubEnv("ENVIRONMENT", "production");
  vi.stubEnv("NODE_ENV", "production");
  const { default: config } = await import("./drizzle.config");
  expect(config).toMatchObject({ dbCredentials: { url: configured } });
});

// Otherwise a `DATABASE_ENV` left in the shell picks the database. `generate` and
// `check` never connect.
it.each(
  Object.entries(scripts).filter(
    ([name, script]) =>
      /drizzle-kit|scripts\//.test(script) &&
      !["generate", "check"].includes(name),
  ),
)("%s sets its own target", (name, script) => {
  const target = name.split(":")[1] ?? "development";
  const commands = script.split(" && ");
  // A linked worktree's own database must be in place before anything connects.
  if (["migrate", "push", "seed", "studio"].includes(name))
    expect(commands.shift()).toBe(
      "bun --no-env-file ../../scripts/worktree.ts --strict",
    );
  for (const command of commands) {
    expect(command).toMatch(new RegExp(`^DATABASE_ENV=${target} `));
  }
});

it("uses the production file over the shell", async () => {
  vi.stubEnv("DATABASE_ENV", "production");
  vi.stubEnv("DATABASE_URL", configured);
  const { default: config } = await import("./drizzle.config");
  expect(config).toMatchObject({ dbCredentials: { url: production } });
});

it("never falls through to another database", async () => {
  vi.stubEnv("DATABASE_URL", configured);

  for (const value of ["", "prod"]) {
    vi.stubEnv("DATABASE_ENV", value);
    await expect(import("./drizzle.config")).rejects.toThrow("Unknown");
    vi.resetModules();
  }

  vi.stubEnv("DATABASE_ENV", "staging");
  await expect(import("./drizzle.config")).rejects.toThrow("Missing");
  vi.resetModules();

  writeFileSync(join(dir, ".env.staging.local"), "");
  await expect(import("./drizzle.config")).rejects.toThrow("must define");
});
