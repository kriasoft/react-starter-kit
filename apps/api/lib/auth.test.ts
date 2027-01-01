import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inspect, parseEnv } from "node:util";

import { organization } from "@repo/db";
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
import { createAuth, type AuthEnv } from "./auth";
import { getSignInBody } from "./testing";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
afterEach(() => vi.restoreAllMocks());
beforeEach(reset);

describe("createAuth", () => {
  const env: AuthEnv = {
    ENVIRONMENT: "development",
    APP_NAME: "Example",
    APP_ORIGIN: "https://example.com",
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
    RESEND_API_KEY: "re_test",
    EMAIL_FROM: "noreply@example.com",
  };

  it.each([
    ["http://localhost:5173", "better-auth-5173.session_token"],
    ["https://example.com", "__Secure-better-auth.session_token"],
  ])("names the session cookie for %s", async (APP_ORIGIN, name) => {
    const auth = createAuth(db, { ...env, APP_ORIGIN });
    const { authCookies } = await auth.$context;

    expect(authCookies.sessionToken.name).toBe(name);
  });

  describe("auth hint", () => {
    const week = String(7 * 24 * 60 * 60);
    const auth = createAuth(db, env);
    const app = createApp(() => ({ db, auth }));

    const request = (path: string, cookie = "", body?: object) =>
      app.request(`${env.APP_ORIGIN}/api${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          // Required by `/delete-user`
          "X-Confirmed-Organizations": "",
          cookie,
        },
        body: body && JSON.stringify(body),
      });

    /** Max-Age of the session cookie and the hint, undefined if the response leaves it alone. */
    const maxAges = (response: Response) =>
      ["__Secure-better-auth.session_token", "__Host-auth"].map(
        (name) =>
          response.headers
            .getSetCookie()
            .findLast((cookie) => cookie.startsWith(`${name}=`))
            ?.match(/Max-Age=(\d+)/)?.[1],
      );

    const signIn = async () =>
      request(
        "/auth/sign-in/email-otp",
        "",
        await getSignInBody(auth, "a@example.com", "A"),
      );

    /** The `Cookie` header of a signed-in browser. */
    const getSignedInCookie = async () =>
      (await signIn()).headers
        .getSetCookie()
        .map((cookie) => cookie.split(";")[0])
        .join("; ");

    /** Makes a refresh due. */
    const passTwoDays = () =>
      vi.useFakeTimers({
        now: Date.now() + 2 * 24 * 60 * 60 * 1000,
        toFake: ["Date"],
      });
    afterEach(() => vi.useRealTimers());

    // If it ended with the browser, `/` would show signed-in people the marketing page
    it("lasts as long as the session cookie", async () => {
      const response = await signIn();
      expect(maxAges(response)).toEqual([week, week]);
      // The value the site worker looks for
      expect(response.headers.get("set-cookie")).toContain("__Host-auth=1;");
    });

    it("is renewed with the session by a session check", async () => {
      const cookie = await getSignedInCookie();
      const fresh = await request("/auth/get-session", cookie);
      expect(maxAges(fresh)).toEqual([undefined, undefined]);

      passTwoDays();
      const response = await request("/auth/get-session", cookie);
      expect(maxAges(response)).toEqual([week, week]);
    });

    // A tRPC response carries no cookies, and a refused request can lose them
    it.each([
      { path: "/trpc/account.deletionPreview", status: 200 },
      // Answers null, as a session check does without a session
      { path: "/auth/organization/get-full-organization", status: 200 },
      // Refused in `hooks.before`
      {
        path: "/auth/organization/invite-member",
        body: { email: "b@example.com", organizationId: "org_other" },
        status: 403,
      },
      // Refused in a middleware of the endpoint, after the one that reads the session
      { path: "/auth/passkey/generate-register-options", status: 403 },
    ])(
      "is not renewed by $path, which leaves the refresh to the session check",
      async ({ path, body, status }) => {
        const cookie = await getSignedInCookie();
        passTwoDays();
        const response = await request(path, cookie, body);
        expect(response.status).toBe(status);
        expect(maxAges(response)).toEqual([undefined, undefined]);

        const check = await request("/auth/get-session", cookie);
        expect(maxAges(check)).toEqual([week, week]);
      },
    );

    it.each(["/auth/sign-out", "/auth/revoke-sessions", "/auth/delete-user"])(
      "is cleared with the session by %s",
      async (path) => {
        const response = await request(path, await getSignedInCookie(), {});
        expect(response.status).toBe(200);
        expect(maxAges(response)).toEqual(["0", "0"]);
      },
    );

    it("is cleared by a session check after the session was revoked elsewhere", async () => {
      const cookie = await getSignedInCookie();
      await request("/auth/revoke-sessions", cookie, {});
      const response = await request("/auth/get-session", cookie);
      expect(maxAges(response)).toEqual(["0", "0"]);
    });

    // Better Auth leaves a cookie with a wrong signature, as after a change of the secret
    it.each(["", "__Secure-better-auth.session_token=token.signature; "])(
      "is cleared by a session check without a valid session cookie: '%s'",
      async (cookie) => {
        const response = await request(
          "/auth/get-session",
          `${cookie}__Host-auth=1`,
        );
        expect(await response.json()).toBeNull();
        expect(maxAges(response)).toEqual([undefined, "0"]);
      },
    );

    it("is kept if the session could not be read", async () => {
      const cookie = await getSignedInCookie();
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { internalAdapter } = await auth.$context;
      vi.spyOn(internalAdapter, "findSession").mockRejectedValue(new Error());

      const response = await request("/auth/get-session", cookie);
      expect(response.status).toBe(500);
      expect(maxAges(response)).toEqual([undefined, undefined]);
    });
  });

  // Read from the file, so that the refused value cannot drift from it.
  it("refuses the secret in .env outside development", () => {
    const { BETTER_AUTH_SECRET = "" } = parseEnv(
      readFileSync(resolve(import.meta.dirname, "../../../.env"), "utf8"),
    );
    const create = (ENVIRONMENT: AuthEnv["ENVIRONMENT"]) => () =>
      createAuth(db, { ...env, ENVIRONMENT, BETTER_AUTH_SECRET });

    expect(create("development")).not.toThrow();
    expect(create("staging")).toThrow("public placeholder");
    expect(create("production")).toThrow("public placeholder");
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

    const signIn = await request(
      "/sign-in/email-otp",
      await getSignInBody(createAuth(db, env), "a@example.com", "A"),
    );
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

  it("has no guest sign-in", async () => {
    const response = await createAuth(db, env).handler(
      new Request(`${env.APP_ORIGIN}/api/auth/sign-in/anonymous`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );

    expect(response.status).toBe(404);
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
      const code = "ANOTHER_USER_SIGNED_IN";
      await expect(created.json()).resolves.toMatchObject({ code });
      await expect(db.select().from(organization)).resolves.toEqual([]);

      expect((await request("/auth/organization/list", headers)).status).toBe(
        409,
      );
      const response = await request(invitations, headers);
      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject([
        { error: { data: { code: "CONFLICT", reason: code } } },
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
});
