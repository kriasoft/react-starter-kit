import { member, organization, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import type { TRPCContext } from "./context";
import { createCallerFactory, organizationProcedure, router } from "./trpc";

const testRouter = router({
  scope: organizationProcedure.query(({ ctx }) => ({
    organizationId: ctx.organizationId,
    memberRole: ctx.memberRole,
  })),

  // Stands in for a later `.input()` that rewrites the organization ID. The
  // write must still go to the organization the membership check passed for.
  renameWithRewrittenId: organizationProcedure
    .input(
      z.object({
        organizationId: z.string().transform(() => "org_victim"),
        name: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(organization)
        .set({ name: input.name })
        .where(eq(organization.id, ctx.organizationId));
      return { inputOrganizationId: input.organizationId };
    }),
});

const createCaller = createCallerFactory(testRouter);

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

async function insertUser(email = "test@example.com") {
  const [row] = await db
    .insert(user)
    .values({ name: "Test User", email, emailVerified: true })
    .returning();

  return row.id;
}

async function insertOrganization(slug: string, id?: string) {
  const [row] = await db
    .insert(organization)
    .values({ id, name: slug, slug })
    .returning();

  return row.id;
}

function testCtx(userId: string) {
  const ctx: TRPCContext = {
    req: new Request("http://localhost"),
    info: {} as TRPCContext["info"],
    session: {
      id: "ses_test",
      createdAt: new Date(),
      updatedAt: new Date(),
      userId,
      expiresAt: new Date(Date.now() + 60_000),
      token: "token",
    },
    user: {
      id: userId,
      createdAt: new Date(),
      updatedAt: new Date(),
      email: "test@example.com",
      emailVerified: true,
      name: "Test User",
    },
    db,
    env: {} as TRPCContext["env"],
  };

  return ctx;
}

describe("organizationProcedure", () => {
  // A session outlives its membership, so the lookup must run on every call,
  // not once per caller.
  it("refuses a caller whose membership was removed", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });
    const caller = createCaller(testCtx(userId));

    await expect(caller.scope({ organizationId: orgId })).resolves.toEqual({
      organizationId: orgId,
      memberRole: "owner",
    });

    await db.delete(member).where(eq(member.userId, userId));

    await expect(caller.scope({ organizationId: orgId })).rejects.toMatchObject(
      { code: "FORBIDDEN" },
    );
  });

  it("writes to the checked organization when a later input rewrites the ID", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    await insertOrganization("globex", "org_victim");
    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });

    // The handler saw the rewritten ID, so the transform really ran.
    await expect(
      createCaller(testCtx(userId)).renameWithRewrittenId({
        organizationId: orgId,
        name: "Renamed",
      }),
    ).resolves.toEqual({ inputOrganizationId: "org_victim" });

    const acme = await db.query.organization.findFirst({
      where: eq(organization.id, orgId),
    });
    const victim = await db.query.organization.findFirst({
      where: eq(organization.id, "org_victim"),
    });
    expect(acme?.name).toBe("Renamed");
    expect(victim?.name).toBe("globex");
  });

  // A batch runs several calls on one request. Each call's checked context must
  // stay its own, and a refused call must not affect the others.
  it("answers each call in one batch with its own role", async () => {
    const userId = await insertUser();
    const ownedId = await insertOrganization("acme");
    const joinedId = await insertOrganization("globex");
    const strangerId = await insertOrganization("initech");
    await db.insert(member).values([
      { userId, organizationId: ownedId, role: "owner" },
      { userId, organizationId: joinedId, role: "member" },
    ]);

    const input = {
      0: { organizationId: ownedId },
      1: { organizationId: joinedId },
      2: { organizationId: strangerId },
    };
    const response = await fetchRequestHandler({
      req: new Request(
        `https://example.com/trpc/scope,scope,scope?batch=1&input=${encodeURIComponent(JSON.stringify(input))}`,
      ),
      router: testRouter,
      endpoint: "/trpc",
      createContext: () => testCtx(userId),
    });

    expect(await response.json()).toMatchObject([
      { result: { data: { organizationId: ownedId, memberRole: "owner" } } },
      { result: { data: { organizationId: joinedId, memberRole: "member" } } },
      { error: { data: { code: "FORBIDDEN" } } },
    ]);
  });
});
