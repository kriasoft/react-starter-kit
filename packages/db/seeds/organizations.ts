import type { Database } from "../index";
import { member, organization } from "../schema";

/** For seeds of tables that belong to an organization. */
export const EXAMPLE_ORGANIZATION_ID = "org_example000000001";

// One per role, to try them all, although the free plan includes one member.
// Everyone else in `users.ts` stays without an organization, to try onboarding.
const members = [
  { email: "alice@example.com", role: "owner" },
  { email: "bob@example.com", role: "admin" },
  { email: "charlie@example.com", role: "member" },
];

/**
 * Seeds an organization with one member per role. Run after `seedUsers()`.
 */
export async function seedOrganizations(db: Database) {
  console.log("Seeding organizations...");

  // The ID is the key, because the name and slug can be edited. If another
  // organization has the slug, this fails here, on that constraint.
  await db
    .insert(organization)
    .values({
      id: EXAMPLE_ORGANIZATION_ID,
      name: "Example Inc",
      slug: "example-inc",
    })
    .onConflictDoNothing({ target: organization.id });

  for (const { email, role } of members) {
    // User IDs are random, so look them up by email
    const user = await db.query.user.findFirst({
      columns: { id: true },
      where: (u, { eq }) => eq(u.email, email),
    });
    if (!user) throw new Error(`Seed user ${email} not found`);

    await db
      .insert(member)
      .values({
        userId: user.id,
        organizationId: EXAMPLE_ORGANIZATION_ID,
        role,
      })
      .onConflictDoNothing({ target: [member.userId, member.organizationId] });
  }

  console.log(`✅ Seeded 1 organization with ${members.length} members`);
}
