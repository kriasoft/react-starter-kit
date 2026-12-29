import { describe, expect, it } from "vitest";

import { serverEnvSchema } from "./env";

const valid = {
  ENVIRONMENT: "production",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "x".repeat(32),
  RESEND_API_KEY: "re_test",
  EMAIL_FROM: "noreply@example.com",
  DATABASE_URL: "postgres://user:password@db.example.com:5432/app",
};

function accepts(overrides: Record<string, string | undefined>) {
  return serverEnvSchema.safeParse({ ...valid, ...overrides }).success;
}

describe("serverEnvSchema", () => {
  it("applies the server defaults", () => {
    expect(serverEnvSchema.parse(valid)).toMatchObject({
      PORT: 8080,
      DATABASE_POOL_MAX: 5,
    });
  });

  it("refuses development, which logs OTP codes", () => {
    expect(accepts({ ENVIRONMENT: "development" })).toBe(false);
  });

  // Auth appends `/api/auth`, so a trailing slash yields `//api/auth`.
  it.each([
    "invalid",
    "https://example.com/",
    "https://example.com/app",
    "ftp://x.io",
  ])("refuses APP_ORIGIN %s", (APP_ORIGIN) =>
    expect(accepts({ APP_ORIGIN })).toBe(false),
  );

  it.each([
    "postgresql://db/app",
    "postgres:///app?host=/cloudsql/project:region:instance",
    "postgres://user:pw@localhost/app?host=/cloudsql/project:region:instance",
    "postgres://%2Fvar%2Frun%2Fpostgresql/app",
  ])("accepts DATABASE_URL %s", (DATABASE_URL) => {
    expect(accepts({ DATABASE_URL })).toBe(true);
  });

  it.each([
    "invalid",
    "postgres:app",
    "postgres:app?host=db",
    "postgres://",
    "postgres://db",
    "postgres:///app?host=db&host=",
    "mysql://db/app",
  ])("refuses DATABASE_URL %s", (DATABASE_URL) =>
    expect(accepts({ DATABASE_URL })).toBe(false),
  );

  it.each([
    "Acme <noreply@example.com>",
    "Zoë & Söhne 東京 <noreply@example.com>",
    '"Acme, Inc." <noreply@example.com>',
  ])("accepts EMAIL_FROM %s", (EMAIL_FROM) => {
    expect(accepts({ EMAIL_FROM })).toBe(true);
  });

  it.each([
    "",
    "Acme",
    "Acme <noreply>",
    "Acme noreply@example.com",
    "<noreply@example.com>",
    " <noreply@example.com>",
    '" " <noreply@example.com>',
    "Acme <noreply@example.com",
    "Acme <noreply@example.com> Inc.",
    "Acme <noreply@example.com>\n",
    "Acme\r\nBcc: x <noreply@example.com>",
    "Acme\u2028Inc <noreply@example.com>",
    // Unquoted, a comma separates addresses.
    "Acme, Inc. <noreply@example.com>",
    "a@example.com, Acme <noreply@example.com>",
    // `docker run --env-file` keeps the quotes.
    '"Acme <noreply@example.com>"',
  ])("refuses EMAIL_FROM %j, and shows both formats", (EMAIL_FROM) => {
    const { error } = serverEnvSchema.safeParse({ ...valid, EMAIL_FROM });
    expect(error?.issues).toMatchObject([
      {
        path: ["EMAIL_FROM"],
        message: expect.stringMatching(
          /hello@acme\.dev.*Acme <hello@acme\.dev>/,
        ),
      },
    ]);
  });

  it.each([undefined, ""])("refuses RESEND_API_KEY %j", (RESEND_API_KEY) => {
    expect(accepts({ RESEND_API_KEY })).toBe(false);
  });
});
