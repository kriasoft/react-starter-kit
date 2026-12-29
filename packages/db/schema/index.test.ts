/**
 * @file The guarantees the schema makes to the code above it.
 *
 * Cascades and composite uniques live in generated SQL, so nothing in
 * TypeScript notices when a regenerated migration drops one. These assert them
 * against the migrated PGlite database, where the constraint either exists or
 * does not.
 */

import { createTestDatabase } from "@repo/db/testing";
import { eq, is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  account,
  invitation,
  member,
  oauthClient,
  oauthConsent,
  organization,
  passkey,
  session,
  subscription,
  user,
} from "./index";
import * as schema from "./index";

const { db, reset, close } = await createTestDatabase();

afterAll(close);
beforeEach(reset);

async function insertUser(email = "test@example.com") {
  const [row] = await db
    .insert(user)
    .values({ name: "Test User", email, emailVerified: true })
    .returning();

  return row;
}

async function insertOrganization(slug = "acme") {
  const [row] = await db
    .insert(organization)
    .values({ name: slug, slug })
    .returning();

  return row;
}

describe("prefixed IDs", () => {
  // Table name to prefix, from what each table's `$defaultFn` returns. Leaves out
  // tables with another kind of key, such as a UUID.
  const prefixes = new Map(
    Object.values(schema).flatMap((table) => {
      if (!is(table, PgTable)) return [];
      const { name, columns } = getTableConfig(table);
      const id = columns.find((column) => column.name === "id")?.defaultFn?.();
      const prefix =
        typeof id === "string" && /^([a-z]+)_[a-z0-9]{16,}$/.exec(id)?.[1];
      return prefix ? [[name, prefix] as const] : [];
    }),
  );

  // Projects made from the kit have rows with these. They are written out, so that
  // a changed or swapped prefix fails here. Add your own once their tables have rows.
  it("keeps the released prefixes", () => {
    expect(Object.fromEntries(prefixes)).toMatchObject({
      user: "usr",
      session: "ses",
      account: "acc",
      verification: "vfy",
      organization: "org",
      member: "mem",
      invitation: "inv",
      passkey: "pky",
      subscription: "sub",
    });
  });

  it("gives every table a prefix of its own", () => {
    const shared = [...Map.groupBy(prefixes, ([, prefix]) => prefix)]
      .filter(([, tables]) => tables.length > 1)
      .map(([prefix, tables]) => [prefix, ...tables.map(([name]) => name)]);

    expect(shared).toEqual([]);
  });

  // Better Auth passes IDs of its own, from `generateId` in `apps/api/lib/auth.ts`.
  // The defaults are for direct inserts, as here and in most tests.
  it("fills in the ID of a direct insert", async () => {
    const owner = await insertUser();

    expect(owner.id).toMatch(/^usr_[a-z0-9]{16}$/);
  });
});

describe("cascading deletes", () => {
  it("removes everything hanging off a deleted user", async () => {
    const owner = await insertUser();
    const org = await insertOrganization();

    await db.insert(session).values({
      userId: owner.id,
      token: "token",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await db
      .insert(member)
      .values({ userId: owner.id, organizationId: org.id, role: "owner" });
    await db.insert(account).values({
      userId: owner.id,
      providerId: "google",
      accountId: "google-1",
    });
    await db.insert(passkey).values({
      userId: owner.id,
      publicKey: "key",
      credentialID: "credential-1",
      deviceType: "platform",
      backedUp: false,
    });
    // `inviterId` is a second, easily missed edge from user: an invitation the
    // deleted user sent but nobody accepted. Without the cascade the delete
    // fails outright on the foreign key.
    await db.insert(invitation).values({
      organizationId: org.id,
      inviterId: owner.id,
      email: "invitee@example.com",
      role: "member",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await db.delete(user).where(eq(user.id, owner.id));

    expect(await db.select().from(session)).toEqual([]);
    expect(await db.select().from(member)).toEqual([]);
    expect(await db.select().from(account)).toEqual([]);
    expect(await db.select().from(passkey)).toEqual([]);
    expect(await db.select().from(invitation)).toEqual([]);
  });

  it("removes an organization's members and invitations with it", async () => {
    const owner = await insertUser();
    const org = await insertOrganization();

    await db
      .insert(member)
      .values({ userId: owner.id, organizationId: org.id, role: "owner" });
    await db.insert(invitation).values({
      organizationId: org.id,
      inviterId: owner.id,
      email: "invitee@example.com",
      role: "member",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await db.delete(organization).where(eq(organization.id, org.id));

    expect(await db.select().from(member)).toEqual([]);
    expect(await db.select().from(invitation)).toEqual([]);
  });

  // `subscription.referenceId` has no foreign key, because the Stripe plugin also
  // allows user IDs in it, so nothing cascades to it. Deleting an organization
  // leaves the billing row behind, for `afterDeleteOrganization` to remove.
  it("leaves subscriptions behind when their reference is deleted", async () => {
    const org = await insertOrganization();

    await db
      .insert(subscription)
      .values({ referenceId: org.id, plan: "pro", status: "active" });

    await db.delete(organization).where(eq(organization.id, org.id));

    expect(await db.select().from(subscription)).toHaveLength(1);
  });
});

describe("uniqueness", () => {
  // The constraint spans both columns: one membership per user per
  // organization, and no limit on how many organizations a user joins.
  it("rejects a duplicate membership but allows a second organization", async () => {
    const owner = await insertUser();
    const org = await insertOrganization("acme");
    const other = await insertOrganization("globex");
    const values = {
      userId: owner.id,
      organizationId: org.id,
      role: "member",
    };

    await db.insert(member).values(values);
    await db.insert(member).values({ ...values, organizationId: other.id });

    await expect(db.insert(member).values(values)).rejects.toMatchObject({
      cause: { constraint: "member_user_org_unique" },
    });
  });

  // Better Auth looks for a pending invitation before it adds one, so only the
  // index stops two concurrent invites.
  it("allows one pending invitation per organization and email, and any number of past ones", async () => {
    const owner = await insertUser();
    const org = await insertOrganization();
    const values = {
      organizationId: org.id,
      inviterId: owner.id,
      email: "invitee@example.com",
      role: "member",
      expiresAt: new Date(Date.now() + 60_000),
    };

    for (const status of ["accepted", "rejected", "canceled", "canceled"]) {
      await db.insert(invitation).values({ ...values, status });
    }
    await db.insert(invitation).values(values);

    await expect(db.insert(invitation).values(values)).rejects.toMatchObject({
      cause: { constraint: "invitation_pending_org_email_unique" },
    });
  });

  // Better Auth looks for a consent before it adds one, too. With a second row, a
  // client would keep its access after the user has disconnected it.
  it("rejects a second consent for the same client and membership", async () => {
    const owner = await insertUser();
    const org = await insertOrganization();
    const [membership] = await db
      .insert(member)
      .values({ userId: owner.id, organizationId: org.id, role: "owner" })
      .returning();
    await db
      .insert(oauthClient)
      .values({ clientId: "assistant", redirectUris: [] });
    const values = {
      clientId: "assistant",
      userId: owner.id,
      referenceId: membership.id,
      scopes: [],
    };

    await db.insert(oauthConsent).values(values);

    await expect(db.insert(oauthConsent).values(values)).rejects.toMatchObject({
      cause: {
        constraint: "oauth_consent_client_id_user_id_reference_id_unique",
      },
    });
  });

  // Better Auth keys an account on (providerId, accountId) and refuses a
  // lookup that matches more than one row, so the same provider account cannot
  // end up on two users.
  it("rejects a provider account linked to a second user", async () => {
    const first = await insertUser("first@example.com");
    const second = await insertUser("second@example.com");
    const values = { providerId: "google", accountId: "google-1" };

    await db.insert(account).values({ ...values, userId: first.id });

    await expect(
      db.insert(account).values({ ...values, userId: second.id }),
    ).rejects.toMatchObject({
      cause: { constraint: "account_provider_account_unique" },
    });
  });

  // The key is the pair, not `accountId` alone: one person can hold the same
  // subject identifier at two providers.
  it("allows the same accountId under a different provider", async () => {
    const owner = await insertUser("owner@example.com");

    await db.insert(account).values({
      providerId: "google",
      accountId: "shared-1",
      userId: owner.id,
    });
    await db.insert(account).values({
      providerId: "github",
      accountId: "shared-1",
      userId: owner.id,
    });

    expect(await db.select().from(account)).toHaveLength(2);
  });

  it("rejects a duplicate organization slug", async () => {
    await insertOrganization("acme");

    await expect(insertOrganization("acme")).rejects.toMatchObject({
      cause: { constraint: "organization_slug_unique" },
    });
  });
});
