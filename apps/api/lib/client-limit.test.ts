/** @file What one client can do without an account, see ADR-0029. */

import { rateLimit, verification } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { getIP } from "better-auth/api";
import { like, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { createAuth, type AuthEnv } from "./auth";
import {
  CLIENT_LIMIT,
  CLIENT_LIMIT_WINDOW_SECONDS,
  CLIENT_LIMITED_PATHS,
} from "./rate-limit";
import { getSignInBody } from "./testing";

vi.mock("./email", () => ({
  sendInvitationEmail: vi.fn(),
  sendOTPEmail: vi.fn(),
}));

vi.mock("better-auth/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("better-auth/api")>();
  return { ...actual, getIP: vi.fn(actual.getIP) };
});

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);
afterEach(() => vi.restoreAllMocks());

const env: AuthEnv = {
  ENVIRONMENT: "production",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "noreply@example.com",
};

// Needs no body, and stores one challenge per admitted request
const PASSKEY = "/passkey/generate-authenticate-options";
const ip = "192.0.2.1";

/** One auth instance per request, as in worker.ts. */
function request(
  path: string,
  {
    method = "POST",
    headers = { "cf-connecting-ip": ip },
    body = {},
    overrides = {},
  }: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: object;
    overrides?: Partial<AuthEnv>;
  } = {},
) {
  return createAuth(db, { ...env, ...overrides }).handler(
    new Request(`${env.APP_ORIGIN}/api/auth${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: method === "POST" ? JSON.stringify(body) : undefined,
    }),
  );
}

const startPasskey = (options: Parameters<typeof request>[1] = {}) =>
  request(PASSKEY, { method: "GET", ...options });

/** Leaves the counters as requests to another isolate would have. */
const seed = (count: number, client = ip, secondsAgo = 0) =>
  db.insert(rateLimit).values({
    key: `client:${client}:${PASSKEY}`,
    count,
    windowStart: sql`now() - make_interval(secs => ${secondsAgo})`,
  });

const getCounters = () =>
  db.select().from(rateLimit).where(like(rateLimit.key, "client:%"));

// Counting in memory cannot pass: only Postgres knows the earlier requests.
it("counts the requests that other isolates admitted", async () => {
  await seed(CLIENT_LIMIT - 2);

  const responses = await Promise.all(
    Array.from({ length: 10 }, () => startPasskey()),
  );

  const statuses = responses.map(({ status }) => status);
  expect(statuses.filter((status) => status === 200)).toHaveLength(2);
  expect(statuses.filter((status) => status === 429)).toHaveLength(8);
  expect(await db.select().from(verification)).toHaveLength(2);
});

it("says how long to wait, and admits again after that", async () => {
  await seed(CLIENT_LIMIT, ip, CLIENT_LIMIT_WINDOW_SECONDS - 90);

  const refused = await startPasskey();
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(80);
  expect(Number(refused.headers.get("retry-after"))).toBeLessThanOrEqual(90);
  expect(await refused.json()).toMatchObject({
    code: "TOO_MANY_REQUESTS",
    retryAfterSeconds: Number(refused.headers.get("retry-after")),
    message: "Too many requests. Try again in 2 minutes.",
  });

  await db.update(rateLimit).set({
    windowStart: sql`now() - make_interval(secs => ${CLIENT_LIMIT_WINDOW_SECONDS})`,
  });
  expect((await startPasskey()).status).toBe(200);
});

// Named here, not read from the list, so that removing one fails
it.each([
  ["POST", "/email-otp/check-verification-otp"],
  ["POST", "/email-otp/send-verification-otp"],
  ["POST", "/email-otp/verify-email"],
  ["GET", "/passkey/generate-authenticate-options"],
  ["POST", "/passkey/verify-authentication"],
  ["POST", "/sign-in/email-otp"],
  ["POST", "/sign-in/social"],
] as const)("limits %s %s", async (method, path) => {
  await db.insert(rateLimit).values({
    key: `client:${ip}:${path}`,
    count: CLIENT_LIMIT,
    windowStart: sql`now()`,
  });

  expect((await request(path, { method })).status).toBe(429);
});

// Nothing else limits it, so a plugin that adds a path under /sign-in or /sign-up
// must fail here
it("lists every endpoint that signs in or up", async () => {
  const endpoints = Object.values(
    createAuth(db, env).api as unknown as Record<string, { path?: string }>,
  );
  const paths = endpoints.flatMap(({ path }) =>
    path && /^\/sign-(in|up)\b/.test(path) ? [path] : [],
  );

  expect(paths).toContain("/sign-in/email-otp");
  expect(paths.filter((path) => !CLIENT_LIMITED_PATHS.has(path))).toEqual([]);
});

it("does not count anything else", async () => {
  const auth = createAuth(db, env);
  const signedIn = await request("/sign-in/email-otp", {
    body: await getSignInBody(auth, "a@example.com", "A"),
  });
  const cookie = signedIn.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const before = await getCounters();
  const headers = { cookie, origin: env.APP_ORIGIN, "cf-connecting-ip": ip };

  for (const path of [
    "/get-session",
    "/organization/list",
    "/list-sessions",
    "/callback/google?state=x&code=y",
  ]) {
    const { status } = await request(path, { method: "GET", headers });
    expect([path, status]).not.toEqual([path, 429]);
  }
  await request("/organization/create", {
    headers,
    body: { name: "A", slug: "a-team" },
  });
  const webhook = await request("/stripe/webhook", {
    headers,
    overrides: {
      STRIPE_SECRET_KEY: "sk_test",
      STRIPE_WEBHOOK_SECRET: "whsec_test",
      STRIPE_STARTER_PRICE_ID: "price_starter",
      STRIPE_PRO_MONTHLY_PRICE_ID: "price_pro",
    },
  });
  expect(webhook.status).toBe(400); // No signature
  await request("/sign-in/unknown", { headers });

  expect(before).toHaveLength(1);
  expect(await getCounters()).toEqual(before);
});

it("counts clients by cf-connecting-ip, and IPv6 by /64 network", async () => {
  await seed(CLIENT_LIMIT);
  await seed(CLIENT_LIMIT, "2001:0db8:0000:0001:0000:0000:0000:0000");
  const statusFor = async (headers: Record<string, string>) =>
    (await startPasskey({ headers })).status;

  expect(
    await statusFor({
      "cf-connecting-ip": ip,
      "x-forwarded-for": "203.0.113.1",
    }),
  ).toBe(429);
  expect(await statusFor({ "cf-connecting-ip": "2001:db8:0:1::2" })).toBe(429);

  expect(await statusFor({ "cf-connecting-ip": "192.0.2.2" })).toBe(200);
  expect(await statusFor({ "cf-connecting-ip": "2001:db8:0:2::1" })).toBe(200);
});

// A refused client could otherwise use up the codes of any address
it("leaves the limit per email address alone when refusing", async () => {
  const path = "/email-otp/send-verification-otp";
  await db.insert(rateLimit).values({
    key: `client:${ip}:${path}`,
    count: CLIENT_LIMIT,
    windowStart: sql`now()`,
  });

  const { status } = await request(path, {
    body: { email: "a@example.com", type: "sign-in" },
  });

  expect(status).toBe(429);
  expect(await db.select().from(rateLimit)).toHaveLength(1);
});

it("fails closed when the count cannot be written", async () => {
  vi.spyOn(db, "insert").mockImplementationOnce(() => {
    throw new Error("db down");
  });

  // The app's error handler answers with a 500
  await expect(startPasskey()).rejects.toThrow("db down");
  expect(await db.select().from(verification)).toEqual([]);
});

it("warns when clients without an address share a limit", async () => {
  // In tests, Better Auth falls back to localhost
  vi.mocked(getIP).mockReturnValueOnce(null).mockReturnValueOnce(null);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

  await startPasskey();
  await startPasskey();

  expect(await getCounters()).toMatchObject([
    { key: `client:unknown:${PASSKEY}`, count: 2 },
  ]);
  expect(warn).toHaveBeenCalledOnce();
});

it("does not limit development", async () => {
  await seed(CLIENT_LIMIT);

  const response = await startPasskey({
    overrides: { ENVIRONMENT: "development" },
  });

  expect(response.status).toBe(200);
});
