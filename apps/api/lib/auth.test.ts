import { inspect } from "node:util";

import { member, organization, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { DrizzleQueryError, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createApp } from "./app";
import { createAuth, findInitialOrganization, type AuthEnv } from "./auth";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
afterEach(() => vi.restoreAllMocks());
beforeEach(reset);

async function insertUser(email: string) {
  const [row] = await db
    .insert(user)
    .values({ name: "Test User", email, emailVerified: true })
    .returning();

  return row.id;
}

async function insertOrganization(slug: string) {
  const [row] = await db
    .insert(organization)
    .values({ name: slug, slug })
    .returning();

  return row.id;
}

describe("findInitialOrganization", () => {
  it("returns the organization the user belongs to", async () => {
    const userId = await insertUser("owner@example.com");
    const orgId = await insertOrganization("acme");

    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });

    await expect(findInitialOrganization(db, userId)).resolves.toBe(orgId);
  });

  // The lookup has to filter by user. Without that predicate the first session
  // of any new user would activate a stranger's organization.
  it("ignores another user's membership", async () => {
    const userId = await insertUser("newcomer@example.com");
    const otherUserId = await insertUser("stranger@example.com");
    const orgId = await insertOrganization("acme");

    await db
      .insert(member)
      .values({ userId: otherUserId, organizationId: orgId, role: "owner" });

    await expect(findInitialOrganization(db, userId)).resolves.toBeNull();
  });

  it("returns null for a user with no membership", async () => {
    const userId = await insertUser("solo@example.com");

    // Signing up does not create an organization, so this is the common case
    // on a first session, not an error.
    await expect(findInitialOrganization(db, userId)).resolves.toBeNull();
  });

  it("picks the oldest membership", async () => {
    const userId = await insertUser("member@example.com");
    const newerOrgId = await insertOrganization("newer");
    const olderOrgId = await insertOrganization("older");

    // Newer inserted first, so insertion order alone would return the wrong one.
    await db.insert(member).values([
      {
        userId,
        organizationId: newerOrgId,
        role: "member",
        createdAt: new Date("2025-06-01T00:00:00.000Z"),
      },
      {
        userId,
        organizationId: olderOrgId,
        role: "member",
        createdAt: new Date("2025-01-01T00:00:00.000Z"),
      },
    ]);

    await expect(findInitialOrganization(db, userId)).resolves.toBe(olderOrgId);
  });

  // Two memberships written in one transaction can share a createdAt. Without
  // the second sort key the active organization flips between sign-ins.
  it("breaks a createdAt tie by id", async () => {
    const userId = await insertUser("tied@example.com");
    const firstOrgId = await insertOrganization("first");
    const secondOrgId = await insertOrganization("second");
    const createdAt = new Date("2025-01-01T00:00:00.000Z");

    // Higher id inserted first: with no tie-break, heap order returns it.
    await db.insert(member).values([
      {
        id: "mem_zzzzzzzzzzzzzzzz",
        userId,
        organizationId: firstOrgId,
        role: "member",
        createdAt,
      },
      {
        id: "mem_aaaaaaaaaaaaaaaa",
        userId,
        organizationId: secondOrgId,
        role: "member",
        createdAt,
      },
    ]);

    await expect(findInitialOrganization(db, userId)).resolves.toBe(
      secondOrgId,
    );
  });
});

describe("createAuth", () => {
  const env: AuthEnv = {
    ENVIRONMENT: "development",
    APP_NAME: "Example",
    APP_ORIGIN: "https://example.com",
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
    RESEND_API_KEY: "re_test",
    RESEND_EMAIL_FROM: "noreply@example.com",
  };

  it.each([
    ["http://localhost:5173", "better-auth-5173.session_token"],
    ["https://example.com", "__Secure-better-auth.session_token"],
  ])("names the session cookie for %s", async (APP_ORIGIN, name) => {
    const auth = createAuth(db, { ...env, APP_ORIGIN });
    const { authCookies } = await auth.$context;

    expect(authCookies.sessionToken.name).toBe(name);
  });

  // Drizzle puts query parameters in its error message. Better Auth logs that
  // error itself in the first case and lets the app's error handler in the
  // second.
  it.each([
    ["session", "/get-session", undefined],
    ["user", "/sign-in/email", { password: "wrong-password" }],
  ])("logs a failed %s query without parameters", async (table, path, body) => {
    const app = createApp(() => ({ db, auth: createAuth(db, env) }));
    const request = (path: string, body?: object, cookie = "") =>
      app.request(`${env.APP_ORIGIN}/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          cookie,
        },
        body: JSON.stringify(body),
      });
    const lines: string[] = [];
    for (const method of ["debug", "log", "info", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => {
        lines.push(inspect(args, { depth: 9 }));
      });
    }

    const signIn = await request("/sign-in/anonymous", {});
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.getSetCookie()[0].split(";")[0];
    const { token } = (await signIn.json()) as { token: string };
    const email = "private@example.com";

    await db.execute(sql.raw(`alter table "${table}" rename to broken`));
    let response: Response;
    try {
      response = await request(path, body && { ...body, email }, cookie);
    } finally {
      await db.execute(sql.raw(`alter table broken rename to "${table}"`));
    }

    const logs = lines.join("\n");
    expect(response.status).toBe(500);
    expect(logs).toContain("Failed query: select");
    expect(logs).toContain(`relation "${table}" does not exist`);
    expect(logs).toContain("42P01");
    expect(logs).not.toContain(token);
    expect(logs).not.toContain(email);
  });

  // The Stripe plugin does this when a webhook fails.
  it("leaves out SQL parameters from errors logged as text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { logger } = await createAuth(db, env).$context;
    const error = new DrizzleQueryError("select $1", ["SECRET"]);

    logger.error(`Stripe webhook failed. Error: ${error.message}`);

    expect(log).toHaveBeenCalledExactlyOnceWith(
      "[Better Auth]",
      "Stripe webhook failed. Error: Failed query: select $1\n[SQL parameters redacted]",
    );
  });

  // Better Auth joins both through Drizzle relations, looked up by name, so a
  // missing or renamed one fails here.
  it("loads an organization with its members and invitations", async () => {
    const auth = createAuth(db, env);
    let cookie = "";
    const request = async (path: string, body?: object) => {
      const response = await auth.handler(
        new Request(`${env.APP_ORIGIN}/api/auth${path}`, {
          method: body ? "POST" : "GET",
          headers: {
            "content-type": "application/json",
            origin: env.APP_ORIGIN,
            cookie,
          },
          body: JSON.stringify(body),
        }),
      );
      expect(response.status).toBe(200);
      cookie ||= response.headers.getSetCookie()[0].split(";")[0];
      return response.json();
    };

    await request("/sign-up/email", {
      email: "owner@example.com",
      password: "test-password",
      name: "Owner",
    });
    await request("/organization/create", { name: "Acme", slug: "acme" });

    await expect(
      request("/organization/get-full-organization"),
    ).resolves.toMatchObject({
      slug: "acme",
      members: [{ role: "owner", user: { email: "owner@example.com" } }],
      invitations: [],
    });
  });

  // Rate limit counters outlive a test, so every run needs new addresses.
  let lastHost = 0;
  const newClientIp = () => `192.0.2.${++lastHost}`;

  it.each(["staging", "production"] as const)(
    "limits sign-in attempts per client address in %s",
    async (ENVIRONMENT) => {
      const signInStatus = async (ip: string, forwardedFor: string) => {
        // One instance per request, as in worker.ts.
        const auth = createAuth(db, { ...env, ENVIRONMENT });
        const response = await auth.handler(
          new Request(`${env.APP_ORIGIN}/api/auth/sign-in/email`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "cf-connecting-ip": ip,
              "x-forwarded-for": forwardedFor,
            },
            body: JSON.stringify({
              email: "nobody@example.com",
              password: "wrong-password",
            }),
          }),
        );
        return response.status;
      };

      // A new X-Forwarded-For each time must not reset the limit.
      const clientIp = newClientIp();
      expect(await signInStatus(clientIp, "203.0.113.1")).toBe(401);
      expect(await signInStatus(clientIp, "203.0.113.2")).toBe(401);
      expect(await signInStatus(clientIp, "203.0.113.3")).toBe(401);
      expect(await signInStatus(clientIp, "203.0.113.4")).toBe(429);

      // Another client is unaffected, even with the same X-Forwarded-For.
      expect(await signInStatus(newClientIp(), "203.0.113.4")).toBe(401);
    },
  );
});
