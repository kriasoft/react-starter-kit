#!/usr/bin/env bun
/**
 * @file Registers an application that may connect to the MCP endpoint, and prints
 * its client ID. See docs/recipes/mcp-server.md.
 *
 * Usage: bun mcp:client --name <name> --redirect-uri <url> [--redirect-uri <url>]
 *   or:  bun mcp:client --metadata-url <url>
 *   or:  bun mcp:client --gemini
 *   All take [--env staging|production --app-origin <origin>]
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";

import { createDb } from "../lib/db.js";
import { envSchema } from "../lib/env.js";
import {
  readClientMetadata,
  registerGemini,
  registerMcpClient,
} from "../mcp/clients.js";
import { getMcpResource } from "../mcp/oauth.js";

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    name: { type: "string" },
    "redirect-uri": { type: "string", multiple: true },
    "metadata-url": { type: "string" },
    gemini: { type: "boolean" },
    env: { type: "string", default: "development" },
    "app-origin": { type: "string" },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/**
 * A deployed environment's database comes only from its own file, like in the `db:*`
 * commands: an exported `DATABASE_URL` must not redirect this one.
 */
function readTarget() {
  if (args.env === "development") {
    if (args["app-origin"]) {
      fail("--app-origin needs --env staging or --env production.");
    }
    return {
      databaseUrl: process.env.DATABASE_URL,
      appOrigin: process.env.APP_ORIGIN,
    };
  }
  if (args.env !== "staging" && args.env !== "production") {
    fail(`Unknown --env "${args.env}". Expected "staging" or "production".`);
  }
  const file = resolve(import.meta.dir, `../../../.env.${args.env}.local`);
  return {
    databaseUrl: parseEnv(readFileSync(file, "utf8")).DATABASE_URL,
    appOrigin: args["app-origin"],
  };
}

const {
  name,
  "redirect-uri": redirectUris,
  "metadata-url": metadataUrl,
  gemini,
} = args;
const isManual = name !== undefined || redirectUris !== undefined;
const client =
  gemini && !isManual && metadataUrl === undefined
    ? "gemini"
    : metadataUrl && !isManual && !gemini
      ? await readClientMetadata(metadataUrl)
      : name && redirectUris && metadataUrl === undefined && !gemini
        ? { name, redirectUris }
        : fail(
            "Pass --name and --redirect-uri, or only --metadata-url, or only --gemini.",
          );

const { databaseUrl, appOrigin } = readTarget();
if (!databaseUrl) fail("DATABASE_URL is missing.");
const origin = envSchema.shape.APP_ORIGIN.safeParse(appOrigin);
// The MCP endpoint needs HTTPS, except on this computer
if (
  !origin.success ||
  (args.env !== "development" && !origin.data.startsWith("https://"))
) {
  fail(
    "Pass the public origin of the app, as in --app-origin https://example.com",
  );
}

const db = createDb(databaseUrl);
try {
  const clientId =
    client === "gemini"
      ? await registerGemini(db, origin.data)
      : await registerMcpClient(db, origin.data, client);
  console.log(`Client ID:  ${clientId}`);
  if (client !== "gemini" && metadataUrl) {
    console.log(`Name:       ${client.name}`);
    console.log(`Returns to: ${client.redirectUris.join(", ")}`);
  }
  console.log(`MCP server: ${getMcpResource(origin.data)}`);
} finally {
  await db.$client.end();
}
