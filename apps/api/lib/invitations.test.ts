import { planLimits, type PlanName } from "@repo/core";
import {
  emailLimit,
  invitation,
  member,
  organization,
  subscription,
  user,
} from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { and, eq, sql } from "drizzle-orm";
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
import { sendInvitationEmail } from "./email";
import { EMAIL_LIMITS } from "./email-limit";
import { invitationHooks } from "./invitations";
import { MAX_MEMBERS } from "./plans";
import { getSignInBody } from "./testing";

// Better Auth turns a failed session read into `null`, so the hook can see a
// signed-in caller as signed out. This makes the hook's read fail once.
const sessionReads = vi.hoisted(() => ({ failNext: false }));
vi.mock("better-auth/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("better-auth/api")>();
  return {
    ...actual,
    getSessionFromCtx: (
      ...args: Parameters<typeof actual.getSessionFromCtx>
    ) => {
      if (sessionReads.failNext) {
        sessionReads.failNext = false;
        return Promise.resolve(null);
      }
      return actual.getSessionFromCtx(...args);
    },
  };
});

vi.mock("./email", () => ({
  sendInvitationEmail: vi.fn(),
  sendOTPEmail: vi.fn(),
}));

const { db, reset, close } = await createTestDatabase();

afterAll(close);
afterEach(() => vi.restoreAllMocks());
beforeEach(async () => {
  await reset();
  vi.mocked(sendInvitationEmail).mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const env: AuthEnv = {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "https://example.com",
  BETTER_AUTH_SECRET: "test-secret-that-is-long-enough-123",
  RESEND_API_KEY: "re_test",
  RESEND_EMAIL_FROM: "noreply@example.com",
};

const billingEnv = {
  STRIPE_SECRET_KEY: "sk_test",
  STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_STARTER_PRICE_ID: "price_starter",
  STRIPE_PRO_PRICE_ID: "price_pro",
};

// Better Auth's per-IP limiter outlives a test. A new address per request keeps
// it out of the way.
let lastClient = 0;

/** The parts of the responses that these tests read. */
interface ApiResponse {
  status: number;
  headers: Headers;
  body: {
    id: string;
    code: string;
    message: string;
    user: { id: string };
    session: { activeOrganizationId: string | null };
    members: unknown[];
    result?: { data: unknown };
    error: { data: { code: string } };
  };
}

function client(overrides: Partial<AuthEnv> = {}) {
  const bindings = { ...env, ...overrides };
  const app = createApp(() => ({ db, auth: createAuth(db, bindings) }));
  let cookie = "";

  async function request(path: string, body?: object): Promise<ApiResponse> {
    const n = ++lastClient;
    const response = await app.request(
      `${env.APP_ORIGIN}/api${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": `10.1.${n >> 8}.${n & 255}`,
          origin: env.APP_ORIGIN,
          cookie,
        },
        body: JSON.stringify(body),
      },
      bindings,
    );
    const session = response.headers
      .getSetCookie()
      .find((value) => value.includes("session_token"));
    if (session) cookie = session.split(";")[0];
    return {
      status: response.status,
      headers: response.headers,
      body: (await response.json()) as ApiResponse["body"],
    };
  }

  return {
    request,
    invite: (organizationId: string, email: string, extra?: object) =>
      request("/auth/organization/invite-member", {
        organizationId,
        email,
        role: "member",
        ...extra,
      }),
    listPending: async (organizationId: string) => {
      const input = JSON.stringify({ organizationId });
      const { body } = await request(
        `/trpc/invitation.listPending?input=${encodeURIComponent(input)}`,
      );
      return body.result?.data ?? body.error.data.code;
    },
  };
}

async function signUp(
  email: string,
  {
    verified = true,
    ...overrides
  }: { verified?: boolean } & Partial<AuthEnv> = {},
) {
  const api = client(overrides);
  const auth = createAuth(db, env);
  const { body } = await api.request(
    "/auth/sign-in/email-otp",
    await getSignInBody(auth, email, email),
  );
  const { id } = body.user;
  if (!verified) {
    await db.update(user).set({ emailVerified: false }).where(eq(user.id, id));
  }
  return { ...api, id, email };
}

async function createOrganization(slug = "acme") {
  const [row] = await db
    .insert(organization)
    .values({ name: slug, slug })
    .returning();
  return row.id;
}

const join = (organizationId: string, userId: string, role: string) =>
  db.insert(member).values({ organizationId, userId, role });

/** An organization, its verified owner, and someone to invite. */
async function setup(overrides?: Partial<AuthEnv>) {
  const owner = await signUp("owner@example.com", overrides);
  const invitee = await signUp("invitee@example.com", overrides);
  const orgId = await createOrganization();
  await join(orgId, owner.id, "owner");
  return { owner, invitee, orgId };
}

const statuses = async () =>
  (
    await db
      .select({ status: invitation.status })
      .from(invitation)
      .orderBy(invitation.createdAt)
  ).map((row) => row.status);

const expire = (id: string) =>
  db
    .update(invitation)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(invitation.id, id));

describe("inviting", () => {
  it.each(["owner", "admin"])("lets a verified %s invite", async (role) => {
    const { orgId } = await setup();
    const inviter = await signUp("inviter@example.com");
    await join(orgId, inviter.id, role);

    const { status, body } = await inviter.invite(orgId, "New@Example.com");

    expect(status).toBe(200);
    expect(body).toMatchObject({ email: "new@example.com", role: "member" });
    expect(sendInvitationEmail).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        email: "new@example.com",
        inviterEmail: "inviter@example.com",
        organizationName: "acme",
        invitationId: body.id,
        expiresInDays: 7,
        unsubscribeToken: expect.any(String),
      },
    );
  });

  // A resend skips the plugin's create hooks, so each rule is checked with both.
  describe.each([{ resend: false }, { resend: true }])(
    "with resend: $resend",
    (extra) => {
      async function expectRefusal(
        api: ReturnType<typeof client>,
        orgId: string,
        overrides?: object,
      ) {
        // A live invitation, so that `resend` has something to resend
        const [{ id: inviterId }] = await db.select().from(user).limit(1);
        await db.insert(invitation).values({
          organizationId: orgId,
          inviterId,
          email: "new@example.com",
          role: "member",
          expiresAt: new Date(Date.now() + 3_600_000),
        });
        const before = await db.select().from(invitation);

        const response = await api.invite(orgId, "new@example.com", {
          ...extra,
          ...overrides,
        });

        expect(sendInvitationEmail).not.toHaveBeenCalled();
        expect(await db.select().from(invitation)).toEqual(before);
        expect(await db.select().from(emailLimit)).toEqual([]);
        return response;
      }

      it("refuses an unverified owner", async () => {
        const owner = await signUp("owner@example.com", {
          verified: false,
          ENVIRONMENT: "staging",
        });
        const orgId = await createOrganization();
        await join(orgId, owner.id, "owner");

        expect(await expectRefusal(owner, orgId)).toMatchObject({
          status: 403,
          body: { code: "EMAIL_NOT_VERIFIED" },
        });
      });

      it.each([false, true])(
        "refuses an anonymous owner, verified: %s",
        async (emailVerified) => {
          const api = client();
          await api.request("/auth/sign-in/anonymous", {});
          const [{ id }] = await db
            .update(user)
            .set({ emailVerified })
            .returning();
          const orgId = await createOrganization();
          await join(orgId, id, "owner");

          expect(await expectRefusal(api, orgId)).toMatchObject({
            status: 403,
            body: { code: "EMAIL_NOT_VERIFIED" },
          });
        },
      );

      it.each(["member", undefined])("refuses the role %s", async (role) => {
        const { orgId } = await setup();
        const other = await signUp("other@example.com", {
          ENVIRONMENT: "staging",
        });
        if (role) await join(orgId, other.id, role);

        expect((await expectRefusal(other, orgId)).status).toBe(403);
      });

      it.each(["admin", "owner", ["member", "admin"], "member,admin"])(
        "refuses to grant %s",
        async (role) => {
          const { owner, orgId } = await setup({ ENVIRONMENT: "staging" });

          expect((await expectRefusal(owner, orgId, { role })).status).toBe(
            403,
          );
        },
      );

      it("refuses a signed-out caller", async () => {
        const { orgId } = await setup();
        expect((await expectRefusal(client(), orgId)).status).toBe(401);
      });
    },
  );

  it("reports success when the email fails, and sends it again on a resend", async () => {
    const { owner, orgId } = await setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(sendInvitationEmail).mockRejectedValueOnce(new Error("down"));

    const first = await owner.invite(orgId, "new@example.com");
    expect(first.status).toBe(200);
    expect(log).toHaveBeenCalled();

    const again = await owner.invite(orgId, "new@example.com");
    expect(again.body.code).toBe(
      "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION",
    );
    const resent = await owner.invite(orgId, "new@example.com", {
      resend: true,
    });
    expect(resent.body.id).toBe(first.body.id);
    expect(sendInvitationEmail).toHaveBeenCalledTimes(2);
  });

  it("leaves one pending invitation after concurrent invites", async () => {
    const { owner, orgId } = await setup();
    const admin = await signUp("admin@example.com");
    await join(orgId, admin.id, "admin");

    const responses = await Promise.all(
      [owner, admin, owner, admin].map((api) =>
        api.invite(orgId, "new@example.com"),
      ),
    );

    expect(responses.map(({ status }) => status).toSorted()).toEqual([
      200, 400, 400, 400,
    ]);
    for (const { status, body } of responses) {
      if (status !== 200) {
        expect(body.code).toBe("USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION");
      }
    }
    expect(await statuses()).toEqual(["pending"]);
  });
});

describe("inviting again", () => {
  it.each([{ resend: false }, { resend: true }])(
    "replaces an expired invitation (%o)",
    async (extra) => {
      const { owner, invitee, orgId } = await setup();
      const old = await owner.invite(orgId, invitee.email);
      await expire(old.body.id);

      const renewed = await owner.invite(orgId, invitee.email, extra);

      expect(renewed.status).toBe(200);
      expect(renewed.body.id).not.toBe(old.body.id);
      expect(await statuses()).toEqual(["canceled", "pending"]);
    },
  );

  it.each(["cancel", "reject"])("works after a %s", async (action) => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    const actor = action === "cancel" ? owner : invitee;
    const response = await actor.request(
      `/auth/organization/${action}-invitation`,
      { invitationId: body.id },
    );
    expect(response.status).toBe(200);

    expect((await owner.invite(orgId, invitee.email)).status).toBe(200);
    expect(await statuses()).toEqual([`${action}ed`, "pending"]);
  });

  it("works after the member left, but not before", async () => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    const accept = (invitationId: string) =>
      invitee.request("/auth/organization/accept-invitation", { invitationId });
    expect((await accept(body.id)).status).toBe(200);

    expect((await owner.invite(orgId, invitee.email)).body.code).toBe(
      "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION",
    );

    await invitee.request("/auth/organization/leave", {
      organizationId: orgId,
    });
    const again = await owner.invite(orgId, invitee.email);
    expect(again.status).toBe(200);
    expect((await accept(again.body.id)).status).toBe(200);
  });

  it.each(["cancel", "reject"])(
    "refuses to resend after a %s",
    async (action) => {
      const { owner, invitee, orgId } = await setup();
      const { body } = await owner.invite(orgId, invitee.email);
      const actor = action === "cancel" ? owner : invitee;
      await actor.request(`/auth/organization/${action}-invitation`, {
        invitationId: body.id,
      });

      expect(
        await owner.invite(orgId, invitee.email, { resend: true }),
      ).toMatchObject({ status: 400, body: { code: "INVITATION_NOT_FOUND" } });
      expect(await statuses()).toEqual([`${action}ed`]);
      expect(sendInvitationEmail).toHaveBeenCalledTimes(1);
    },
  );

  it("names the original inviter when someone else resends", async () => {
    const { owner, invitee, orgId } = await setup();
    const admin = await signUp("admin@example.com");
    await join(orgId, admin.id, "admin");
    const { body } = await owner.invite(orgId, invitee.email);

    const resent = await admin.invite(orgId, invitee.email, { resend: true });
    expect(resent.status).toBe(200);
    expect(sendInvitationEmail).toHaveBeenCalledTimes(2);

    const page = await invitee.request(
      `/auth/organization/get-invitation?id=${body.id}`,
    );
    expect(page.body).toMatchObject({ inviterEmail: owner.email });
    expect(sendInvitationEmail).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        invitationId: body.id,
        inviterEmail: owner.email,
      }),
    );
  });

  // Better Auth checks its limit late. An invitation given up before that would
  // be gone from the list, with nothing in its place.
  it("keeps an expired invitation that cannot be replaced yet", async () => {
    const { owner, invitee, orgId } = await setup();
    const live = await db
      .insert(invitation)
      .values(
        Array.from({ length: 100 }, (_, i) => ({
          organizationId: orgId,
          inviterId: owner.id,
          email: `${i}@example.com`,
          role: "member",
          expiresAt: new Date(Date.now() + 3_600_000),
        })),
      )
      .returning();
    const [old] = await db
      .insert(invitation)
      .values({ ...live[0], id: undefined, email: invitee.email })
      .returning();
    await expire(old.id);
    const resend = () => owner.invite(orgId, invitee.email, { resend: true });

    expect((await resend()).body.code).toBe("INVITATION_LIMIT_REACHED");
    expect(
      await db.query.invitation.findFirst({
        where: (i, { eq }) => eq(i.id, old.id),
      }),
    ).toMatchObject({ status: "pending" });

    await owner.request("/auth/organization/cancel-invitation", {
      invitationId: live[0].id,
    });
    expect((await resend()).status).toBe(200);
  });

  // Better Auth keeps the inviter on a resend, and refuses to show an
  // invitation whose inviter has left.
  it("replaces an invitation whose inviter has left", async () => {
    const { owner, invitee, orgId } = await setup();
    const admin = await signUp("admin@example.com");
    await join(orgId, admin.id, "admin");
    const old = await admin.invite(orgId, invitee.email);
    await db.delete(member).where(eq(member.userId, admin.id));

    const accept = (invitationId: string) =>
      invitee.request("/auth/organization/accept-invitation", { invitationId });
    expect((await accept(old.body.id)).status).toBe(400);
    expect(await owner.listPending(orgId)).toMatchObject({
      invitations: [{ id: old.body.id, isUsable: false }],
    });

    const resent = await owner.invite(orgId, invitee.email, { resend: true });
    expect((await accept(resent.body.id)).status).toBe(200);
  });
});

describe("answering", () => {
  it("joins as a member and makes the organization active", async () => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    const invitationId = body.id;

    const accept = () =>
      invitee.request("/auth/organization/accept-invitation", { invitationId });
    expect((await accept()).status).toBe(200);

    const { body: session } = await invitee.request("/auth/get-session");
    expect(session.session.activeOrganizationId).toBe(orgId);
    expect(
      await db.query.member.findFirst({
        where: (m, { eq }) => eq(m.userId, invitee.id),
      }),
    ).toMatchObject({ organizationId: orgId, role: "member" });

    expect((await accept()).body.code).toBe("INVITATION_NOT_FOUND");
  });

  it("refuses another account, an unverified address and an expired invitation", async () => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    const other = await signUp("other@example.com");
    const codes = async (api: ReturnType<typeof client>) => [
      (await api.request(`/auth/organization/get-invitation?id=${body.id}`))
        .body.code,
      (
        await api.request("/auth/organization/accept-invitation", {
          invitationId: body.id,
        })
      ).body.code,
      (
        await api.request("/auth/organization/reject-invitation", {
          invitationId: body.id,
        })
      ).body.code,
    ];

    // The invitation page tells these apart by the first code
    expect(await codes(other)).toEqual([
      "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
      "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
      "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
    ]);
    await db
      .update(user)
      .set({ emailVerified: false })
      .where(eq(user.id, invitee.id));
    expect(await codes(invitee)).toEqual([
      "EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION",
      "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION",
      "EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION",
    ]);
    await db.update(user).set({ emailVerified: true });
    await expire(body.id);
    expect(await codes(invitee)).toEqual([
      "INVITATION_NOT_FOUND",
      "INVITATION_NOT_FOUND",
      undefined, // Declining an expired one is harmless
    ]);
    expect(await db.select().from(member)).toHaveLength(1);
  });

  it("refuses an invitation that grants another role", async () => {
    const { owner, invitee, orgId } = await setup();
    const [{ id: invitationId }] = await db
      .insert(invitation)
      .values({
        organizationId: orgId,
        inviterId: owner.id,
        email: invitee.email,
        role: "admin",
        expiresAt: new Date(Date.now() + 3_600_000),
      })
      .returning();

    const { status } = await invitee.request(
      "/auth/organization/accept-invitation",
      { invitationId },
    );
    expect(status).toBe(400);
  });

  // Better Auth writes both statuses without looking at the current one.
  it.each(["cancel", "reject"])(
    "does not let a %s overwrite an acceptance",
    async (action) => {
      const { owner, invitee, orgId } = await setup();
      const { body } = await owner.invite(orgId, invitee.email);
      const actor = action === "cancel" ? owner : invitee;
      const responses = await Promise.all([
        invitee.request("/auth/organization/accept-invitation", {
          invitationId: body.id,
        }),
        actor.request(`/auth/organization/${action}-invitation`, {
          invitationId: body.id,
        }),
      ]);

      expect(responses.map(({ status }) => status).toSorted()).toEqual([
        200, 400,
      ]);
      const members = await db.select().from(member);
      const accepted = responses[0].status === 200;
      expect(await statuses()).toEqual([accepted ? "accepted" : `${action}ed`]);
      expect(members).toHaveLength(accepted ? 2 : 1);
    },
  );
});

// Requests cannot be paused between the plugin's read and its write, so this
// calls the hooks with what the plugin would have read.
it.each(["beforeCancelInvitation", "beforeRejectInvitation"] as const)(
  "%s refuses an invitation accepted since it was read",
  async (name) => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    const read = await db.query.invitation.findFirst();
    await invitee.request("/auth/organization/accept-invitation", {
      invitationId: body.id,
    });

    const hooks = invitationHooks(db, { enforcePlanLimits: false });
    const hook = hooks[name] as (data: object) => Promise<void>;
    await expect(hook({ invitation: read })).rejects.toThrow(
      "Invitation not found",
    );
    expect(await statuses()).toEqual(["accepted"]);
  },
);

describe("removing a member", () => {
  it("cancels their pending invitation, and nobody else's", async () => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    await owner.invite(orgId, "new@example.com");
    const other = await signUp("other@example.com");
    const otherOrgId = await createOrganization("other");
    await join(otherOrgId, other.id, "owner");
    await other.invite(otherOrgId, invitee.email);
    // As if created while they accepted an earlier one
    await join(orgId, invitee.id, "member");
    const accept = () =>
      invitee.request("/auth/organization/accept-invitation", {
        invitationId: body.id,
      });
    expect((await accept()).body.code).toBe(
      "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION",
    );

    const removed = await owner.request("/auth/organization/remove-member", {
      memberIdOrEmail: invitee.email,
      organizationId: orgId,
    });
    expect(removed.status).toBe(200);
    expect(await statuses()).toEqual(["canceled", "pending", "pending"]);
    expect((await accept()).body.code).toBe("INVITATION_NOT_FOUND");
  });

  // Accepting claims the invitation before it adds the member, and on a failure
  // the plugin puts back one that is still accepted.
  it("cancels an accepted invitation too, so that a failing acceptance cannot revive it", async () => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    await invitee.request("/auth/organization/accept-invitation", {
      invitationId: body.id,
    });
    await owner.request("/auth/organization/remove-member", {
      memberIdOrEmail: invitee.email,
      organizationId: orgId,
    });
    expect(await statuses()).toEqual(["canceled"]);

    const again = await owner.invite(orgId, invitee.email);
    expect(again.status).toBe(200);
    expect(
      (
        await invitee.request("/auth/organization/accept-invitation", {
          invitationId: again.body.id,
        })
      ).status,
    ).toBe(200);
  });

  // A rejoin is a new membership, so it would otherwise revive an invitation they
  // sent before leaving.
  it("refuses an invitation the inviter sent before leaving, after they rejoin", async () => {
    const { owner, invitee, orgId } = await setup();
    const admin = await signUp("admin@example.com");
    await join(orgId, admin.id, "admin");
    const { body } = await admin.invite(orgId, invitee.email);
    await owner.request("/auth/organization/remove-member", {
      memberIdOrEmail: admin.email,
      organizationId: orgId,
    });
    await join(orgId, admin.id, "member");

    const accept = await invitee.request(
      "/auth/organization/accept-invitation",
      {
        invitationId: body.id,
      },
    );
    expect(accept.body.code).toBe("INVITATION_NOT_FOUND");
    expect(await statusesFor(orgId, invitee.email)).toEqual(["pending"]);
    // Replaces the unusable one, which would otherwise block a new invitation
    expect((await owner.invite(orgId, invitee.email)).status).toBe(200);
  });
});

const statusesFor = async (organizationId: string, email: string) =>
  (
    await db
      .select({ status: invitation.status })
      .from(invitation)
      .where(
        and(
          eq(invitation.organizationId, organizationId),
          eq(invitation.email, email),
        ),
      )
  ).map((row) => row.status);

const memberIdOf = async (organizationId: string, userId: string) => {
  const [row] = await db
    .select({ id: member.id })
    .from(member)
    .where(
      and(eq(member.organizationId, organizationId), eq(member.userId, userId)),
    );
  return row.id;
};

const insertPendingInvitation = (
  organizationId: string,
  inviterId: string,
  email: string,
) =>
  db.insert(invitation).values({
    organizationId,
    inviterId,
    email,
    role: "member",
    expiresAt: new Date(Date.now() + 3_600_000),
  });

describe("leaving", () => {
  it("cancels the leaver's own invitations, and nobody else's", async () => {
    const { owner, invitee, orgId } = await setup();
    const otherOrgId = await createOrganization("other");
    await join(orgId, invitee.id, "member");
    // As if created while they accepted an earlier one
    await insertPendingInvitation(orgId, owner.id, invitee.email);
    await insertPendingInvitation(otherOrgId, owner.id, invitee.email);
    await insertPendingInvitation(orgId, owner.id, "new@example.com");

    const left = await invitee.request("/auth/organization/leave", {
      organizationId: orgId,
    });

    expect(left.status).toBe(200);
    expect(await statusesFor(orgId, invitee.email)).toEqual(["canceled"]);
    expect(await statusesFor(otherOrgId, invitee.email)).toEqual(["pending"]);
    expect(await statusesFor(orgId, "new@example.com")).toEqual(["pending"]);
  });

  it("refuses an invitation the leaver sent, after they rejoin", async () => {
    const { invitee, orgId } = await setup();
    await join(orgId, invitee.id, "member");
    const sent = await signUp("sent@example.com");
    await insertPendingInvitation(orgId, invitee.id, sent.email);
    const [{ id }] = await db
      .select({ id: invitation.id })
      .from(invitation)
      .where(eq(invitation.email, sent.email));

    await invitee.request("/auth/organization/leave", {
      organizationId: orgId,
    });
    await join(orgId, invitee.id, "member");

    const accept = await sent.request("/auth/organization/accept-invitation", {
      invitationId: id,
    });
    expect(accept.body.code).toBe("INVITATION_NOT_FOUND");
  });

  // Accepting claims the invitation first, and a failed activation restores it to
  // pending. Leaving cancels it, so the restore finds it canceled.
  it("cancels an accepted invitation when leaving, so that a failing acceptance cannot revive it", async () => {
    const { owner, invitee, orgId } = await setup();
    await join(orgId, invitee.id, "member");
    await db.insert(invitation).values({
      organizationId: orgId,
      inviterId: owner.id,
      email: invitee.email,
      role: "member",
      status: "accepted",
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    expect(
      (
        await invitee.request("/auth/organization/leave", {
          organizationId: orgId,
        })
      ).status,
    ).toBe(200);
    expect(await statusesFor(orgId, invitee.email)).toEqual(["canceled"]);
  });

  // Anyone can sign up with an address they don't own.
  it("refuses a leave whose session cannot be read, then cancels on the retry", async () => {
    const { owner, invitee, orgId } = await setup();
    await join(orgId, invitee.id, "member");
    await insertPendingInvitation(orgId, owner.id, invitee.email);

    sessionReads.failNext = true;
    const failed = await invitee.request("/auth/organization/leave", {
      organizationId: orgId,
    });

    expect(failed.status).toBe(401);
    expect(await memberIdOf(orgId, invitee.id)).toEqual(expect.any(String));
    expect(await statusesFor(orgId, invitee.email)).toEqual(["pending"]);

    const left = await invitee.request("/auth/organization/leave", {
      organizationId: orgId,
    });

    expect(left.status).toBe(200);
    expect(await statusesFor(orgId, invitee.email)).toEqual(["canceled"]);
  });

  it("does not let someone outside the organization cancel an invitation", async () => {
    const { owner, invitee, orgId } = await setup();
    await owner.invite(orgId, invitee.email);

    const left = await invitee.request("/auth/organization/leave", {
      organizationId: orgId,
    });

    expect(left.status).toBe(400);
    expect(await statusesFor(orgId, invitee.email)).toEqual(["pending"]);
  });

  it("refuses the last owner to leave or demote themselves", async () => {
    const { owner, orgId } = await setup();
    const ownerMember = await memberIdOf(orgId, owner.id);

    const leave = await owner.request("/auth/organization/leave", {
      organizationId: orgId,
    });
    expect(leave).toMatchObject({
      status: 400,
      body: { code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER" },
    });

    const demote = await owner.request(
      "/auth/organization/update-member-role",
      {
        memberId: ownerMember,
        role: "admin",
        organizationId: orgId,
      },
    );
    expect(demote).toMatchObject({
      status: 400,
      body: { code: "YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER" },
    });
  });
});

describe("changing roles", () => {
  it("refuses a comma-separated list of roles, which the plugin would store", async () => {
    const { owner, orgId } = await setup();
    const admin = await signUp("admin@example.com");
    await join(orgId, admin.id, "member");

    const response = await owner.request(
      "/auth/organization/update-member-role",
      {
        memberId: await memberIdOf(orgId, admin.id),
        role: "admin,member",
        organizationId: orgId,
      },
    );

    expect(response.status).toBe(400);
    const roles = await db
      .select({ role: member.role })
      .from(member)
      .where(eq(member.userId, admin.id));
    expect(roles).toEqual([{ role: "member" }]);
  });
});

describe("listing", () => {
  it("shows managers what is pending, and members nothing", async () => {
    const { owner, invitee, orgId } = await setup();
    const other = await signUp("other@example.com");
    await join(orgId, invitee.id, "member");
    const past = await owner.invite(orgId, "past@example.com");
    await owner.request("/auth/organization/cancel-invitation", {
      invitationId: past.body.id,
    });
    const expired = await owner.invite(orgId, "expired@example.com");
    await expire(expired.body.id);
    // In its last minute, which a new invite would replace already
    const live = await owner.invite(orgId, "live@example.com");
    await db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() + 30_000) })
      .where(eq(invitation.id, live.body.id));

    const otherOrgId = await createOrganization("other");
    await join(otherOrgId, other.id, "owner");
    await other.invite(otherOrgId, "live@example.com");

    expect(await owner.listPending(orgId)).toMatchObject({
      canManage: true,
      invitations: [
        { email: "live@example.com", isUsable: true },
        { email: "expired@example.com", isUsable: false },
      ],
    });
    expect(await invitee.listPending(orgId)).toEqual({
      canManage: false,
      invitations: [],
    });
    expect(await other.listPending(orgId)).toBe("FORBIDDEN");

    // The plugin's own reads
    const query = `?organizationId=${orgId}`;
    const list = await invitee.request(
      `/auth/organization/list-invitations${query}`,
    );
    expect(list.status).toBe(403);
    const full = await invitee.request(
      `/auth/organization/get-full-organization${query}`,
    );
    expect(full.body).toMatchObject({ id: orgId, invitations: [] });
  });

  it("refuses to let a member cancel", async () => {
    const { owner, invitee, orgId } = await setup();
    await join(orgId, invitee.id, "member");
    const { body } = await owner.invite(orgId, "new@example.com");

    const { status } = await invitee.request(
      "/auth/organization/cancel-invitation",
      { invitationId: body.id },
    );
    expect(status).toBe(403);
    expect(await statuses()).toEqual(["pending"]);
  });
});

describe("limits", () => {
  const counts = async () =>
    Object.fromEntries(
      (await db.select().from(emailLimit)).map(({ key, count }) => [
        key,
        count,
      ]),
    );

  it("caps invitations and resends to one address, and leaves its sign-in codes alone", async () => {
    const { owner, invitee, orgId } = await setup({ ENVIRONMENT: "staging" });

    for (let i = 0; i < EMAIL_LIMITS["invite-to"]; i++) {
      const { status } = await owner.invite(orgId, invitee.email, {
        resend: i > 0,
      });
      expect(status).toBe(200);
    }
    const refused = await owner.invite(orgId, "INVITEE@example.com", {
      resend: true,
    });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(sendInvitationEmail).toHaveBeenCalledTimes(
      EMAIL_LIMITS["invite-to"],
    );
    expect((await owner.invite(orgId, "new@example.com")).status).toBe(200);

    for (let i = 0; i < EMAIL_LIMITS.auth; i++) {
      const { status } = await invitee.request(
        "/auth/email-otp/send-verification-otp",
        { email: invitee.email, type: "sign-in" },
      );
      expect(status).toBe(200);
    }
  });

  it("caps a sender across organizations, without using up the recipient's limit", async () => {
    const { owner, orgId } = await setup({ ENVIRONMENT: "staging" });
    const otherOrgId = await createOrganization("other");
    await join(otherOrgId, owner.id, "owner");
    await db.insert(emailLimit).values({
      key: `invite-from:${owner.id}`,
      count: EMAIL_LIMITS["invite-from"] - 1,
      windowStart: sql`now()`,
    });

    expect((await owner.invite(orgId, "a@example.com")).status).toBe(200);
    expect((await owner.invite(otherOrgId, "b@example.com")).status).toBe(429);
    expect(Object.keys(await counts()).toSorted()).toEqual([
      `invite-from:${owner.id}`,
      "invite-to:a@example.com",
    ]);
  });

  it("does not count malformed input", async () => {
    const { owner, orgId } = await setup({ ENVIRONMENT: "staging" });
    for (const email of ["nope", `${"a".repeat(250)}@example.com`]) {
      expect((await owner.invite(orgId, email)).status).toBe(400);
    }
    expect(await counts()).toEqual({});
  });
});

describe("plan member limits", () => {
  const FULL = {
    status: 403,
    body: { code: "ORGANIZATION_MEMBERSHIP_LIMIT_REACHED" },
  };

  /** An organization on Starter, with billing on. */
  async function setupStarter(overrides?: Partial<AuthEnv>) {
    const context = await setup({ ...billingEnv, ...overrides });
    await db.insert(subscription).values({
      referenceId: context.orgId,
      plan: "starter",
      status: "active",
    });
    return context;
  }

  /** Adds members who never sign in. */
  async function addMembers(orgId: string, count: number) {
    for (let i = 0; i < count; i++) {
      const email = `member-${i}@example.com`;
      const [{ id }] = await db
        .insert(user)
        .values({ name: email, email })
        .returning();
      await join(orgId, id, "member");
    }
  }

  /** Adds members to an organization of one, up to the plan's limit less `placesLeft`. */
  const fill = (orgId: string, plan: PlanName, placesLeft = 0) =>
    addMembers(orgId, planLimits[plan].members - 1 - placesLeft);

  const accept = (
    api: Pick<ReturnType<typeof client>, "request">,
    invitationId: string,
  ) => api.request("/auth/organization/accept-invitation", { invitationId });

  it("refuses an invite on a full free plan", async () => {
    const { owner, orgId } = await setup(billingEnv);
    await fill(orgId, "free");
    const refused = await owner.invite(orgId, "new@example.com");
    expect(refused).toMatchObject(FULL);
    expect(refused.body.message).toContain(
      `member limit is ${planLimits.free.members},`,
    );
    expect(await statuses()).toEqual([]);
  });

  it("counts usable pending invitations, but not one being resent", async () => {
    const { owner, orgId } = await setupStarter();
    await fill(orgId, "starter", 2);
    await owner.invite(orgId, "a@example.com");
    const last = await owner.invite(orgId, "b@example.com");
    expect(last.status).toBe(200);

    expect(await owner.invite(orgId, "c@example.com")).toMatchObject(FULL);
    // Its place is its own
    expect(
      await owner.invite(orgId, "B@example.com", { resend: true }),
    ).toMatchObject({ status: 200, body: { id: last.body.id } });
    // As without a limit
    expect(await owner.invite(orgId, "b@example.com")).toMatchObject({
      status: 400,
      body: { code: "USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION" },
    });

    await owner.request("/auth/organization/cancel-invitation", {
      invitationId: last.body.id,
    });
    expect((await owner.invite(orgId, "c@example.com")).status).toBe(200);
  });

  it("frees the place of an expired invitation, and takes one to replace it", async () => {
    const { owner, orgId } = await setupStarter();
    await fill(orgId, "starter", 1);
    const { body } = await owner.invite(orgId, "a@example.com");
    await expire(body.id);

    const replaced = await owner.invite(orgId, "a@example.com", {
      resend: true,
    });
    expect(replaced.status).toBe(200);
    expect(await owner.invite(orgId, "b@example.com")).toMatchObject(FULL);

    // Someone else has the place now, so the expired one cannot be renewed
    await expire(replaced.body.id);
    expect((await owner.invite(orgId, "b@example.com")).status).toBe(200);
    expect(
      await owner.invite(orgId, "a@example.com", { resend: true }),
    ).toMatchObject(FULL);
  });

  it("counts neither another organization's places nor an invitation whose inviter has left", async () => {
    const { owner, orgId } = await setupStarter();
    const former = await signUp("former@example.com");
    const otherOrgId = await createOrganization("other");
    await fill(orgId, "starter", 1);
    await join(otherOrgId, owner.id, "owner"); // Or the invitation is not usable
    await insertPendingInvitation(otherOrgId, owner.id, "a@example.com");
    await insertPendingInvitation(orgId, former.id, "c@example.com");
    expect((await owner.invite(orgId, "b@example.com")).status).toBe(200);
  });

  it("refuses to accept into a full organization, and keeps the invitation", async () => {
    const { owner, invitee, orgId } = await setupStarter();
    const { body } = await owner.invite(orgId, invitee.email);
    // Holds a place against invites, but not against accepting
    await owner.invite(orgId, "other@example.com");
    await fill(orgId, "starter");

    const refused = await accept(invitee, body.id);
    expect(refused).toMatchObject(FULL);
    // Nothing about the plan, which is not the recipient's to know
    expect(refused.body.message).not.toMatch(/plan|\d/);
    expect(await statuses()).toEqual(["pending", "pending"]);

    await db
      .delete(member)
      .where(
        eq(
          member.userId,
          db
            .select({ id: user.id })
            .from(user)
            .where(eq(user.email, "member-0@example.com")),
        ),
      );
    // Room to join, but both invitations hold a place, one more than there is
    expect(
      await owner.invite(orgId, invitee.email, { resend: true }),
    ).toMatchObject(FULL);
    expect((await accept(invitee, body.id)).status).toBe(200);
  });

  it("tells a member and the holder of an unusable invitation the real reason", async () => {
    const { owner, invitee, orgId } = await setupStarter();
    const { body } = await owner.invite(orgId, invitee.email);
    await fill(orgId, "starter");
    await db.update(invitation).set({ role: "admin" });
    expect((await accept(invitee, body.id)).body.code).toBe(
      "INVITATION_NOT_FOUND",
    );
    await db.update(invitation).set({ role: "member" });
    await join(orgId, invitee.id, "member");
    expect((await accept(invitee, body.id)).body.code).toBe(
      "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION",
    );
  });

  it("removes nobody after a downgrade, and adds nobody", async () => {
    const { owner, invitee, orgId } = await setupStarter();
    await fill(orgId, "starter", 1);
    const { body } = await owner.invite(orgId, invitee.email);
    await db.update(subscription).set({ status: "canceled" });

    expect(await owner.listPending(orgId)).toMatchObject({
      invitations: [{ id: body.id, isUsable: true }],
    });
    expect(await db.$count(member)).toBe(planLimits.starter.members - 1);
    expect(await accept(invitee, body.id)).toMatchObject(FULL);
    // Over the limit, so not even its own place is there to keep
    expect(
      await owner.invite(orgId, invitee.email, { resend: true }),
    ).toMatchObject(FULL);
  });

  it("refuses before the email limits are charged", async () => {
    const { owner, orgId } = await setupStarter({ ENVIRONMENT: "staging" });
    await fill(orgId, "starter");
    expect(await owner.invite(orgId, "new@example.com")).toMatchObject(FULL);
    expect(await db.select().from(emailLimit)).toEqual([]);
  });

  it("does not tell an outsider or a plain member that it is full", async () => {
    const { invitee, orgId } = await setupStarter();
    await fill(orgId, "starter");
    const refusal = {
      status: 403,
      body: {
        code: "YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION",
      },
    };
    expect(await invitee.invite(orgId, "new@example.com")).toMatchObject(
      refusal,
    );
    await join(orgId, invitee.id, "member");
    expect(await invitee.invite(orgId, "new@example.com")).toMatchObject(
      refusal,
    );
  });

  it("without billing, applies no plan but stops at MAX_MEMBERS, all of them listed", async () => {
    const { owner, invitee, orgId } = await setup();
    await addMembers(orgId, MAX_MEMBERS - 2);
    const { body } = await owner.invite(orgId, invitee.email);
    const other = await signUp("other@example.com");
    const { body: otherBody } = await owner.invite(orgId, other.email);

    expect((await accept(invitee, body.id)).status).toBe(200);
    expect(await accept(other, otherBody.id)).toMatchObject(FULL);

    // The Members page relies on the plugin's default page size
    const { body: roster } = await owner.request(
      `/auth/organization/list-members?organizationId=${orgId}`,
    );
    expect(roster.members).toHaveLength(MAX_MEMBERS);
  });
});

describe("received invitations", () => {
  const listReceived = async (api: ReturnType<typeof client>) =>
    (await api.request("/trpc/invitation.listReceived")).body.result?.data;

  it("lists invitations newest first while the inviter belongs to each organization", async () => {
    const { owner, invitee, orgId } = await setup();
    const otherOrgId = await createOrganization("globex");
    await join(otherOrgId, owner.id, "owner");
    const first = await owner.invite(orgId, "Invitee@Example.com");
    const second = await owner.invite(otherOrgId, invitee.email);
    await owner.invite(orgId, "someone-else@example.com");

    expect(await listReceived(invitee)).toEqual([
      {
        id: second.body.id,
        organizationId: otherOrgId,
        organizationName: "globex",
        organizationSlug: "globex",
      },
      {
        id: first.body.id,
        organizationId: orgId,
        organizationName: "acme",
        organizationSlug: "acme",
      },
    ]);

    // The inviter leaves Acme but stays in Globex.
    await db
      .delete(member)
      .where(
        and(eq(member.userId, owner.id), eq(member.organizationId, orgId)),
      );

    expect(await listReceived(invitee)).toMatchObject([{ id: second.body.id }]);
  });

  it("leaves out what the caller cannot accept", async () => {
    const { owner, invitee, orgId } = await setup();
    const { body } = await owner.invite(orgId, invitee.email);
    const alter = (values: Partial<typeof invitation.$inferInsert>) =>
      db.update(invitation).set(values).where(eq(invitation.id, body.id));
    const usable = {
      status: "pending",
      role: "member",
      expiresAt: new Date(Date.now() + 3_600_000),
    };

    for (const unusable of [
      { expiresAt: new Date(Date.now() - 1000) },
      { status: "canceled" },
      { status: "rejected" },
      { role: "admin" },
    ]) {
      await alter({ ...usable, ...unusable });
      expect(await listReceived(invitee)).toEqual([]);
    }
    await alter(usable);
    expect(await listReceived(invitee)).toHaveLength(1);

    await db.delete(member).where(eq(member.userId, owner.id));
    expect(await listReceived(invitee)).toEqual([]); // The inviter has left
  });

  it("leaves out organizations the caller is in", async () => {
    const { owner, invitee, orgId } = await setup();
    await owner.invite(orgId, invitee.email);
    await join(orgId, invitee.id, "member");
    expect(await listReceived(invitee)).toEqual([]);
  });

  it("does not show invitations to an address the caller has not proven", async () => {
    const { owner, orgId } = await setup();
    const impostor = await signUp("new@example.com", { verified: false });
    await owner.invite(orgId, impostor.email);
    expect(await listReceived(impostor)).toEqual([]);
  });
});
