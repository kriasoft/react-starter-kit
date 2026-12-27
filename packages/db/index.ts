/**
 * @file Database schema exports.
 *
 * Re-exports Drizzle ORM schemas and relations for users, organizations, and authentication.
 */

import type { PgAsyncDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { relations } from "./relations";
import * as schema from "./schema";

export * from "./schema";
export { relations, schema };

/**
 * A Drizzle client bound to this schema, whatever driver is underneath.
 *
 * Driver-specific command results resolve to `unknown`, and `$client` is not
 * exposed. Use `.returning()` when a mutation needs a schema-typed result.
 */
export type Database = PgAsyncDatabase<PgQueryResultHKT, typeof relations>;
