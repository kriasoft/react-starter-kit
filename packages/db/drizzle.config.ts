import { resolve } from "node:path";

import { configDotenv } from "dotenv";
import { defineConfig } from "drizzle-kit";

import { isLocalDatabase } from "./scripts/local-database";

// Only the `:staging` and `:production` scripts set this; unset means
// development. Not `ENVIRONMENT` or `NODE_ENV`: one left in the shell would
// redirect every other command. No "test" either, since tests run against
// PGlite in-process (`@repo/db/testing`).
const target = process.env.DATABASE_ENV;

// A typo or an empty value must not fall through to development.
if (target !== undefined && target !== "staging" && target !== "production") {
  throw new Error(
    `Unknown DATABASE_ENV "${target}". Expected "staging" or "production"; leave it unset for development.`,
  );
}

const envFile = (name: string) => resolve(__dirname, "../..", name);

// Staging and production fail closed: read that environment's file and nothing
// else, and let it win over an inherited `DATABASE_URL`. The cascade below is
// convenient locally but dangerous here – a missing file or a value left
// exported by an earlier command would silently point an environment-named
// migration at a different database, with no output saying so.
if (target) {
  const { error, parsed } = configDotenv({
    path: envFile(`.env.${target}.local`),
    override: true,
    quiet: true,
  });

  if (error) {
    throw new Error(
      `Missing .env.${target}.local – refusing to target ${target}. ` +
        `Create it with that environment's DATABASE_URL rather than letting ` +
        `the command fall through to another database.`,
    );
  }

  if (!parsed?.DATABASE_URL) {
    throw new Error(
      `.env.${target}.local must define DATABASE_URL – refusing to reuse ` +
        `a value inherited from the shell or another tool.`,
    );
  }
} else {
  // Development: first value wins, so a shell variable beats the files, as in
  // Vite. Keep the list in step with the API's `dev` script, or migrations and
  // the app could use different databases.
  const { parsed } = configDotenv({
    path: [envFile(".env.local"), envFile(".env")],
    quiet: true,
  });

  // A non-local URL from the shell may be left over from work on production. One
  // that matches the files is fine: Bun can load `.env.local` before this runs.
  const url = process.env.DATABASE_URL;
  if (url && url !== parsed?.DATABASE_URL && !isLocalDatabase(url)) {
    throw new Error(
      "Refusing the non-local DATABASE_URL exported in the shell. Unset it, or " +
        "set it in .env.local if it is your development database. For staging " +
        "and production, use the :staging and :production commands.",
    );
  }
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL environment variable is required");
}

// Validate DATABASE_URL format (accepts both postgres:// and postgresql://)
if (!/^postgre(s|sql):\/\/.+/.test(process.env.DATABASE_URL)) {
  throw new Error("DATABASE_URL must be a valid PostgreSQL connection string");
}

/**
 * Drizzle ORM configuration for Neon PostgreSQL database
 *
 * @see https://orm.drizzle.team/docs/drizzle-config-file
 * @see https://orm.drizzle.team/llms.txt
 */
export default defineConfig({
  out: "./migrations",
  // Point at the schema barrel explicitly. Drizzle Kit loads every TypeScript
  // file in a directory, including colocated Vitest files.
  schema: "./schema/index.ts",
  dialect: "postgresql",
  casing: "snake_case",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
