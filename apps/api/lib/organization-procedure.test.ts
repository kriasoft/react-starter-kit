import { member, organization, user } from "@repo/db";
import { createTestDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import type { TRPCContext } from "./context";
import { createCallerFactory, organizationProcedure, router } from "./trpc";

const testRouter = router({
  read: organizationProcedure.query(({ ctx }) => ({
    organizationId: ctx.organizationId,
    role: ctx.role,
  })),

  rename: organizationProcedure
    .input(z.object({ name: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      ctx.db
        .update(organization)
        .set({ name: input.name })
        .where(eq(organization.id, ctx.organizationId)),
    ),

  // Stands in for a later `.input()` that rewrites the organization ID. The
  // write must still go to the organization the membership check passed for.
  renameElsewhere: organizationProcedure
    .input(
      z.object({
        organizationId: z.string().transform(() => "org_victim"),
        name: z.string().min(1),
      }),
    )
    .mutation(({ ctx, input }) =>
      ctx.db
        .update(organization)
        .set({ name: input.name })
        .where(eq(organization.id, ctx.organizationId)),
    ),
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
  it("passes the checked organization and role to the handler", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "admin" });

    await expect(
      createCaller(testCtx(userId)).read({ organizationId: orgId }),
    ).resolves.toEqual({ organizationId: orgId, role: "admin" });
  });

  it("refuses a non-member", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");

    await expect(
      createCaller(testCtx(userId)).read({ organizationId: orgId }),
    ).rejects.toThrow("Not a member of this organization");
  });

  it("scopes a mutation to the checked organization", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });

    await createCaller(testCtx(userId)).rename({
      organizationId: orgId,
      name: "Acme Inc",
    });

    const row = await db.query.organization.findFirst({
      where: eq(organization.id, orgId),
    });
    expect(row?.name).toBe("Acme Inc");
  });

  it("writes to the checked organization when a later input rewrites the ID", async () => {
    const userId = await insertUser();
    const orgId = await insertOrganization("acme");
    await insertOrganization("globex", "org_victim");
    await db
      .insert(member)
      .values({ userId, organizationId: orgId, role: "owner" });

    await createCaller(testCtx(userId)).renameElsewhere({
      organizationId: orgId,
      name: "Renamed",
    });

    const acme = await db.query.organization.findFirst({
      where: eq(organization.id, orgId),
    });
    const victim = await db.query.organization.findFirst({
      where: eq(organization.id, "org_victim"),
    });
    expect(acme?.name).toBe("Renamed");
    expect(victim?.name).toBe("globex");
  });

  it("gives a user the role of each organization separately", async () => {
    const userId = await insertUser();
    const ownedId = await insertOrganization("acme");
    const joinedId = await insertOrganization("globex");
    await db.insert(member).values([
      { userId, organizationId: ownedId, role: "owner" },
      { userId, organizationId: joinedId, role: "member" },
    ]);

    const caller = createCaller(testCtx(userId));
    await expect(caller.read({ organizationId: ownedId })).resolves.toEqual({
      organizationId: ownedId,
      role: "owner",
    });
    await expect(caller.read({ organizationId: joinedId })).resolves.toEqual({
      organizationId: joinedId,
      role: "member",
    });
  });
});
