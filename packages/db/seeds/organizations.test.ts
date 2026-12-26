import { createTestDatabase } from "@repo/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

import { member, organization, user } from "../schema";
import { EXAMPLE_ORGANIZATION_ID, seedOrganizations } from "./organizations";
import { seedUsers } from "./users";

const { db, reset, close } = await createTestDatabase();

vi.spyOn(console, "log").mockImplementation(() => {});

afterAll(close);
beforeEach(reset);

async function seed() {
  await seedUsers(db);
  await seedOrganizations(db);
}

async function snapshot() {
  return {
    users: await db.select().from(user).orderBy(user.id),
    organizations: await db.select().from(organization),
    members: await db.select().from(member).orderBy(member.id),
  };
}

async function findRoles() {
  const rows = await db
    .select({ email: user.email, role: member.role })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, EXAMPLE_ORGANIZATION_ID));
  return Object.fromEntries(rows.map(({ email, role }) => [email, role]));
}

it("adds the organization to a database that has only the users", async () => {
  await seedUsers(db);
  const { users } = await snapshot();

  await seed();

  expect((await snapshot()).users).toEqual(users);
  expect(await findRoles()).toEqual({
    "alice@example.com": "owner",
    "bob@example.com": "admin",
    "charlie@example.com": "member",
  });
});

it("changes nothing on a rerun, also after the data was edited", async () => {
  await seed();
  await db.update(organization).set({ name: "Renamed", slug: "renamed" });
  await db
    .update(member)
    .set({ role: "admin" })
    .where(eq(member.role, "member"));
  const before = await snapshot();

  await seed();

  expect(await snapshot()).toEqual(before);
});

it("restores a missing member and keeps the others", async () => {
  await seed();
  const { members } = await snapshot();
  await db.delete(member).where(eq(member.role, "admin"));

  await seed();

  const after = await snapshot();
  expect(after.members).toHaveLength(3);
  expect(after.members).toEqual(
    expect.arrayContaining(members.filter(({ role }) => role !== "admin")),
  );
  expect(await findRoles()).toHaveProperty(["bob@example.com"], "admin");
});

it("adds nobody to another organization that has the slug", async () => {
  await db
    .insert(organization)
    .values({ name: "Not the seed's", slug: "example-inc" });

  await expect(seed()).rejects.toMatchObject({
    cause: { constraint: "organization_slug_unique" },
  });

  const { organizations, members } = await snapshot();
  expect(organizations.map(({ id }) => id)).not.toContain(
    EXAMPLE_ORGANIZATION_ID,
  );
  expect(members).toEqual([]);
});
