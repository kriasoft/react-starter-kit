import { createTestDatabase } from "@repo/db/testing";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { configuredSocialProviders, createAuth, type AuthEnv } from "./auth";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

// Fixed environment with no Google credentials: exactly what a fresh clone
// gets in local development. Real credentials and other environments are
// covered by the unit tests for `configuredSocialProviders`.
const devEnv: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "http://localhost:5173",
  BETTER_AUTH_SECRET: "dev-secret-0123456789abcdef0123456789ab",
  RESEND_API_KEY: "re_test",
  RESEND_EMAIL_FROM: "onboarding@resend.dev",
};

describe("configuredSocialProviders", () => {
  it("reports google in development without credentials, where the mock serves it", () => {
    expect(configuredSocialProviders(devEnv)).toEqual(["google"]);
  });

  it("reports none in staging or production without credentials", () => {
    expect(
      configuredSocialProviders({ ...devEnv, ENVIRONMENT: "staging" }),
    ).toEqual([]);
    expect(
      configuredSocialProviders({ ...devEnv, ENVIRONMENT: "production" }),
    ).toEqual([]);
  });

  it("reports google with real credentials in any environment", () => {
    const env: AuthEnv = {
      ...devEnv,
      GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "GOCSPX-test",
    };

    expect(configuredSocialProviders(env)).toEqual(["google"]);
    expect(
      configuredSocialProviders({ ...env, ENVIRONMENT: "production" }),
    ).toEqual(["google"]);
  });
});

describe("google sign-in through Mockatoo", () => {
  // The mock replaces Better Auth's `google` provider, so the app-facing flow
  // (sign-in route, callback route, state cookies) is the ordinary one.
  const auth = createAuth(db, devEnv);

  const APP_ORIGIN = devEnv.APP_ORIGIN;
  const MOCK_ORIGIN = "https://app.mockatoo.globalunderdog.com";

  /** Start a Google sign-in the same way the SPA does. */
  function startSignIn() {
    return auth.handler(
      new Request(`${APP_ORIGIN}/api/auth/sign-in/social`, {
        method: "POST",
        headers: {
          origin: APP_ORIGIN,
          "content-type": "application/json",
        },
        body: JSON.stringify({ provider: "google", callbackURL: "/login" }),
      }),
    );
  }

  it("redirects to Mockatoo's Google authorization page", async () => {
    const response = await startSignIn();
    expect(response.status).toBe(200);

    const { url } = (await response.json()) as { url: string };
    expect(url.startsWith(`${MOCK_ORIGIN}/google/o/oauth2/v2/auth`)).toBe(true);

    // Following it must land on the mock's login page, not an error page.
    const page = await fetchUntilPage(new CookieJar(), url);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Log in with password");
  }, 30_000);

  // The full round trip needs a free Mockatoo test account; its email and
  // password arrive via environment variables so no secret lands in this
  // file. Skips when either is missing (fork PRs get no secrets).
  const hasMockAccount = Boolean(
    process.env.MOCKATOO_TEST_EMAIL && process.env.MOCKATOO_TEST_PASSWORD,
  );

  it.skipIf(!hasMockAccount)(
    "completes the full sign-in with a Mockatoo account",
    { timeout: 30_000 },
    async () => {
      const email = process.env.MOCKATOO_TEST_EMAIL ?? "";
      const password = process.env.MOCKATOO_TEST_PASSWORD ?? "";

      // 1. Start sign-in and keep Better Auth's state cookie for the callback.
      const appJar = new CookieJar();
      const startResponse = await startSignIn();
      expect(startResponse.status).toBe(200);
      const { url } = (await startResponse.json()) as { url: string };
      appJar.store(APP_ORIGIN, startResponse);

      // 2. The authorize endpoint redirects to the mock's login page.
      const mockJar = new CookieJar();
      const loginPage = await fetchUntilPage(mockJar, url);
      expect(loginPage.status).toBe(200);
      const loginHtml = await loginPage.text();
      expect(loginHtml).toContain("Log in with password");

      // 3. Submit the credentials with the form's hidden inputs.
      const loginForm = parseForm(loginHtml);
      loginForm.fields.set("email", email);
      loginForm.fields.set("password", password);
      const loginResponse = await postForm(
        mockJar,
        new URL(loginForm.action, MOCK_ORIGIN),
        loginForm.fields,
      );
      expect(loginResponse.status).toBe(303);

      // 4. Approve the consent screen.
      const consentUrl = loginResponse.headers.get("location");
      const consentPage = await fetchUntilPage(
        mockJar,
        new URL(consentUrl ?? "", MOCK_ORIGIN).toString(),
      );
      expect(consentPage.status).toBe(200);
      const consentForm = parseForm(await consentPage.text());
      expect(consentForm.fields.get("decision")).toBe("approve");
      const approveResponse = await postForm(
        mockJar,
        new URL(consentForm.action, MOCK_ORIGIN),
        consentForm.fields,
      );
      expect(approveResponse.status).toBe(303);
      const callbackUrl = approveResponse.headers.get("location") ?? "";
      expect(
        callbackUrl.startsWith(`${APP_ORIGIN}/api/auth/callback/google?`),
      ).toBe(true);

      // 5. Better Auth exchanges the code and opens a session.
      const callback = await auth.handler(
        new Request(callbackUrl, {
          headers: { cookie: appJar.header(APP_ORIGIN) },
        }),
      );
      expect(callback.status).toBe(302);
      expect(callback.headers.get("location")?.startsWith("/login")).toBe(true);
      appJar.store(APP_ORIGIN, callback);
      expect(appJar.header(APP_ORIGIN)).toContain("better-auth.session_token");

      const session = await auth.api.getSession({
        headers: new Headers({ cookie: appJar.header(APP_ORIGIN) }),
      });
      expect(session?.user.email?.toLowerCase()).toBe(email.toLowerCase());
    },
  );
});

/**
 * One cookie jar per origin – enough to drive the OAuth round trip by hand,
 * where every request must carry `redirect: "manual"` and an explicit cookie
 * header built from `set-cookie` responses.
 */
class CookieJar {
  readonly #cookies = new Map<string, string[]>();

  /** Record a response's cookies under the origin that sent them. */
  store(origin: string, response: Response) {
    const jar = this.#cookies.get(origin) ?? [];
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const name = pair.slice(0, pair.indexOf("=")).trim();
      const existing = jar.findIndex((c) => c.startsWith(`${name}=`));
      if (existing >= 0) jar.splice(existing, 1);
      jar.push(pair.trim());
    }
    this.#cookies.set(origin, jar);
  }

  /** Cookie header value for requests to `origin`. */
  header(origin: string) {
    return (this.#cookies.get(origin) ?? []).join("; ");
  }
}

/** GET with manual redirects, storing cookies, until a page (no location). */
async function fetchUntilPage(jar: CookieJar, url: string) {
  let target = url;
  for (let hop = 0; hop < 10; hop++) {
    const current = new URL(target);
    const response = await fetch(current, {
      redirect: "manual",
      headers: { cookie: jar.header(current.origin) },
    });
    jar.store(current.origin, response);
    const location = response.headers.get("location");
    if (!location) return response;
    target = new URL(location, current).toString();
  }
  throw new Error("More than 10 redirects");
}

/**
 * The mock's pages post plain HTML forms, so submit them the way a browser
 * would: the first form's action, its input values, and the submit button's
 * name/value pair when it has one. Attribute values arrive HTML-escaped, and
 * the `next` and `query` inputs are full of query strings, so unescape first.
 */
function parseForm(html: string) {
  const form = /<form[\s\S]*?<\/form>/.exec(html)![0];
  const action = /\baction="([^"]*)"/.exec(form)?.[1] ?? "";
  const unescape = (value: string) =>
    value
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
  const fields = new URLSearchParams();

  for (const tag of form.matchAll(/<input\b[^>]*>/g)) {
    const name = /\bname="([^"]*)"/.exec(tag[0])?.[1];
    if (name) {
      fields.set(name, unescape(/\bvalue="([^"]*)"/.exec(tag[0])?.[1] ?? ""));
    }
  }

  // The consent page offers Authorize and Deny buttons; pick by label, since
  // a browser submits only the one that was pressed.
  for (const tag of form.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
    const name = /\bname="([^"]*)"/.exec(tag[0])?.[1];
    const value = /\bvalue="([^"]*)"/.exec(tag[0])?.[1];
    if (name && value && tag[1].includes("Authorize")) {
      fields.set(name, unescape(value));
    }
  }

  return { action, fields };
}

/** POST a mock form with its origin and cookies, without following redirects. */
async function postForm(jar: CookieJar, url: URL, fields: URLSearchParams) {
  const response = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: url.origin,
      cookie: jar.header(url.origin),
    },
    body: fields.toString(),
  });
  jar.store(url.origin, response);
  return response;
}
