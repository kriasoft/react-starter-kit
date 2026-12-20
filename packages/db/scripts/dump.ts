#!/usr/bin/env bun
/**
 * @file Dumps the database with `pg_dump` to `packages/db/backups/`, readable
 * only by you. Schema only, unless told otherwise. Needs PostgreSQL client tools.
 *
 *   bun db:dump                       # Schema
 *   bun db:dump --data                # Schema and data
 *   bun db:dump --data-only           # Data
 *   bun db:dump --table=user          # One table
 *   bun db:dump --data -- --inserts   # Options after `--` go to pg_dump
 *
 * Put an option before the `--`: Bun drops one that comes first.
 *
 * `db:dump:staging` and `db:dump:production` select another environment.
 */

import { existsSync } from "fs";
import { chmod, mkdir } from "fs/promises";
import { resolve } from "path";

import { $ } from "bun";

// Loads and validates `DATABASE_URL`
import "../drizzle.config";

const args = process.argv.slice(2);
const passThrough: string[] = [];
let includeData = false;
let dataOnly = false;
let table: string | undefined;

const dashIndex = args.indexOf("--");
if (dashIndex !== -1) {
  passThrough.push(...args.slice(dashIndex + 1));
  args.splice(dashIndex);
}

for (const arg of args) {
  if (arg === "--data") {
    includeData = true;
  } else if (arg === "--data-only") {
    dataOnly = true;
  } else if (arg.startsWith("--table=")) {
    table = arg.split("=")[1];
  }
}

const pgDumpArgs: string[] = [];

pgDumpArgs.push("--dbname", process.env.DATABASE_URL!);

pgDumpArgs.push("--format=plain", "--encoding=UTF-8");

if (dataOnly) {
  pgDumpArgs.push("--data-only");
} else if (!includeData) {
  pgDumpArgs.push("--schema-only");
}

if (table) {
  pgDumpArgs.push(`--table=${table}`);
}

pgDumpArgs.push(...passThrough);

const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const envSuffix = process.env.DATABASE_ENV
  ? `-${process.env.DATABASE_ENV}`
  : "";
const typeSuffix = dataOnly ? "-data" : includeData ? "-full" : "-schema";
const tableSuffix = table ? `-${table}` : "";

const backupsDir = resolve("./backups");
if (!existsSync(backupsDir)) {
  await mkdir(backupsDir, { recursive: true });
  console.log(`📁 Created backups directory: ${backupsDir}`);
}

const outputPath = resolve(
  backupsDir,
  `dump${envSuffix}${typeSuffix}${tableSuffix}-${timestamp}.sql`,
);

pgDumpArgs.push(`--file=${outputPath}`);

try {
  await $`which pg_dump`.quiet();
} catch {
  console.error(
    "❌ pg_dump not found. Please install PostgreSQL client tools.",
  );
  process.exit(1);
}

console.log("📤 Dumping database...");
console.log(`📁 Output: ${outputPath}`);

try {
  await $`pg_dump ${pgDumpArgs}`;

  await chmod(outputPath, 0o600);

  console.log(`✅ Dump completed successfully!`);
} catch (error) {
  console.error("❌ Dump failed:");
  console.error(error);
  process.exit(1);
}
