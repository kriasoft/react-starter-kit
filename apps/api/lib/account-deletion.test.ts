/** @file Deleting one's own account, over a fake Stripe API, and keeping the last owner. */

import {
  account,
  emailSuppression,
  invitation,
  member,
  organization,
  passkey,
  session,
  subscription,
  user,
} from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { APIError } from "better-auth/api";
import type { OrganizationOptions } from "better-auth/plugins";
import { eq } from "drizzle-orm";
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
import { createAuth, type AuthEnv } from "./auth";
import { getSignInBody } from "./testing";

// The build that uses `fetch`, as on Workers. See organization-hooks.test.ts
vi.mock(import("stripe"), async (importOriginal) => {
  const original = await importOriginal();
  const Stripe = original.default;
  class FetchStripe extends Stripe {
    constructor(key: string, config?: ConstructorParameters<typeof Stripe>[1]) {
      super(key, {
        ...config,
        maxNetworkRetries: 0,
        httpClient: Stripe.createFetchHttpClient(fetch),
      });
    }
  }
  return { ...original, default: FetchStripe as typeof Stripe };
});

const race = vi.hoisted(() => ({
  /** Runs once, between the organization plugin's look at the members and its write */
  afterMembersRead: undefined as (() => Promise<unknown>) | undefined,
  /** Runs once, between its writes of a new organization and of the owner */
  afterOrganizationCreated: undefined as (() => Promise<unknown>) | undefined,
}));
vi.mock(import("./last-owner"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    keepLastOwner: (db, createAdapter) => (options) => {
      const adapter = original.keepLastOwner(db, createAdapter)(options);
      const { create, findMany } = adapter;
      return Object.assign(adapter, {
        create: async (data: Parameters<typeof create>[0]) => {
          const row = await create(data);
          if (data.model === "organization") {
            const run = race.afterOrganizationCreated;
            race.afterOrganizationCreated = undefined;
            await run?.();
          }
          return row;
        },
        findMany: async (data: Parameters<typeof findMany>[0]) => {
          const rows = await findMany(data);
          if (data.model === "member") {
            const run = race.afterMembersRead;
            race.afterMembersRead = undefined;
            await run?.();
          }
          return rows;
        },
      }) as typeof adapter;
    },
  };
});

const { db, reset, close } = await createTestDatabase();

/** What Stripe has for every customer */
const stripe = {
  checkouts: [] as string[],
  subscriptions: [] as { id: string; status: string }[],
  calls: [] as string[],
  /** Runs while the API waits for Stripe */
  meanwhile: undefined as (() => Promise<unknown>) | undefined,
};

const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname, searchParams } = new URL(
    input instanceof Request ? input.url : input,
  );
  stripe.calls.push(`${init?.method ?? "GET"} ${pathname}`);
  const { meanwhile } = stripe;
  stripe.meanwhile = undefined;
  await meanwhile?.();
  const list = (data: object[]) =>
    Response.json({ object: "list", data, has_more: false, url: pathname });
  if (pathname === "/v1/checkout/sessions") {
    return list(stripe.checkouts.map((id) => ({ id, mode: "subscription" })));
  }
  if (pathname === "/v1/subscriptions") {
    return list(
      stripe.subscriptions.filter(({ status }) =>
        ["all", status].includes(searchParams.get("status")!),
      ),
    );
  }
  if (pathname.endsWith("/expire")) return Response.json({});
  throw new Error(`Unexpected request: ${pathname}`);
};

const env: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  EMAIL_FROM: "noreply@example.com",
  STRIPE_SECRET_KEY: "sk_test",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_STARTER_PRICE_ID: "price_starter",
  STRIPE_PRO_MONTHLY_PRICE_ID: "price_pro",
};
// Stubbed before the Stripe client is created, which keeps the `fetch` it finds
vi.stubGlobal("fetch", fakeFetch);
const auth = createAuth(db, env);
const app = createApp(() => ({ db, auth }));

afterAll(async () => {
  vi.unstubAllGlobals();
  await close();
});
afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(async () => {
  await reset();
  race.afterMembersRead = undefined;
  race.afterOrganizationCreated = undefined;
  Object.assign(stripe, {
    checkouts: [],
    subscriptions: [],
    calls: [],
    meanwhile: undefined,
  });
});

async function signIn(name: string) {
  const email = `${name}@example.com`;
  const post = (path: string, body: object, headers: object = {}) =>
    app.request(
      `${env.APP_ORIGIN}/api/auth${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: env.APP_ORIGIN,
          ...headers,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  const response = await post(
    "/sign-in/email-otp",
    await getSignInBody(auth, email, name),
  );
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const body = (await response.json()) as { user: { id: string } };
  return {
    id: body.user.id,
    email,
    post: (path: string, data: object) => post(path, data, { cookie }),
    deleteAccount: (organizationIds: string[] = []) =>
      post(
        "/delete-user",
        {},
        { cookie, "X-Confirmed-Organizations": organizationIds.join() },
      ),
    preview: async () => {
      const result = await app.request(
        `${env.APP_ORIGIN}/api/trpc/account.deletionPreview`,
        { headers: { cookie } },
        env,
      );
      const {
        result: { data },
      } = (await result.json()) as {
        result: {
          data: Record<"blocking" | "toDelete", { name: string }[]> & {
            hasSharedOrganizations: boolean;
          };
        };
      };
      return {
        blocking: data.blocking.map((o) => o.name),
        toDelete: data.toDelete.map((o) => o.name),
        hasSharedOrganizations: data.hasSharedOrganizations,
      };
    },
  };
}

async function createOrganization(
  name: string,
  members: Record<string, "owner" | "admin" | "member">,
  stripeCustomerId?: string,
) {
  const [{ id }] = await db
    .insert(organization)
    .values({ name, slug: name.toLowerCase(), stripeCustomerId })
    .returning();
  await db.insert(member).values(
    Object.entries(members).map(([userId, role]) => ({
      organizationId: id,
      userId,
      role,
    })),
  );
  return id;
}

const hasUser = async (id: string) =>
  (await db.$count(user, eq(user.id, id))) === 1;
const organizationNames = async () =>
  (await db.select().from(organization)).map(({ name }) => name).toSorted();
const rolesIn = async (organizationId: string) =>
  (
    await db
      .select()
      .from(member)
      .where(eq(member.organizationId, organizationId))
  )
    .map(({ role }) => role)
    .toSorted();

async function expectRefusal(response: Response, code: string, status = 400) {
  const body = (await response.json()) as { code: string; message: string };
  expect({ status: response.status, code: body.code }).toEqual({
    status,
    code,
  });
  return body;
}

describe("a deletion", () => {
  it("ends every session, and removes the organizations nobody else is in", async () => {
    const alex = await signIn("alex");
    const otherDevice = await signIn("alex");
    const sam = await signIn("sam");
    const solo = await createOrganization("Solo", { [alex.id]: "owner" });
    const shared = await createOrganization("Shared", {
      [alex.id]: "owner",
      [sam.id]: "owner",
    });
    const joined = await createOrganization("Joined", {
      [alex.id]: "member",
      [sam.id]: "owner",
    });
    await db.insert(account).values({
      userId: alex.id,
      providerId: "google",
      accountId: "1",
    });
    await db.insert(passkey).values({
      userId: alex.id,
      publicKey: "key",
      credentialID: "credential",
      deviceType: "multiDevice",
      backedUp: true,
    });
    const expiresAt = new Date(Date.now() + 60_000);
    const invite = { role: "member", expiresAt };
    await db.insert(invitation).values([
      {
        ...invite,
        organizationId: shared,
        inviterId: alex.id,
        email: "sent@example.com",
      },
      {
        ...invite,
        organizationId: joined,
        inviterId: sam.id,
        email: alex.email,
      },
      {
        ...invite,
        organizationId: joined,
        inviterId: sam.id,
        email: "other@example.com",
      },
    ]);
    await db
      .insert(emailSuppression)
      .values({ email: alex.email, category: "invitation" });
    expect(await alex.preview()).toEqual({
      blocking: [],
      toDelete: ["Solo"],
      hasSharedOrganizations: true,
    });

    const response = await alex.deleteAccount([solo]);
    expect(response.status).toBe(200);
    expect(
      response.headers
        .getSetCookie()
        .some((c) => c.includes("session_token=;") && c.includes("Max-Age=0")),
    ).toBe(true);

    expect(await hasUser(alex.id)).toBe(false);
    expect(await organizationNames()).toEqual(["Joined", "Shared"]);
    expect(await rolesIn(shared)).toEqual(["owner"]);
    expect(await rolesIn(joined)).toEqual(["owner"]);
    expect(await db.select().from(session)).toMatchObject([{ userId: sam.id }]);
    expect(await db.select().from(account)).toEqual([]);
    expect(await db.select().from(passkey)).toEqual([]);
    expect(await db.select().from(invitation)).toMatchObject([
      { email: "other@example.com" },
    ]);
    // The address may still not want these emails
    expect(await db.select().from(emailSuppression)).toHaveLength(1);
    expect((await otherDevice.deleteAccount()).status).toBe(401);
  });

  it("works without an organization, and the address can sign up again", async () => {
    const alex = await signIn("alex");
    expect(await alex.preview()).toEqual({
      blocking: [],
      toDelete: [],
      hasSharedOrganizations: false,
    });
    expect((await alex.deleteAccount()).status).toBe(200);
    expect((await signIn("alex")).id).not.toBe(alex.id);
  });

  it("is refused a day after signing in", async () => {
    const alex = await signIn("alex");
    await db
      .update(session)
      .set({ createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
    await expectRefusal(await alex.deleteAccount(), "SESSION_EXPIRED");
    expect(await hasUser(alex.id)).toBe(true);
  });

  it("is refused without a confirmation", async () => {
    const alex = await signIn("alex");
    await expectRefusal(
      await alex.post("/delete-user", {}),
      "CONFIRMATION_REQUIRED",
    );
    expect(await hasUser(alex.id)).toBe(true);
  });

  it("is refused if it would delete an organization that the person was not told about", async () => {
    const alex = await signIn("alex");
    await createOrganization("Solo", { [alex.id]: "owner" });
    await expectRefusal(
      await alex.deleteAccount(),
      "ORGANIZATIONS_CHANGED",
      409,
    );
    expect(await organizationNames()).toEqual(["Solo"]);
  });

  it("is refused while others belong to an organization without another owner, before Stripe", async () => {
    stripe.checkouts = ["cs_1"];
    const alex = await signIn("alex");
    const sam = await signIn("sam");
    const solo = await createOrganization(
      "Solo",
      { [alex.id]: "owner" },
      "cus_1",
    );
    await createOrganization("Acme", {
      [alex.id]: "owner",
      [sam.id]: "admin",
    });
    expect(await alex.preview()).toEqual({
      blocking: ["Acme"],
      toDelete: ["Solo"],
      hasSharedOrganizations: true,
    });

    const { message } = await expectRefusal(
      await alex.deleteAccount([solo]),
      "SOLE_OWNER",
    );
    expect(message).toBe(
      "You are the only owner of “Acme” (acme). Make someone else an owner or delete the workspace first.",
    );
    expect(stripe.calls).toEqual([]);
    expect(await hasUser(alex.id)).toBe(true);
    expect(await organizationNames()).toEqual(["Acme", "Solo"]);
  });

  it("tells apart organizations of one name that need another owner", async () => {
    const alex = await signIn("alex");
    const sam = await signIn("sam");
    for (const name of ["Acme-2", "Acme"]) {
      await createOrganization(name, { [alex.id]: "owner", [sam.id]: "admin" });
    }
    await db.update(organization).set({ name: "Acme" });
    const { message } = await expectRefusal(
      await alex.deleteAccount(),
      "SOLE_OWNER",
    );
    expect(message).toBe(
      "You are the only owner of “Acme” (acme), “Acme” (acme-2). For each of these workspaces, make someone else an owner or delete it first.",
    );
  });

  it("reports success when only the cleanup of a deleted organization fails", async () => {
    const alex = await signIn("alex");
    const solo = await createOrganization("Solo", { [alex.id]: "owner" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const remove = db.delete.bind(db);
    vi.spyOn(db, "delete").mockImplementation((table) => {
      if (table === subscription) throw new Error("Connection lost");
      return remove(table);
    });
    expect((await alex.deleteAccount([solo])).status).toBe(200);
    expect(error.mock.calls.flat().join()).toContain(solo);
    expect(await hasUser(alex.id)).toBe(false);
  });
});

describe("billing", () => {
  async function setUp() {
    const alex = await signIn("alex");
    const solo = await createOrganization(
      "Solo",
      { [alex.id]: "owner" },
      "cus_1",
    );
    await db
      .insert(subscription)
      .values({ referenceId: solo, plan: "pro", status: "incomplete" });
    return { alex, solo };
  }

  it("expires open checkouts, and removes the subscription rows", async () => {
    stripe.checkouts = ["cs_1"];
    const { alex, solo } = await setUp();
    expect((await alex.deleteAccount([solo])).status).toBe(200);
    expect(stripe.calls).toEqual([
      "GET /v1/checkout/sessions",
      "POST /v1/checkout/sessions/cs_1/expire",
      "GET /v1/subscriptions", // Whether a first payment is pending
      "GET /v1/subscriptions", // The Stripe plugin's check
    ]);
    expect(await db.select().from(subscription)).toEqual([]);
  });

  it("refuses while a subscription is live, and names the organization", async () => {
    stripe.subscriptions = [{ id: "sub_1", status: "past_due" }];
    const { alex, solo } = await setUp();
    const name = "Big Organization";
    await db
      .update(organization)
      .set({ name })
      .where(eq(organization.id, solo));
    const body = await expectRefusal(
      await alex.deleteAccount([solo]),
      "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
    );
    expect(body).toMatchObject({ organizationId: solo });
    expect(body.message).toBe(
      "“Big Organization” (solo): This workspace’s subscription must end first.",
    );
    expect(await hasUser(alex.id)).toBe(true);
    expect(await organizationNames()).toEqual([name]);
  });

  it.each([
    {
      body: {
        code: "ORGANIZATION_HAS_ACTIVE_SUBSCRIPTION",
        message: "Ask your organization's accountant",
      },
      shown: "Ask your organization's accountant",
    },
    {
      body: {
        code: "OTHER",
        message: "Cannot delete organization with active subscription",
      },
      shown: "Cannot delete organization with active subscription",
    },
    { body: { code: "OTHER" }, shown: "This workspace could not be deleted." },
    { body: undefined, shown: "This workspace could not be deleted." },
  ])("passes on what a hook of the product says: $body", async (refusal) => {
    const { alex, solo } = await setUp();
    const { getPlugin } = await auth.$context;
    const { organizationHooks } = getPlugin("organization")!
      .options as OrganizationOptions;
    vi.spyOn(
      organizationHooks!,
      "beforeDeleteOrganization",
    ).mockRejectedValueOnce(new APIError("BAD_REQUEST", refusal.body));
    const response = await alex.deleteAccount([solo]);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ...refusal.body,
      message: `“Solo” (solo): ${refusal.shown}`,
      organizationId: solo,
    });
    expect(await hasUser(alex.id)).toBe(true);
  });

  it("refuses while a first payment is pending, and names the workspace", async () => {
    stripe.subscriptions = [{ id: "sub_1", status: "incomplete" }];
    const { alex, solo } = await setUp();
    const body = await expectRefusal(
      await alex.deleteAccount([solo]),
      "SUBSCRIPTION_PAYMENT_PENDING",
    );
    expect(body).toMatchObject({ organizationId: solo });
    expect(body.message).toContain("“Solo” (solo): The first payment");
    expect(await hasUser(alex.id)).toBe(true);
  });

  it("goes by Stripe, not by a row that missed the end of its subscription", async () => {
    stripe.subscriptions = [{ id: "sub_1", status: "canceled" }];
    const { alex, solo } = await setUp();
    await db.update(subscription).set({ status: "active" });
    expect((await alex.deleteAccount([solo])).status).toBe(200);
    expect(await hasUser(alex.id)).toBe(false);
    expect(await organizationNames()).toEqual([]);
    expect(await db.select().from(subscription)).toEqual([]);
  });

  it("refuses if the first checkout starts meanwhile", async () => {
    const { alex, solo } = await setUp();
    const other = await createOrganization("Other", { [alex.id]: "owner" });
    stripe.meanwhile = () =>
      db
        .update(organization)
        .set({ stripeCustomerId: "cus_2" })
        .where(eq(organization.id, other));
    await expectRefusal(
      await alex.deleteAccount([solo, other]),
      "ORGANIZATIONS_CHANGED",
      409,
    );
    expect(await organizationNames()).toEqual(["Other", "Solo"]);
  });

  it("leaves a new account with the address alone if another request was faster", async () => {
    const { alex, solo } = await setUp();
    const sam = await signIn("sam");
    const acme = await createOrganization("Acme", { [sam.id]: "owner" });
    stripe.meanwhile = async () => {
      expect((await alex.deleteAccount([solo])).status).toBe(200);
      await db.insert(invitation).values({
        organizationId: acme,
        inviterId: sam.id,
        email: alex.email,
        role: "member",
        expiresAt: new Date(Date.now() + 60_000),
      });
    };
    expect((await alex.deleteAccount([solo])).status).toBe(200);
    expect(await db.select().from(invitation)).toHaveLength(1);
  });

  it("refuses if somebody joins meanwhile", async () => {
    const { alex, solo } = await setUp();
    const sam = await signIn("sam");
    stripe.meanwhile = () =>
      db
        .insert(member)
        .values({ organizationId: solo, userId: sam.id, role: "member" });
    await expectRefusal(await alex.deleteAccount([solo]), "SOLE_OWNER");
    expect(await rolesIn(solo)).toEqual(["member", "owner"]);
  });

  it("refuses if the other owner leaves meanwhile", async () => {
    const { alex, solo } = await setUp();
    const sam = await signIn("sam");
    const kim = await signIn("kim");
    const acme = await createOrganization("Acme", {
      [alex.id]: "owner",
      [sam.id]: "owner",
      [kim.id]: "member",
    });
    stripe.meanwhile = async () => {
      const left = await sam.post("/organization/leave", {
        organizationId: acme,
      });
      expect(left.status).toBe(200);
    };
    await expectRefusal(await alex.deleteAccount([solo]), "SOLE_OWNER");
    expect(await rolesIn(acme)).toEqual(["member", "owner"]);
  });
});

// The plugin has seen two owners, and one of them is gone by the time it writes
describe("the last owner stays", () => {
  async function setUp() {
    const alex = await signIn("alex");
    const sam = await signIn("sam");
    const kim = await signIn("kim");
    const acme = await createOrganization("Acme", {
      [alex.id]: "owner",
      [sam.id]: "owner",
      [kim.id]: "member",
    });
    // Its owner must not count for Acme
    await createOrganization("Globex", { [kim.id]: "owner" });
    const findMemberId = async (userId: string) =>
      (await db.query.member.findFirst({ where: { userId } }))?.id;
    return { alex, sam, acme, samMemberId: await findMemberId(sam.id) };
  }

  it("when leaving as the other owner deletes their account", async () => {
    const { alex, sam, acme } = await setUp();
    race.afterMembersRead = async () => {
      expect((await alex.deleteAccount()).status).toBe(200);
    };
    await expectRefusal(
      await sam.post("/organization/leave", { organizationId: acme }),
      "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
    );
    expect(await hasUser(alex.id)).toBe(false);
    expect(await rolesIn(acme)).toEqual(["member", "owner"]);
  });

  it("when stepping down as the other owner deletes their account", async () => {
    const { alex, sam, acme, samMemberId } = await setUp();
    race.afterMembersRead = async () => {
      expect((await alex.deleteAccount()).status).toBe(200);
    };
    await expectRefusal(
      await sam.post("/organization/update-member-role", {
        organizationId: acme,
        memberId: samMemberId,
        role: "member",
      }),
      "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
    );
    expect(await rolesIn(acme)).toEqual(["member", "owner"]);
  });

  it("when both owners leave", async () => {
    const { alex, sam, acme } = await setUp();
    race.afterMembersRead = async () => {
      const left = await alex.post("/organization/leave", {
        organizationId: acme,
      });
      expect(left.status).toBe(200);
    };
    await expectRefusal(
      await sam.post("/organization/leave", { organizationId: acme }),
      "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
    );
    expect(await rolesIn(acme)).toEqual(["member", "owner"]);
  });

  it("when an owner removes the other one, and leaves in another tab", async () => {
    const { alex, sam, acme } = await setUp();
    race.afterMembersRead = async () => {
      const left = await alex.post("/organization/leave", {
        organizationId: acme,
      });
      expect(left.status).toBe(200);
    };
    await expectRefusal(
      await alex.post("/organization/remove-member", {
        organizationId: acme,
        memberIdOrEmail: sam.email,
      }),
      "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER",
    );
    expect(await rolesIn(acme)).toEqual(["member", "owner"]);
  });

  it("or a new organization goes, if its creator deletes their account meanwhile", async () => {
    const alex = await signIn("alex");
    const sam = await signIn("sam");
    await createOrganization("Globex", { [sam.id]: "owner" });
    race.afterOrganizationCreated = async () => {
      expect((await alex.deleteAccount()).status).toBe(200);
    };
    const data = { name: "Acme", slug: "acme" };
    const created = await alex.post("/organization/create", data);
    expect(created.ok).toBe(false);
    expect(await hasUser(alex.id)).toBe(false);
    expect(await organizationNames()).toEqual(["Globex"]);

    // Its URL is free again
    const again = await sam.post("/organization/create", data);
    expect(again.status).toBe(200);
  });

  it("but not one that somebody else belongs to by then", async () => {
    const alex = await signIn("alex");
    const sam = await signIn("sam");
    race.afterOrganizationCreated = async () => {
      const [{ id }] = await db.select().from(organization);
      await db
        .insert(member)
        .values({ organizationId: id, userId: sam.id, role: "owner" });
      expect((await alex.deleteAccount()).status).toBe(200);
    };
    const data = { name: "Acme", slug: "acme" };
    expect((await alex.post("/organization/create", data)).ok).toBe(false);
    expect(await organizationNames()).toEqual(["Acme"]);
  });

  it("and the first error is the one reported, if removing that organization fails too", async () => {
    const alex = await signIn("alex");
    race.afterOrganizationCreated = async () => {
      expect((await alex.deleteAccount()).status).toBe(200);
      vi.spyOn(db, "transaction").mockRejectedValue(new Error("No connection"));
    };
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const data = { name: "Acme", slug: "acme" };
    const created = await alex.post("/organization/create", data);
    expect(created.status).toBe(500);
    const [{ id }] = await db.select().from(organization);
    const log = error.mock.calls.flat().join("\n");
    expect(log).toContain(`Failed to remove organization ${id}`);
    expect(log).toContain('insert into "member"');
  });

  it("but another owner can be removed", async () => {
    const { alex, acme, samMemberId } = await setUp();
    const removed = await alex.post("/organization/remove-member", {
      organizationId: acme,
      memberIdOrEmail: samMemberId!,
    });
    expect(removed.status).toBe(200);
    expect(await rolesIn(acme)).toEqual(["member", "owner"]);
  });
});
