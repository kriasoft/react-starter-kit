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
import { z } from "zod";

import { createApp } from "./app";
import { createAuth, findInitialOrganization, type AuthEnv } from "./auth";
import { getSignInBody } from "./testing";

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

  // Drizzle puts query parameters in its error message. Better Auth logs failed
  // session lookups itself; failed user lookups reach the app's error handler.
  it.each([
    ["session", "/get-session", undefined],
    ["user", "/email-otp/send-verification-otp", { type: "sign-in" }],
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
  it("keeps the account name, not the passkey label, as the WebAuthn user name", async () => {
    const auth = createAuth(db, env);
    const signUp = await auth.handler(
      new Request(`${env.APP_ORIGIN}/api/auth/sign-in/email-otp`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: env.APP_ORIGIN },
        body: JSON.stringify(
          await getSignInBody(auth, "owner@example.com", "Owner"),
        ),
      }),
    );
    const cookie = signUp.headers.getSetCookie()[0].split(";")[0];

    const response = await auth.handler(
      new Request(
        `${env.APP_ORIGIN}/api/auth/passkey/generate-register-options?context=Work+key`,
        { headers: { origin: env.APP_ORIGIN, cookie } },
      ),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      user: { name: "owner@example.com" },
    });
  });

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

    await request(
      "/sign-in/email-otp",
      await getSignInBody(auth, "owner@example.com", "Owner"),
    );
    await request("/organization/create", { name: "Acme", slug: "acme" });

    await expect(
      request("/organization/get-full-organization"),
    ).resolves.toMatchObject({
      slug: "acme",
      members: [{ role: "owner", user: { email: "owner@example.com" } }],
      invitations: [],
    });
  });

  // Read from Better Auth, so that a password endpoint that an update adds fails
  // here until `disabledPaths` has it (ADR-0023). Finds those with "password" in
  // the path or in the name of a body field.
  it("refuses every password endpoint", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const auth = createAuth(db, env);
    const endpoints = Object.values(
      auth.api as unknown as Record<
        string,
        {
          path?: string;
          options?: { method: string | string[]; body?: z.ZodType };
        }
      >,
    );
    const paths = endpoints.flatMap(({ path, options }) => {
      if (!path || ![options?.method].flat().includes("POST")) return [];
      const body = options?.body
        ? JSON.stringify(
            z.toJSONSchema(options.body, { unrepresentable: "any" }),
          )
        : "";
      return /password/i.test(path) || /password":/i.test(body) ? [path] : [];
    });

    const statuses: Record<string, number> = {};
    for (const path of paths) {
      const response = await auth.handler(
        new Request(`${env.APP_ORIGIN}/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "a@example.com",
            password: "test-password",
            name: "A",
          }),
        }),
      );
      statuses[path] = response.status;
    }

    expect(statuses).toEqual({
      "/sign-up/email": 400,
      "/sign-in/email": 400,
      "/request-password-reset": 400,
      "/change-password": 404,
      // Off, but looks for a session first
      "/delete-user": 401,
      "/reset-password": 404,
      "/verify-password": 404,
      "/email-otp/request-password-reset": 404,
      "/email-otp/reset-password": 404,
      "/forget-password/email-otp": 404,
    });
    expect(await db.query.user.findMany()).toEqual([]);
  });

  // Tabs share the cookie, so one can go on acting for the previous user
  describe("a request made for another user than the signed-in one", () => {
    async function setup() {
      const auth = createAuth(db, env);
      const app = createApp(() => ({ db, auth }));
      const request = (path: string, headers: object, body?: object) =>
        app.request(
          `${env.APP_ORIGIN}/api${path}`,
          {
            method: body ? "POST" : "GET",
            headers: {
              "content-type": "application/json",
              origin: env.APP_ORIGIN,
              ...headers,
            },
            body: JSON.stringify(body),
          },
          env,
        );
      const response = await request(
        "/auth/sign-in/email-otp",
        {},
        await getSignInBody(auth, "a@example.com", "A"),
      );
      const cookie = response.headers.getSetCookie()[0].split(";")[0];
      const { user } = (await response.json()) as { user: { id: string } };
      return { request, cookie, userId: user.id };
    }

    const invitations = "/trpc/invitation.listReceived?batch=1";

    it("is refused before it reads or writes", async () => {
      const { request, cookie } = await setup();
      const headers = { cookie, "X-User-Id": "usr_other" };

      const create = { name: "Acme", slug: "acme" };
      const created = await request(
        "/auth/organization/create",
        headers,
        create,
      );
      expect(created.status).toBe(409);
      await expect(db.select().from(organization)).resolves.toEqual([]);

      expect((await request("/auth/organization/list", headers)).status).toBe(
        409,
      );
      const response = await request(invitations, headers);
      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject([
        { error: { data: { code: "CONFLICT" } } },
      ]);
    });

    it("is refused when the client does not know its user", async () => {
      const { request, cookie } = await setup();
      const headers = { cookie, "X-User-Id": "" };
      expect((await request("/auth/organization/list", headers)).status).toBe(
        409,
      );
    });

    it.each([
      ["names the signed-in user", true],
      ["names nobody", false],
    ])("is answered when it %s", async (_, named) => {
      const { request, cookie, userId } = await setup();
      const headers = { cookie, ...(named && { "X-User-Id": userId }) };
      for (const path of ["/auth/organization/list", invitations]) {
        expect((await request(path, headers)).status).toBe(200);
      }
    });

    it("is a 401 without a session", async () => {
      const { request } = await setup();
      const headers = { "X-User-Id": "usr_other" };
      for (const path of ["/auth/organization/list", invitations]) {
        expect((await request(path, headers)).status).toBe(401);
      }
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
          new Request(`${env.APP_ORIGIN}/api/auth/sign-in/email-otp`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "cf-connecting-ip": ip,
              "x-forwarded-for": forwardedFor,
            },
            body: JSON.stringify({
              email: "nobody@example.com",
              otp: "000000",
            }),
          }),
        );
        return response.status;
      };

      // A new X-Forwarded-For each time must not reset the limit.
      const clientIp = newClientIp();
      expect(await signInStatus(clientIp, "203.0.113.1")).toBe(400);
      expect(await signInStatus(clientIp, "203.0.113.2")).toBe(400);
      expect(await signInStatus(clientIp, "203.0.113.3")).toBe(400);
      expect(await signInStatus(clientIp, "203.0.113.4")).toBe(429);

      // Another client is unaffected, even with the same X-Forwarded-For.
      expect(await signInStatus(newClientIp(), "203.0.113.4")).toBe(400);
    },
  );
});
