import { authEmailLimit, user, verification } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { eq, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createAuth, type AuthEnv } from "./auth";
import {
  AUTH_EMAIL_LIMIT,
  AUTH_EMAIL_PRUNE_BATCH,
  AUTH_EMAIL_WINDOW_SECONDS,
  admitAuthEmail,
  pruneAuthEmailLimits,
} from "./auth-email-limit";
import { sendOTPEmail } from "./email";

// No delivery: the limit is decided before any email would be sent.
vi.mock("./email", () => ({
  sendOTPEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendVerificationEmail: vi.fn(),
}));

// Real implementations, wrapped so a test can make one fail: a real database
// cannot fail on demand.
vi.mock("./auth-email-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./auth-email-limit")>();
  return {
    ...actual,
    admitAuthEmail: vi.fn(actual.admitAuthEmail),
    pruneAuthEmailLimits: vi.fn(actual.pruneAuthEmailLimits),
  };
});

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(async () => {
  await reset();
  vi.resetAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Backdates a row's window by `seconds`, as the database clock sees it. */
async function backdateWindow(email: string, seconds: number) {
  await db
    .update(authEmailLimit)
    .set({ windowStart: sql`now() - make_interval(secs => ${seconds})` })
    .where(eq(authEmailLimit.email, email));
}

const expireWindow = (email: string) =>
  backdateWindow(email, AUTH_EMAIL_WINDOW_SECONDS + 1);

async function admitTimes(email: string, times: number) {
  const results = [];
  for (let i = 0; i < times; i++) {
    results.push(await admitAuthEmail(db, email));
  }
  return results;
}

describe("admitAuthEmail", () => {
  it("admits requests up to the limit, then returns a retry delay", async () => {
    const results = await admitTimes("a@example.com", AUTH_EMAIL_LIMIT + 1);

    expect(results.slice(0, AUTH_EMAIL_LIMIT)).toEqual([
      { admitted: true, windowOpened: true },
      ...Array(AUTH_EMAIL_LIMIT - 1).fill({
        admitted: true,
        windowOpened: false,
      }),
    ]);
    const rejected = results[AUTH_EMAIL_LIMIT];
    expect(rejected.admitted).toBe(false);
    if (rejected.admitted) return;
    expect(rejected.retryAfterSeconds).toBeGreaterThan(0);
    expect(rejected.retryAfterSeconds).toBeLessThanOrEqual(
      AUTH_EMAIL_WINDOW_SECONDS,
    );
  });

  // Rejected requests must not push the count toward overflow, nor move the
  // window, or a flood would keep the address locked out indefinitely.
  it("saturates the count and keeps the window on rejection", async () => {
    await admitTimes("a@example.com", AUTH_EMAIL_LIMIT);
    const [before] = await db.select().from(authEmailLimit);

    await admitTimes("a@example.com", 10);
    const [after] = await db.select().from(authEmailLimit);

    expect(after.count).toBe(AUTH_EMAIL_LIMIT + 1);
    expect(after.windowStart).toEqual(before.windowStart);
  });

  it("resets the count once the window has passed", async () => {
    await admitTimes("a@example.com", AUTH_EMAIL_LIMIT + 1);
    await expireWindow("a@example.com");

    await expect(admitAuthEmail(db, "a@example.com")).resolves.toEqual({
      admitted: true,
      windowOpened: true,
    });
    const [row] = await db.select().from(authEmailLimit);
    expect(row.count).toBe(1);
  });

  // `now()` is fixed for a transaction, so the remaining time is exact here.
  it("rounds the retry delay up to whole seconds", async () => {
    await db.transaction(async (tx) => {
      await tx.insert(authEmailLimit).values({
        email: "a@example.com",
        count: AUTH_EMAIL_LIMIT,
        windowStart: sql`now() - make_interval(secs => ${AUTH_EMAIL_WINDOW_SECONDS - 90.25})`,
      });

      await expect(admitAuthEmail(tx, "a@example.com")).resolves.toEqual({
        admitted: false,
        retryAfterSeconds: 91,
      });
    });
  });

  it("opens a new window exactly when the previous one ends", async () => {
    await db.transaction(async (tx) => {
      await tx.insert(authEmailLimit).values({
        email: "a@example.com",
        count: AUTH_EMAIL_LIMIT + 1,
        windowStart: sql`now() - make_interval(secs => ${AUTH_EMAIL_WINDOW_SECONDS})`,
      });

      await expect(admitAuthEmail(tx, "a@example.com")).resolves.toEqual({
        admitted: true,
        windowOpened: true,
      });
    });
  });

  // PGlite runs one statement at a time, so this checks that the upsert alone
  // decides admission – no read-then-write in application code – rather than
  // exercising real row-lock contention.
  it("admits exactly the limit from concurrent PGlite calls", async () => {
    const results = await Promise.all(
      Array.from({ length: AUTH_EMAIL_LIMIT * 2 }, () =>
        admitAuthEmail(db, "a@example.com"),
      ),
    );

    expect(results.filter((result) => result.admitted)).toHaveLength(
      AUTH_EMAIL_LIMIT,
    );
  });
});

describe("pruneAuthEmailLimits", () => {
  it("deletes one bounded batch of expired rows, and only those", async () => {
    const expiredCount = AUTH_EMAIL_PRUNE_BATCH + 5;
    await db.insert(authEmailLimit).values(
      Array.from({ length: expiredCount }, (_, i) => ({
        email: `stale${i}@example.com`,
        count: 1,
        windowStart: sql`now() - make_interval(secs => ${AUTH_EMAIL_WINDOW_SECONDS + 1})`,
      })),
    );
    await admitAuthEmail(db, "current@example.com");

    await pruneAuthEmailLimits(db);

    const rows = await db.select().from(authEmailLimit);
    expect(rows).toHaveLength(expiredCount - AUTH_EMAIL_PRUNE_BATCH + 1);
    expect(rows.map((row) => row.email)).toContain("current@example.com");
  });
});

describe("auth email limit", () => {
  const env: AuthEnv = {
    ENVIRONMENT: "staging",
    APP_NAME: "Example",
    APP_ORIGIN: "https://example.com",
    BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
    RESEND_API_KEY: "re_test",
    RESEND_EMAIL_FROM: "noreply@example.com",
  };

  // A new client address per request keeps Better Auth's per-IP limiter,
  // whose counters outlive a test, out of the way.
  let lastClient = 0;
  const newClientIp = () => {
    const n = ++lastClient;
    return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  };

  async function post(
    path: string,
    body: Record<string, string>,
    overrides: Partial<AuthEnv> = {},
  ) {
    const auth = createAuth(db, { ...env, ...overrides });
    return auth.handler(
      new Request(`${env.APP_ORIGIN}/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": newClientIp(),
        },
        body: JSON.stringify(body),
      }),
    );
  }

  const sendOtp = (email: string, overrides?: Partial<AuthEnv>) =>
    post(
      "/email-otp/send-verification-otp",
      { email, type: "sign-in" },
      overrides,
    );

  async function sendOtpTimes(email: string, times: number) {
    const responses = [];
    for (let i = 0; i < times; i++) responses.push(await sendOtp(email));
    return responses;
  }

  // The sign-in form's email step shows the message as is, so it has to carry
  // the wait.
  it.each([
    // Between minute boundaries, so rounding down would fail.
    [90, "2 minutes"],
    [30, "1 minute"],
  ])(
    "rejects the send past the limit until the window ends (%ss left)",
    async (secondsLeft, wait) => {
      const admitted = await sendOtpTimes("a@example.com", AUTH_EMAIL_LIMIT);
      await backdateWindow(
        "a@example.com",
        AUTH_EMAIL_WINDOW_SECONDS - secondsLeft,
      );

      const rejected = await sendOtp("a@example.com");

      expect(admitted.map((r) => r.status)).toEqual(
        Array(AUTH_EMAIL_LIMIT).fill(200),
      );
      expect(rejected.status).toBe(429);
      expect(rejected.headers.get("retry-after")).toMatch(/^\d+$/);
      const retryAfter = Number(rejected.headers.get("retry-after"));
      expect(retryAfter).toBeGreaterThanOrEqual(secondsLeft - 5);
      expect(retryAfter).toBeLessThanOrEqual(secondsLeft);
      expect(await rejected.json()).toMatchObject({
        message: `Too many email requests. Try again in ${wait}.`,
      });
      expect(sendOTPEmail).toHaveBeenCalledTimes(AUTH_EMAIL_LIMIT);
    },
  );

  it("prunes expired rows when a request opens a window", async () => {
    await admitAuthEmail(db, "stale@example.com");
    await expireWindow("stale@example.com");

    expect((await sendOtp("a@example.com")).status).toBe(200);

    const rows = await db.select().from(authEmailLimit);
    expect(rows.map((row) => row.email)).toEqual(["a@example.com"]);
  });

  // Invalid input must not add rows of junk; the hook refuses addresses past
  // the supported length, and the endpoint rejects malformed ones.
  it.each([
    ["exceeding the supported length", `${"a".repeat(243)}@example.com`],
    ["that is malformed", "not-an-email"],
  ])("rejects an address %s without counting it", async (_, email) => {
    const response = await sendOtp(email);

    expect(response.status).toBe(400);
    expect(await db.select().from(authEmailLimit)).toEqual([]);
    expect(await db.select().from(verification)).toEqual([]);
    expect(sendOTPEmail).not.toHaveBeenCalled();
  });

  // Per-route or per-type counters would multiply both the emails and the
  // guesses an attacker gets.
  it("shares one limit across routes, OTP types and letter case", async () => {
    const requests: [string, Record<string, string>][] = [
      [
        "/email-otp/send-verification-otp",
        { email: "A@example.com", type: "sign-in" },
      ],
      [
        "/email-otp/send-verification-otp",
        { email: "a@example.com", type: "forget-password" },
      ],
      ["/email-otp/request-password-reset", { email: "a@EXAMPLE.com" }],
      ["/forget-password/email-otp", { email: "a@example.com" }],
      ["/request-password-reset", { email: "A@Example.com" }],
      ["/send-verification-email", { email: "a@example.com" }],
    ];

    const statuses = [];
    for (const [path, body] of requests) {
      statuses.push((await post(path, body)).status);
    }

    expect(statuses).toEqual([...Array(AUTH_EMAIL_LIMIT).fill(200), 429]);
  });

  // A different answer for registered addresses would let anyone probe which
  // addresses have accounts.
  it("treats known and unknown addresses alike", async () => {
    await db.insert(user).values({
      name: "Known",
      email: "known@example.com",
      emailVerified: true,
    });

    const known = await sendOtpTimes("known@example.com", AUTH_EMAIL_LIMIT + 1);
    const unknown = await sendOtpTimes(
      "unknown@example.com",
      AUTH_EMAIL_LIMIT + 1,
    );

    expect(known.map((r) => r.status)).toEqual(unknown.map((r) => r.status));
    expect(await known.at(-1)?.json()).toEqual(await unknown.at(-1)?.json());
  });

  // Issuing a code resets its attempt counter, so a rejected send that still
  // rotated the code would hand out fresh guesses.
  it("leaves the outstanding code untouched when rejecting", async () => {
    await sendOtpTimes("a@example.com", AUTH_EMAIL_LIMIT);
    const before = await db.select().from(verification);

    const response = await sendOtp("a@example.com");

    expect(response.status).toBe(429);
    expect(before).toHaveLength(1);
    expect(await db.select().from(verification)).toEqual(before);
  });

  it("fails closed when admission fails", async () => {
    vi.mocked(admitAuthEmail).mockRejectedValueOnce(new Error("db down"));

    // The app's error handler answers with a 500.
    await expect(sendOtp("a@example.com")).rejects.toThrow("db down");
    expect(pruneAuthEmailLimits).not.toHaveBeenCalled();
    expect(await db.select().from(verification)).toEqual([]);
    expect(sendOTPEmail).not.toHaveBeenCalled();
  });

  it("still sends the email when cleanup fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(pruneAuthEmailLimits).mockRejectedValueOnce(new Error("db down"));

    expect((await sendOtp("a@example.com")).status).toBe(200);
    expect(log).toHaveBeenCalledWith(
      "[Better Auth]",
      "Failed to prune auth_email_limit",
      expect.stringContaining("db down"),
    );
    expect(sendOTPEmail).toHaveBeenCalledOnce();
    expect(await db.select().from(verification)).toHaveLength(1);
    expect(await db.select().from(authEmailLimit)).toMatchObject([
      { email: "a@example.com", count: 1 },
    ]);
  });

  it("skips the limit in development", async () => {
    for (let i = 0; i <= AUTH_EMAIL_LIMIT; i++) {
      const response = await sendOtp("a@example.com", {
        ENVIRONMENT: "development",
      });
      expect(response.status).toBe(200);
    }

    expect(await db.select().from(authEmailLimit)).toEqual([]);
  });
});
