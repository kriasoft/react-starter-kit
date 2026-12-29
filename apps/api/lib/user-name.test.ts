/** @file The length of a user's name, on every way that Better Auth writes it. */

import { user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { createApp } from "./app";
import { createAuth, type AuthEnv } from "./auth";
import { getSignInBody } from "./testing";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
afterEach(() => vi.unstubAllGlobals());
beforeEach(reset);

const env: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret",
  RESEND_EMAIL_FROM: "noreply@example.com",
};
const auth = createAuth(db, env);
const app = createApp(() => ({ db, auth }));

const request = (path: string, body?: object, cookie = "") =>
  app.request(
    `${env.APP_ORIGIN}/api/auth${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: env.APP_ORIGIN,
        cookie,
      },
      body: JSON.stringify(body),
    },
    env,
  );

const getCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

/** Signs up, or signs in, with an emailed code. Returns a `/update-user` caller. */
async function signInWithCode(name: string) {
  const response = await request(
    "/sign-in/email-otp",
    await getSignInBody(auth, "a@example.com", name),
  );
  expect(response.status).toBe(200);
  const cookie = getCookie(response);
  return (body: object) => request("/update-user", body, cookie);
}

/** Signs up, or signs in, with a Google profile of this name. */
async function signInWithGoogle(name: string) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const profile = { sub: "1", email: "a@example.com", email_verified: true };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    expect(url).toBe("https://oauth2.googleapis.com/token");
    return Response.json({
      access_token: "token",
      token_type: "Bearer",
      id_token: `${encode({ alg: "none" })}.${encode({ ...profile, name })}.x`,
    });
  });
  const start = await request("/sign-in/social", {
    provider: "google",
    callbackURL: "/login",
  });
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state");
  const callback = await request(
    `/callback/google?code=x&state=${state}`,
    undefined,
    getCookie(start),
  );
  expect(callback.headers.get("location")).toBe("/login");
  expect(getCookie(callback)).toContain("session_token");
}

const getName = async () => (await db.select().from(user))[0].name;

it("takes a name of up to 100 characters", async () => {
  const updateUser = await signInWithCode("a".repeat(100));
  expect(await getName()).toBe("a".repeat(100));
  expect((await updateUser({ name: "b".repeat(100) })).status).toBe(200);
  expect(await getName()).toBe("b".repeat(100));
});

// Not only strings: the driver stores any JSON as text
it.each([
  ["string", "a".repeat(101)],
  ["array", ["a".repeat(101)]],
  ["object", { a: "a".repeat(101) }],
])("refuses to change the name to a longer %s", async (_, name) => {
  const updateUser = await signInWithCode("Alex");
  const response = await updateUser({ name });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: "INVALID_USER_NAME" });
  expect(await getName()).toBe("Alex");
});

it("shortens a longer name on sign-up, when the code is already used up", async () => {
  await signInWithCode("a".repeat(101));
  expect(await getName()).toBe("a".repeat(100));
});

it("shortens a longer Google name between whole characters", async () => {
  const family = "👨‍👩‍👧";
  await signInWithGoogle("a".repeat(95) + family);
  expect(await getName()).toBe("a".repeat(95));
});

it("keeps a longer name from before the limit", async () => {
  await signInWithCode("Alex");
  const name = "a".repeat(150);
  await db.update(user).set({ name });

  const updateUser = await signInWithCode("Alex");
  await signInWithGoogle("Alex");
  expect(await getName()).toBe(name);

  expect(
    (await updateUser({ image: "https://example.com/a.png" })).status,
  ).toBe(200);
  // Onboarding sends the name even if it is unchanged, but trimmed
  await db.update(user).set({ name: ` ${name} ` });
  expect((await updateUser({ name })).status).toBe(200);
  expect(await getName()).toBe(name);

  expect((await updateUser({ name: "b".repeat(150) })).status).toBe(400);
  expect((await updateUser({ name: "a".repeat(149) })).status).toBe(400);
  expect((await updateUser({ name: "Alex" })).status).toBe(200);
  expect(await getName()).toBe("Alex");
});
