#!/usr/bin/env bun
/**
 * @file Prints the tables, fields and indexes Better Auth derives from
 * `lib/auth.ts` as JSON, to compare against `packages/db/schema/`.
 *
 * Usage: bun apps/api/scripts/print-auth-schema.ts
 */

import type { Database } from "@repo/db";
import { getAuthTables } from "better-auth/db";

import { createAuth } from "../lib/auth.js";

// Nothing here needs a database. Only the MCP plugin looks for its resource, and logs
// to stderr that it cannot.
const db = {} as Database;

// Fixed placeholders, never Bun.env, so the output is the same on every machine.
// Every optional integration is on: without the Stripe keys, for example, the
// `subscription` table would be missing and a valid schema would look stale.
const { options } = createAuth(db, {
  ENVIRONMENT: "development",
  APP_NAME: "Example",
  APP_ORIGIN: "http://localhost:3000",
  BETTER_AUTH_SECRET: "mock-secret",
  GOOGLE_CLIENT_ID: "mock-client-id",
  GOOGLE_CLIENT_SECRET: "mock-client-secret",
  RESEND_API_KEY: "mock-key",
  EMAIL_FROM: "onboarding@resend.dev",
  STRIPE_SECRET_KEY: "sk_test_mock",
  STRIPE_WEBHOOK_SECRET: "whsec_mock",
  STRIPE_STARTER_PRICE_ID: "price_mock_starter",
  STRIPE_PRO_MONTHLY_PRICE_ID: "price_mock_pro",
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_mock_pro_annual",
  MCP_ENABLED: "true",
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
          required: field.required ?? true,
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
