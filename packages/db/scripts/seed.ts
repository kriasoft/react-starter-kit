#!/usr/bin/env bun
// Usage: bun db:seed, or bun db:seed:staging
//
// Development and staging only. These seeds create test users, so there is
// no production variant – put real reference data in a migration instead.

import { drizzle } from "drizzle-orm/node-postgres";

import * as schema from "../schema";
import { seedOrganizations } from "../seeds/organizations";
import { seedUsers } from "../seeds/users";
// Import drizzle config to trigger environment loading
import "../drizzle.config";

if (process.env.DATABASE_ENV === "production") {
  throw new Error("Refusing to seed production: the seeds create test users.");
}

const db = drizzle(process.env.DATABASE_URL!, { schema, casing: "snake_case" });

console.log("🌱 Starting database seeding...");

try {
  await seedUsers(db);
  await seedOrganizations(db);
  console.log("✅ Database seeding completed successfully!");
} catch (error) {
  console.error("❌ Database seeding failed:");
  console.error(error);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
