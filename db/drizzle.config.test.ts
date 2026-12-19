import { afterEach, beforeEach, expect, it, vi } from "vitest";

const configured = "postgres://u:p@dev.example.com/app";

// Stands in for the developer's own env files.
vi.mock("dotenv", () => ({
  configDotenv: () => ({ parsed: { DATABASE_URL: configured } }),
}));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_ENV", undefined);
});

afterEach(() => vi.unstubAllEnvs());

it("refuses a hosted URL that only the shell defines", async () => {
  vi.stubEnv("DATABASE_URL", "postgres://u:p@prod.example.com/app");
  await expect(import("./drizzle.config")).rejects.toThrow("Refusing");
});

it.each([
  ["the hosted URL from the env files", configured],
  ["a local URL from the shell", "postgres://u:p@localhost:5433/app"],
])("accepts %s", async (_, url) => {
  vi.stubEnv("DATABASE_URL", url);
  const { default: config } = await import("./drizzle.config");
  expect(config).toMatchObject({ dbCredentials: { url } });
});
