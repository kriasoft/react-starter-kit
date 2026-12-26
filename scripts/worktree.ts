/**
 * @file Gives a linked Git worktree its own ports and database by adding a
 * block to `.env.local`, which every tool here already reads. Runs on
 * `bun install` and guarded development commands; leaves an owned block and
 * the main checkout intact.
 */

import { randomBytes, randomUUID } from "node:crypto";
import {
  linkSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseEnv } from "node:util";

const BLOCK_RE =
  /\s*^# >>> worktree (.+?)[ \t]*\r?\n[\s\S]*?^# <<< worktree[ \t]*\r?$\s*/m;
const ORIGIN_KEYS = ["APP_ORIGIN", "SITE_ORIGIN", "API_ORIGIN"];

// Git hooks export these for their own repository, which would make another
// checkout look like this one.
const { GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, ...gitEnv } = process.env;

function git(...args: string[]) {
  const { stdout, stderr, success } = Bun.spawnSync(["git", ...args], {
    env: gitEnv,
  });
  if (!success) throw new Error(`git ${args.join(" ")}: ${stderr}`);
  return stdout.toString().trim();
}

// Lowercase ASCII `[a-z0-9_]` avoids case folding, shell quoting and `$`
// expansion by Bun. At most `max` characters, never with an outer underscore.
function slug(name: string, max: number) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .slice(0, max)
    .replace(/^_|_$/g, "");
}

// Missing counts as empty: a sibling can be removed mid-scan, and the ID or a
// backlink's target may not exist. Any other error surfaces.
function ifExists<T>(get: () => T, otherwise: T): T {
  try {
    return get();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return otherwise;
    throw error;
  }
}

function read(...path: string[]) {
  return ifExists(() => readFileSync(join(...path), "utf8"), "");
}

process.chdir(join(import.meta.dir, ".."));

// Nothing to set up or check here. `db:drop` passes `--linked`, because only a
// linked worktree has a database of its own to drop.
function exitNotLinked(): never {
  if (!process.argv.includes("--linked")) process.exit(0);
  console.error("This is not a linked Git worktree.");
  process.exit(1);
}

// A linked worktree has a `.git` file. The main checkout has a directory, and a
// source archive nothing: neither needs Git, so neither runs it.
if (!statSync(".git", { throwIfNoEntry: false })?.isFile()) exitNotLinked();

// Unique per worktree, and unchanged by `git worktree move` or a new branch.
// A submodule's checkout also has a `.git` file, but there the Git directory is
// also the common directory.
const gitDir = git("rev-parse", "--absolute-git-dir");
if (gitDir === git("rev-parse", "--path-format=absolute", "--git-common-dir"))
  exitNotLinked();

// Loaded only now, so outside a linked worktree the script needs no
// dependencies, even from a partial install.
const { isLocalDatabase } = await import("@repo/db/local-database");

// A copied or restored checkout's .git file can name a live sibling's Git
// directory, and so its ID and database.
const backlink = read(gitDir, "gitdir").replace(/\r?\n$/, "");
const recorded =
  backlink && ifExists(() => realpathSync(resolve(gitDir, backlink)), "");
if (recorded !== join(realpathSync("."), ".git"))
  throw new Error(
    `Git records another checkout for ${gitDir}. If you moved this one, run \`git worktree repair\`; if it is a copy, create a new worktree instead.`,
  );

const current = read(".env.local");
const match = current.match(BLOCK_RE);
const markers =
  current.match(/^[^\S\r\n]*# (?:>>>|<<<) worktree\b/gm)?.length ?? 0;
if (markers !== (match ? 2 : 0))
  throw new Error(
    ".env.local must hold at most one complete worktree block; remove the extra markers.",
  );

// The worktree's identity. Its Git directory keeps it through moves, which
// change the path, and deletes it with the worktree, whose name can be reused;
// creation times are unreported on some filesystems. Linking publishes the ID
// whole, so concurrent setups agree.
const idFile = join(gitDir, "local-env-id");
let id = read(idFile);
if (!id) {
  const temp = `${idFile}.${randomUUID()}`;
  writeFileSync(temp, randomBytes(16).toString("hex"), { flag: "wx" });
  try {
    linkSync(temp, idFile);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  } finally {
    unlinkSync(temp);
  }
  id = read(idFile);
}
if (!/^[0-9a-f]{32}$/.test(id))
  throw new Error(`Invalid worktree ID in ${idFile}.`);

const owned = match?.[1] === id;
const name = slug(basename(gitDir), 20);
const suffix = `_wt_${name ? `${name}_` : ""}${id.slice(0, 8)}`;

// Exported values beat every env file, so the tools would ignore the block and
// could migrate someone else's database. Only later commands check:
// `bun install` passes `.env` values to its hooks as if they were exported.
if (process.argv.includes("--strict")) {
  const blockEnv = owned ? parseEnv(match[0]) : {};
  const fileEnv = parseEnv(current);
  const keys = [...ORIGIN_KEYS, "DATABASE_URL"];
  const errors: string[] = [];
  for (const key of keys) {
    if (key in process.env && process.env[key] !== blockEnv[key]) {
      errors.push(
        `${key} in the environment differs from the worktree block. Unset it, or restart \`bun dev\` after editing .env.local.`,
      );
    }
    if (owned) {
      if (!(key in blockEnv)) {
        errors.push(`${key} is missing from the worktree block in .env.local.`);
      } else if (fileEnv[key] !== blockEnv[key]) {
        errors.push(
          `${key} is set again after the worktree block in .env.local.`,
        );
      }
    }
  }
  // Agents may migrate this worktree's database unattended, so an edited block
  // must still name it, not another checkout's. Postgres cuts names at 63 bytes,
  // which would cut the suffix; 64 here includes the slash.
  const databaseUrl = blockEnv.DATABASE_URL;
  const pathname = URL.parse(databaseUrl ?? "")?.pathname;
  if (
    owned &&
    databaseUrl !== undefined &&
    (!pathname?.endsWith(suffix) ||
      pathname.length > 64 ||
      !isLocalDatabase(databaseUrl))
  ) {
    errors.push(
      `DATABASE_URL in the worktree block must name a local database ending in ${suffix}, at most 63 characters long.`,
    );
  }
  // Vite and Astro load mode files after .env.local.
  const overrideFiles = [
    ".env.development",
    ".env.development.local",
    // Bun loads these for the database scripts, ahead of drizzle.config.ts's
    // root files; BUN_ENV or NODE_ENV picks the mode. Opening them by name
    // lets the filesystem decide case.
    "packages/db/.env",
    "packages/db/.env.local",
    ...["development", "production", "test"].flatMap((mode) => [
      `packages/db/.env.${mode}`,
      `packages/db/.env.${mode}.local`,
    ]),
  ];
  for (const path of overrideFiles) {
    const env = parseEnv(read(path));
    for (const key of keys) {
      if (key in env) {
        errors.push(
          `Remove ${key} from ${path}: it can override the worktree block.`,
        );
      }
    }
  }
  if (errors.length) {
    for (const error of errors) console.error(error);
    process.exit(1);
  }
}

// Keep this worktree's block, edits included. Replace a copied or obsolete block.
if (owned) process.exit(0);

// Git lists the main checkout first.
const checkouts = git("worktree", "list", "--porcelain", "-z")
  .split("\0")
  .filter((line) => line.startsWith("worktree "))
  .map((line) => line.slice("worktree ".length));
const [main] = checkouts;

// Ten ports per worktree, 20000-29999: below the ephemeral ranges and free of
// browser-blocked ports. Simultaneous setups of different worktrees could
// still collide; `bun dev` then fails rather than sharing, so no lock is needed.
const taken = new Set<number>();
for (const path of checkouts) {
  const env = {
    ...parseEnv(read(path, ".env")),
    ...parseEnv(read(path, ".env.local")),
  };
  for (const key of ORIGIN_KEYS) {
    const url = URL.parse(env[key] ?? "");
    if (url?.port) taken.add(Math.floor(Number(url.port) / 10));
  }
}
const start = 2000 + (parseInt(id.slice(0, 8), 16) % 1000);
let slot = start;
while (taken.has(slot)) {
  slot = slot === 2999 ? 2000 : slot + 1;
  if (slot === start)
    throw new Error("No free worktree port slots (20000-29999).");
}

// Same server as the main checkout, different database. A hosted URL carries
// credentials, so it stays in the main checkout and the default applies.
const server = [read(main, ".env.local"), read(".env")]
  .map((file) => parseEnv(file).DATABASE_URL)
  .find((url) => url && isLocalDatabase(url));
if (!server)
  throw new Error(
    "No local DATABASE_URL in .env or the main checkout's .env.local; worktrees need a local Postgres.",
  );

// The worktree's name, kept by its Git directory through moves, shows the owner
// in `psql -l`; the ID tells apart reused names and names that slug alike.
// Postgres cuts names at 63 bytes; this is at most 30 + 4 + 20 + 1 + 8.
const database = new URL(server);
const prefix = slug(database.pathname.slice(1), 30);
database.pathname = prefix + suffix;

const appOrigin = `http://localhost:${slot}0`;
const block = `# >>> worktree ${id}
APP_ORIGIN=${appOrigin}
SITE_ORIGIN=http://localhost:${slot}1
API_ORIGIN=http://127.0.0.1:${slot}2
DATABASE_URL=${database}
# <<< worktree
`;

// Last, because the final assignment of a key wins in Bun, Vite and dotenv.
// Renaming replaces a symlinked `.env.local` instead of writing through it.
const rest = current.replace(BLOCK_RE, "\n").trim();
const temp = `.env.${randomUUID()}.local`;
writeFileSync(temp, rest ? `${rest}\n\n${block}` : block, {
  mode: 0o600,
  flag: "wx",
});
renameSync(temp, ".env.local");
console.log(
  `Worktree app ${appOrigin}, database ${database.pathname.slice(1)} (bun db:migrate creates it)`,
);
