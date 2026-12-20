#!/usr/bin/env bun
/**
 * @file Prints the tables, fields and indexes Better Auth derives from
 * `lib/auth.ts` as JSON, to compare against `packages/db/schema/`.
 *
 * Usage: bun apps/api/scripts/generate-auth-schema.ts
 */

import type { Database } from "@repo/db";
import { getAuthTables } from "better-auth/db";

import { createAuth } from "../lib/auth.js";

// Building the auth instance issues no queries, so no database is needed.
const db = {} as Database;

// Fixed placeholders, never Bun.env. Every optional integration is switched
// on so the output covers each table Better Auth can require – Stripe's
// keys are all-or-nothing, and without them the `subscription` table would be
// missing and a reviewer would read a valid schema as stale. Reading the
// ambient environment would also make the output differ per machine.
const { options } = createAuth(db, {
  ENVIRONMENT: "development",
  APP_NAME: "React Starter Kit",
  APP_ORIGIN: "http://localhost:3000",
  BETTER_AUTH_SECRET: "mock-secret",
  GOOGLE_CLIENT_ID: "mock-client-id",
  GOOGLE_CLIENT_SECRET: "mock-client-secret",
  RESEND_API_KEY: "mock-key",
  RESEND_EMAIL_FROM: "onboarding@resend.dev",
  STRIPE_SECRET_KEY: "sk_test_mock",
  STRIPE_WEBHOOK_SECRET: "whsec_mock",
  STRIPE_STARTER_PRICE_ID: "price_mock_starter",
  STRIPE_PRO_PRICE_ID: "price_mock_pro",
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_mock_pro_annual",
});

const tables = Object.entries(getAuthTables(options)).map(([key, table]) => [
  key,
  {
    modelName: table.modelName,
    // Table-level indexes a plugin declares across several fields.
    indexes: table.indexes ?? [],
    fields: Object.fromEntries(
      Object.entries(table.fields).map(([name, field]) => [
        name,
        {
          type: field.type,
          required: field.required || false,
          unique: field.unique || false,
          // Whether Better Auth queries this column often enough to want an
          // index of its own. Composite indexes come from `indexes` above.
          index: field.index || false,
          // A function default is generated per row and cannot be a column
          // default, so only literals are worth comparing against the schema.
          defaultValue:
            typeof field.defaultValue === "function"
              ? "<generated>"
              : field.defaultValue,
          references: field.references && {
            model: field.references.model,
            field: field.references.field,
            onDelete: field.references.onDelete ?? null,
          },
        },
      ]),
    ),
  },
]);

console.log(JSON.stringify(Object.fromEntries(tables), null, 2));
